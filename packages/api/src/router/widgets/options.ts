import { isDeepStrictEqual } from "node:util";

import { TRPCError } from "@trpc/server";
import { parse } from "superjson";
import { z } from "zod/v4";

import type { Session } from "@homarr/auth";
import type { Database } from "@homarr/db";
import { eq } from "@homarr/db";
import { getServerSettingsAsync } from "@homarr/db/queries";
import { boards, items } from "@homarr/db/schema";
import type { WidgetKind } from "@homarr/definitions";

import type { WidgetOptionsSettings } from "../../../../widgets/src";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../../trpc";
import { throwIfActionForbiddenAsync } from "../board/board-access";
import { updateStoredItemOptionsAsync } from "../board/item-options";
import { validateTimetableOptionsChangeAsync } from "./timetable";
import { throwIfCustomWidgetPlacementChangeForbidden } from "../board/custom-widget-placement-access";

const itemOptionsSchema = z.object({
  itemId: z.string(),
  boardId: z.string(),
  newOptions: z.record(z.string(), z.unknown()),
  expectedInstanceId: z.string().nullish(),
  expectedContent: z.string().nullish(),
  expectedPreferences: z.record(z.string(), z.unknown()).optional(),
  expectedLayout: z
    .object({ instanceId: z.string().nullable(), columnOrder: z.string(), columnWidths: z.string() })
    .optional(),
});

export const optionsRouter = createTRPCRouter({
  getWidgetOptionSettings: publicProcedure.query(async ({ ctx }): Promise<WidgetOptionsSettings> => {
    const serverSettings = await getServerSettingsAsync(ctx.db);

    return {
      server: {
        board: {
          enableStatusByDefault: serverSettings.board.enableStatusByDefault,
          forceDisableStatus: serverSettings.board.forceDisableStatus,
        },
      },
    };
  }),
  saveItemOptions: protectedProcedure.input(itemOptionsSchema).mutation(saveItemOptionsAsync),
  saveGuardedItemOptions: protectedProcedure
    .input(
      itemOptionsSchema.refine(
        ({ expectedInstanceId, expectedLayout }) => expectedInstanceId !== undefined || expectedLayout !== undefined,
      ),
    )
    .mutation((args) => saveItemOptionsAsync(args, true)),
});

interface SaveItemOptions {
  ctx: { db: Database; session: Session };
  input: z.infer<typeof itemOptionsSchema>;
}

const tableKinds: WidgetKind[] = ["beszelSystemTable", "dockerContainers", "downloads", "healthMonitoring", "wazuh"];

function getRetryFields(input: SaveItemOptions["input"], kind: WidgetKind) {
  const { newOptions, expectedPreferences, expectedInstanceId } = input;
  const keys = Object.keys(newOptions);
  if (expectedPreferences && expectedInstanceId !== undefined && kind === "releases" && keys.length === 2) {
    if (Array.isArray(newOptions.collapsedSections) && Array.isArray(newOptions.expandedSections)) {
      return keys;
    }
  }
  const [key] = keys;
  if (!key || keys.length !== 1 || typeof newOptions[key] !== "string") return;
  if (input.expectedLayout && tableKinds.includes(kind) && (key === "columnWidths" || key === "columnOrder")) {
    return keys;
  }
  if (expectedInstanceId === undefined) return;
  if (kind === "wazuh" && key === "view") return [key, "visibleViews"];
  if (expectedPreferences && kind === "beszelSystemStats" && (key === "systemId" || key === "timePeriod")) return keys;
}

async function saveItemOptionsAsync(args: SaveItemOptions, guarded = false) {
  const { ctx, input } = args;
  const initial = await prepareItemOptionsAsync(args);
  try {
    await updateStoredItemOptionsAsync(ctx.db, initial.item, initial.updatedOptions);
  } catch (error) {
    if (!guarded || !(error instanceof TRPCError) || error.code !== "CONFLICT") throw error;
    const fields = getRetryFields(input, initial.item.kind);
    if (!fields) throw error;

    const latest = await prepareItemOptionsAsync(args, initial.item.kind);
    if (fields.some((key) => !isDeepStrictEqual(initial.previousOptions[key], latest.previousOptions[key])))
      throw error;
    await updateStoredItemOptionsAsync(ctx.db, latest.item, latest.updatedOptions);
  }
}

async function prepareItemOptionsAsync({ ctx, input }: SaveItemOptions, expectedKind?: WidgetKind) {
  await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.boardId), "modify");

  const item = await ctx.db.query.items.findFirst({
    where: eq(items.id, input.itemId),
  });

  if (item?.boardId !== input.boardId) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Specified item was not found",
    });
  }

  if (
    (expectedKind && item.kind !== expectedKind) ||
    (input.expectedInstanceId !== undefined && input.expectedInstanceId !== item.instanceId)
  ) {
    throw new TRPCError({ code: "CONFLICT", message: "Widget was replaced; read it again" });
  }
  const previousOptions = parse<Record<string, unknown>>(item.options);
  const { expectedPreferences } = input;
  if (
    expectedPreferences &&
    Object.keys({ ...input.newOptions, ...expectedPreferences }).some(
      (key) => !isDeepStrictEqual(previousOptions[key], expectedPreferences[key]),
    )
  ) {
    throw new TRPCError({ code: "CONFLICT", message: "Widget preferences changed; read them again" });
  }
  if (input.expectedContent !== undefined) {
    const stored = typeof previousOptions.content === "string" ? previousOptions.content : null;
    if (item.kind !== "notebook" || (stored !== input.expectedContent && stored !== input.newOptions.content)) {
      throw new TRPCError({ code: "CONFLICT", message: "Notebook content changed; read it again" });
    }
  }
  if (input.expectedLayout) {
    if (input.expectedLayout.instanceId !== item.instanceId) {
      throw new TRPCError({ code: "CONFLICT", message: "Table was replaced; read it again" });
    }
    for (const key of ["columnOrder", "columnWidths"] as const) {
      if (!Object.hasOwn(input.newOptions, key)) continue;
      const stored = typeof previousOptions[key] === "string" ? previousOptions[key] : "";
      if (stored !== input.expectedLayout[key]) {
        throw new TRPCError({ code: "CONFLICT", message: "Table layout changed; read it again" });
      }
    }
  }
  const updatedOptions = { ...previousOptions, ...input.newOptions };
  if (item.kind === "timetable") {
    await validateTimetableOptionsChangeAsync(updatedOptions, previousOptions);
  }
  throwIfCustomWidgetPlacementChangeForbidden({
    isAdmin: ctx.session.user.permissions.includes("admin"),
    submittedItems: [{ id: item.id, kind: item.kind, options: updatedOptions }],
    storedItems: [{ id: item.id, kind: item.kind, options: previousOptions }],
  });
  return { item, previousOptions, updatedOptions };
}
