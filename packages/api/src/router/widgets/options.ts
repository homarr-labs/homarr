import { TRPCError } from "@trpc/server";
import { parse } from "superjson";
import { z } from "zod/v4";

import type { Session } from "@homarr/auth";
import type { Database } from "@homarr/db";
import { eq } from "@homarr/db";
import { getServerSettingsAsync } from "@homarr/db/queries";
import { boards, items } from "@homarr/db/schema";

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
    .mutation(saveItemOptionsAsync),
});

async function saveItemOptionsAsync({
  ctx,
  input,
}: {
  ctx: { db: Database; session: Session };
  input: z.infer<typeof itemOptionsSchema>;
}) {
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

  if (input.expectedInstanceId !== undefined && input.expectedInstanceId !== item.instanceId) {
    throw new TRPCError({ code: "CONFLICT", message: "Widget was replaced; read it again" });
  }
  const previousOptions = parse<Record<string, unknown>>(item.options);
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
  await updateStoredItemOptionsAsync(ctx.db, item, updatedOptions);
}
