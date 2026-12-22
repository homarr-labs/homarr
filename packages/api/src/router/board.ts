import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { TRPCError } from "@trpc/server";
import * as superjson from "superjson";
import { z } from "zod/v4";

import type { Session } from "@homarr/auth";
import { constructBoardPermissions } from "@homarr/auth/shared";
import { createId, FlattenError, getLayoutResizeSource, isRecord, serializeLayoutResizeSource } from "@homarr/common";
import type { GridAlgorithmItem } from "@homarr/common";
import type { DeviceType } from "@homarr/common/server";
import { createLogger } from "@homarr/core/infrastructure/logs";
import type { Database, HomarrDatabasePostgresql, InferInsertModel, InferSelectModel, SQL } from "@homarr/db";
import { and, asc, eq, gt, gte, handleTransactionsAsync, inArray, isNull, like, lt, not, or, sql } from "@homarr/db";
import { createDbInsertCollectionWithoutTransaction } from "@homarr/db/collection";
import { seedProtectedBoardLayoutsAsync } from "@homarr/db/migrations/seed";
import type { BoardWithLayoutPositions } from "@homarr/db/queries";
import { getServerSettingByKeyAsync, lockBoardAsync, writeBoardPlacementsAsync } from "@homarr/db/queries";
import {
  boardGroupPermissions,
  boardSaveReceipts,
  boards,
  boardUserPermissions,
  groupMembers,
  groupPermissions,
  groups,
  integrationItems,
  integrations,
  apps,
  itemLayouts,
  items,
  layouts,
  sectionCollapseStates,
  sectionLayouts,
  sections,
  users,
} from "@homarr/db/schema";
import type { BoardLane, IntegrationKind, WidgetKind } from "@homarr/definitions";
import {
  boardLanes,
  emptySuperJSON,
  everyoneGroup,
  getBoardLaneColumnCount,
  getBoardTabSections,
  getRootSectionLane,
  getWidgetIntegrationIssue,
  getWidgetIntegrationIssueMessage,
  getPermissionsWithChildren,
  getPermissionsWithParents,
  maxBoardTabs,
  normalizeBoardLayoutRoles,
  projectRootSections,
  rootSectionOffsets,
  widgetDefaultSizes,
  widgetKinds,
} from "@homarr/definitions";
import { normalizeAppWidgetOptions } from "@homarr/validation/app";
import {
  addItemToBoardSchema,
  boardByNameSchema,
  boardChangeVisibilitySchema,
  boardContentSchema,
  boardCreateSchema,
  boardDuplicateSchema,
  boardItemByIdSchema,
  boardItemSchema,
  boardLayoutFieldsSchema,
  boardPermissionsSchema,
  boardRenameSchema,
  boardResetLayoutSchema,
  boardSaveLayoutsSchema,
  boardSavePartialSettingsSchema,
  boardSavePermissionsSchema,
  boardSaveSchema,
  boardSettingsSchema,
  boardSummarySchema,
  boardUpdateLayoutSchema,
  normalizeMobileLayoutGutters,
  responsiveBoardLayoutsSchema,
  updateBoardItemLayoutSchema,
  updateBoardItemSchema,
} from "@homarr/validation/board";
import { getBoardLayoutBoundsIssue, getBoardPlacementBoundsIssue } from "@homarr/validation/board-layout-bounds";
import { BoardLayoutBoundsError } from "@homarr/validation/board-layout-bounds-error";
import { byIdSchema } from "@homarr/validation/common";
import { zodUnionFromArray } from "@homarr/validation/enums";
import type { BoardItemAdvancedOptions } from "@homarr/validation/shared";
import type { ContainerDeckOptions, DeckCardOptions } from "@homarr/validation/container-deck";
import {
  containerDeckOptionsSchema,
  canonicalizeDeckCards,
  createDeckLayerResolver,
  deckCardItemLimit,
  getDeckMembershipSignature,
  pruneDeckCards,
  remapDeckCards,
  resolveDeckCards,
} from "@homarr/validation/container-deck";
import {
  containerSectionOptionsSchema,
  itemAdvancedOptionsSchema,
  sectionSchema,
  sharedItemSchema,
} from "@homarr/validation/shared";

import { createTRPCRouter, permissionRequiredProcedure, protectedProcedure, publicProcedure } from "../trpc";
import { throwIfActionForbiddenAsync } from "./board/board-access";
import { updateStoredItemOptionsAsync } from "./board/item-options";
import { getLayoutsToSave } from "./board/layouts-to-save";
import { throwIfIntegrationActionsForbiddenAsync } from "./integration/integration-access";
import {
  throwIfCustomWidgetBoardDuplicationForbidden,
  throwIfCustomWidgetPlacementChangeForbidden,
} from "./board/custom-widget-placement-access";
import { throwIfPermissionPrincipalsInvalidAsync } from "./permission-principals";
import { validateTimetableOptionsChangeAsync } from "./widgets/timetable";

interface BoardItemPlacementRectangle {
  xOffset: number;
  yOffset: number;
  width: number;
  height: number;
}

const boardItemPlacementTails = new Map<string, Promise<void>>();
const boardSaveResultSchema = z.object({
  contentRevision: z.string(),
  createdItems: z.array(z.object({ id: z.string(), instanceId: z.string() })).optional(),
});
const parseBoardSaveReceipt = (receipt: { result: string }) => boardSaveResultSchema.parse(JSON.parse(receipt.result));

const getBoardSaveHash = (userId: string, input: z.infer<typeof boardSaveSchema>) =>
  createHash("sha256")
    .update(superjson.stringify([userId, input]))
    .digest("hex");

const defaultManageOverviewPreviewRows = 12;
const maxManageOverviewPreviewRows = 48;
const manageOverviewInputSchema = z
  .object({
    fullPreview: z.boolean().default(false),
    previewRowLimit: z.number().int().min(1).max(maxManageOverviewPreviewRows).optional(),
    userId: z.string().optional(),
  })
  .optional();

const serializeBoardItemPlacementAsync = async <T>(boardId: string, operation: () => Promise<T>) => {
  const previous = boardItemPlacementTails.get(boardId) ?? Promise.resolve();
  const { promise: current, resolve: release } = Promise.withResolvers<void>();
  const tail = previous.then(() => current);
  boardItemPlacementTails.set(boardId, tail);
  await previous;

  try {
    return await operation();
  } finally {
    release();
    if (boardItemPlacementTails.get(boardId) === tail) boardItemPlacementTails.delete(boardId);
  }
};

const findFirstAvailableBoardItemPosition = (
  placements: readonly BoardItemPlacementRectangle[],
  columnCount: number,
  size: { width: number; height: number },
) => {
  for (let yOffset = 0; yOffset < 9999; yOffset++) {
    for (let xOffset = 0; xOffset + size.width <= columnCount; xOffset++) {
      const overlaps = placements.some(
        (placement) =>
          placement.yOffset < yOffset + size.height &&
          placement.yOffset + placement.height > yOffset &&
          placement.xOffset < xOffset + size.width &&
          placement.xOffset + placement.width > xOffset,
      );
      if (!overlaps) return { xOffset, yOffset };
    }
  }
  return null;
};

const doBoardItemPlacementsOverlap = (left: BoardItemPlacementRectangle, right: BoardItemPlacementRectangle) =>
  left.yOffset < right.yOffset + right.height &&
  left.yOffset + left.height > right.yOffset &&
  left.xOffset < right.xOffset + right.width &&
  left.xOffset + left.width > right.xOffset;

const throwIfBoardLayoutBoundsInvalid = (issue: string | null) => {
  if (!issue) return;
  throw new TRPCError({ code: "BAD_REQUEST", message: issue, cause: new BoardLayoutBoundsError(issue) });
};

interface WidgetConfiguration {
  id: string;
  kind: WidgetKind;
  integrationIds: readonly string[];
}

const haveSameIntegrationIds = (left: readonly string[], right: readonly string[]) => {
  if (left.length !== right.length) return false;
  const sortedRight = right.toSorted();
  return left.toSorted().every((integrationId, index) => integrationId === sortedRight[index]);
};

const validateWidgetConfigurationsAsync = async (
  ctx: Parameters<typeof throwIfIntegrationActionsForbiddenAsync>[0],
  submittedItems: readonly WidgetConfiguration[],
  storedItems: readonly WidgetConfiguration[] = [],
) => {
  const storedItemsById = new Map(storedItems.map((item) => [item.id, item]));
  const changedItems = submittedItems.filter((item) => {
    const storedItem = storedItemsById.get(item.id);
    if (!storedItem || storedItem.kind !== item.kind) return true;
    return !haveSameIntegrationIds(item.integrationIds, storedItem.integrationIds);
  });
  if (changedItems.length === 0) return;

  const selectedIntegrationIds = [...new Set(changedItems.flatMap(({ integrationIds }) => integrationIds))];
  let integrationRecords: { id: string; kind: IntegrationKind }[] = [];
  if (selectedIntegrationIds.length > 0) {
    integrationRecords = await ctx.db.query.integrations.findMany({
      columns: { id: true, kind: true },
      where: inArray(integrations.id, selectedIntegrationIds),
    });
  }
  const integrationRecordsById = new Map(integrationRecords.map((integration) => [integration.id, integration]));
  const invalidIntegrationIds = selectedIntegrationIds.filter(
    (integrationId) => !integrationRecordsById.has(integrationId),
  );
  if (invalidIntegrationIds.length > 0) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Integration not found",
    });
  }

  const addedOrReconfiguredIntegrationIds = [
    ...new Set(
      changedItems.flatMap((item) => {
        const storedItem = storedItemsById.get(item.id);
        if (!storedItem || storedItem.kind !== item.kind) return item.integrationIds;
        return item.integrationIds.filter((integrationId) => !storedItem.integrationIds.includes(integrationId));
      }),
    ),
  ];
  await throwIfIntegrationActionsForbiddenAsync(ctx, addedOrReconfiguredIntegrationIds, "use");

  for (const item of changedItems) {
    const selectedIntegrationKinds = item.integrationIds.flatMap(
      (integrationId) => integrationRecordsById.get(integrationId)?.kind ?? [],
    );
    const integrationIssue = getWidgetIntegrationIssue(item.kind, selectedIntegrationKinds);
    if (!integrationIssue) continue;

    throw new TRPCError({
      code: "BAD_REQUEST",
      message: getWidgetIntegrationIssueMessage(item.kind, integrationIssue),
    });
  }
};

const searchAccessibleBoardsAsync = async (
  ctx: { db: Database; session: Session | null },
  query: string,
  limit?: number,
) => {
  const userId = ctx.session?.user.id;
  const { boardIds, currentUser, groupMemberships } = await getBoardAccessContextAsync(ctx.db, userId);

  const foundBoards = await ctx.db.query.boards.findMany({
    where: and(
      like(boards.name, `%${query}%`),
      ctx.session?.user.permissions.includes("board-view-all")
        ? undefined
        : or(eq(boards.isPublic, true), eq(boards.creatorId, ctx.session?.user.id ?? ""), inArray(boards.id, boardIds)),
    ),
    limit,
    orderBy: asc(boards.name),
    columns: {
      id: true,
      name: true,
      creatorId: true,
      isPublic: true,
      logoImageUrl: true,
    },
    with: {
      userPermissions: {
        where: eq(boardUserPermissions.userId, ctx.session?.user.id ?? ""),
      },
      groupPermissions: {
        where: getBoardGroupPermissionWhere(groupMemberships),
      },
    },
  });

  return foundBoards.map((board) => ({
    id: board.id,
    name: board.name,
    logoImageUrl: board.logoImageUrl,
    permissions: constructBoardPermissions(board, ctx.session),
    isHome: currentUser?.homeBoardId === board.id,
    isMobileHome: currentUser?.mobileHomeBoardId === board.id,
  }));
};

const boardManagementProcedures = {
  exists: permissionRequiredProcedure
    .requiresPermission("board-create")
    .input(z.string())
    .query(async ({ ctx, input: name }) => {
      try {
        await noBoardWithSimilarNameAsync(ctx.db, name);
        return false;
      } catch (error) {
        if (error instanceof TRPCError && error.code === "CONFLICT") {
          return true;
        }
        throw error;
      }
    }),
  getPublicBoards: publicProcedure.query(async ({ ctx }) => {
    return await ctx.db.query.boards.findMany({
      columns: {
        id: true,
        name: true,
        logoImageUrl: true,
      },
      where: eq(boards.isPublic, true),
    });
  }),
  getBoardsForGroup: permissionRequiredProcedure
    .requiresPermission("admin")
    .input(z.object({ groupId: z.string() }))
    .query(async ({ ctx, input }) => {
      const dbEveryoneAndCurrentGroup = await ctx.db.query.groups.findMany({
        where: or(eq(groups.name, everyoneGroup), eq(groups.id, input.groupId)),
        with: {
          boardPermissions: true,
          permissions: true,
        },
      });

      const distinctPermissions = new Set(
        dbEveryoneAndCurrentGroup.flatMap((group) => group.permissions.map(({ permission }) => permission)),
      );
      const canViewAllBoards = getPermissionsWithChildren([...distinctPermissions]).includes("board-view-all");

      const boardIds = dbEveryoneAndCurrentGroup.flatMap((group) =>
        group.boardPermissions.map(({ boardId }) => boardId),
      );
      const boardWhere = canViewAllBoards ? undefined : or(eq(boards.isPublic, true), inArray(boards.id, boardIds));

      return await ctx.db.query.boards.findMany({
        columns: {
          id: true,
          name: true,
          logoImageUrl: true,
        },
        where: boardWhere,
      });
    }),
  getAllBoards: publicProcedure
    .input(z.void())
    .output(z.array(boardSummarySchema))
    .meta({
      openapi: {
        method: "GET",
        path: "/api/boards",
        tags: ["boards"],
        protect: true,
        summary: "List accessible boards",
        description:
          "Return accessible boards with creator details, visibility, and the current user's desktop and mobile home flags. Anonymous callers can see public boards.",
      },
      mcp: {
        enabled: true,
        description:
          "List all boards the current user can access. Returns id, name, logoImageUrl, isPublic, creator, isHome and isMobileHome flags",
      },
    })
    .query(async ({ ctx }) => {
      const userId = ctx.session?.user.id;
      const { boardIds, currentUser, groupMemberships } = await getBoardAccessContextAsync(ctx.db, userId);
      const groupPermissionWhere = getBoardGroupPermissionWhere(groupMemberships);

      const dbBoards = await ctx.db.query.boards.findMany({
        columns: {
          id: true,
          name: true,
          logoImageUrl: true,
          isPublic: true,
        },
        with: {
          creator: {
            columns: {
              id: true,
              name: true,
              image: true,
            },
          },
          userPermissions: {
            where: eq(boardUserPermissions.userId, ctx.session?.user.id ?? ""),
          },
          groupPermissions: {
            where: groupPermissionWhere,
          },
        },
        where: getAccessibleBoardsWhere(ctx.session?.user.permissions.includes("board-view-all"), userId, boardIds),
      });
      return dbBoards.map((board) => ({
        ...board,
        isHome: currentUser?.homeBoardId === board.id,
        isMobileHome: currentUser?.mobileHomeBoardId === board.id,
      }));
    }),
  getManageOverview: publicProcedure.input(manageOverviewInputSchema).query(async ({ ctx, input }) => {
    const sessionUserId = ctx.session?.user.id;
    const userId = input?.userId ?? sessionUserId;
    if (userId !== sessionUserId && !ctx.session?.user.permissions.includes("admin")) {
      throw new TRPCError({ code: "FORBIDDEN", message: "You are not allowed to view boards for this user" });
    }
    const { boardIds, currentUser, groupMemberships } = await getBoardAccessContextAsync(ctx.db, userId);
    const groupPermissionWhere = getBoardGroupPermissionWhere(groupMemberships);
    const canViewAllBoards = getCanViewAllBoards(groupMemberships);
    let previewRowLimit = input?.previewRowLimit ?? defaultManageOverviewPreviewRows;
    if (input?.fullPreview) previewRowLimit = maxManageOverviewPreviewRows;

    const dbBoards = await ctx.db.query.boards.findMany({
      columns: {
        id: true,
        name: true,
        logoImageUrl: true,
        isPublic: true,
        primaryColor: true,
      },
      with: {
        creator: {
          columns: {
            id: true,
            name: true,
            image: true,
          },
        },
        userPermissions: {
          columns: { permission: true },
          where: eq(boardUserPermissions.userId, userId ?? ""),
        },
        groupPermissions: {
          columns: { permission: true },
          where: groupPermissionWhere,
        },
        layouts: {
          columns: {
            id: true,
            columnCount: true,
            leftGutterColumnCount: true,
            rightGutterColumnCount: true,
            breakpoint: true,
            role: true,
          },
          orderBy: (layout, { desc, sql }) => [
            sql`CASE WHEN ${layout.role} = 'base' THEN 0 ELSE 1 END`,
            desc(layout.breakpoint),
          ],
          limit: 1,
        },
        sections: {
          columns: {
            id: true,
            kind: true,
            xOffset: true,
            yOffset: true,
          },
          where: eq(sections.kind, "empty"),
          orderBy: (section, { asc }) => [asc(section.xOffset), asc(section.yOffset), asc(section.id)],
        },
      },
      where: getAccessibleBoardsWhere(canViewAllBoards, userId, boardIds),
    });

    const previewLayoutIds = dbBoards.flatMap((board) => board.layouts.map((layout) => layout.id));
    const rootSectionIds = dbBoards.flatMap((board) => board.sections.map((section) => section.id));
    const [rootPreviewItemLayouts, previewSectionLayouts] =
      previewLayoutIds.length > 0 && rootSectionIds.length > 0
        ? await Promise.all([
            ctx.db.query.itemLayouts.findMany({
              columns: {
                itemId: true,
                layoutId: true,
                sectionId: true,
                xOffset: true,
                yOffset: true,
                width: true,
                height: true,
              },
              with: {
                item: {
                  columns: { kind: true, options: true },
                },
              },
              where: and(
                inArray(itemLayouts.layoutId, previewLayoutIds),
                inArray(itemLayouts.sectionId, rootSectionIds),
                gte(itemLayouts.xOffset, 0),
                gte(itemLayouts.yOffset, 0),
                lt(itemLayouts.yOffset, previewRowLimit),
                gt(itemLayouts.width, 0),
                gt(itemLayouts.height, 0),
              ),
            }),
            ctx.db.query.sectionLayouts.findMany({
              columns: {
                sectionId: true,
                layoutId: true,
                parentSectionId: true,
                xOffset: true,
                yOffset: true,
                width: true,
                height: true,
              },
              with: {
                section: {
                  columns: { kind: true },
                },
              },
              where: and(
                inArray(sectionLayouts.layoutId, previewLayoutIds),
                inArray(sectionLayouts.parentSectionId, rootSectionIds),
                gte(sectionLayouts.xOffset, 0),
                gte(sectionLayouts.yOffset, 0),
                lt(sectionLayouts.yOffset, previewRowLimit),
                gt(sectionLayouts.width, 0),
                gt(sectionLayouts.height, 0),
              ),
            }),
          ])
        : [[], []];

    const previewContainerSectionIds = [
      ...new Set(
        previewSectionLayouts.filter((layout) => layout.section.kind === "container").map((layout) => layout.sectionId),
      ),
    ];
    const nestedPreviewItemLayouts =
      previewLayoutIds.length > 0 && previewContainerSectionIds.length > 0
        ? await ctx.db.query.itemLayouts.findMany({
            columns: {
              itemId: true,
              layoutId: true,
              sectionId: true,
              xOffset: true,
              yOffset: true,
              width: true,
              height: true,
            },
            with: {
              item: {
                columns: { kind: true, options: true },
              },
            },
            where: and(
              inArray(itemLayouts.layoutId, previewLayoutIds),
              inArray(itemLayouts.sectionId, previewContainerSectionIds),
              gte(itemLayouts.xOffset, 0),
              gte(itemLayouts.yOffset, 0),
              lt(itemLayouts.yOffset, previewRowLimit),
              gt(itemLayouts.width, 0),
              gt(itemLayouts.height, 0),
            ),
          })
        : [];
    const previewItemLayouts = [...rootPreviewItemLayouts, ...nestedPreviewItemLayouts];

    const appIdByItemId = new Map(
      previewItemLayouts.flatMap((layout) => {
        if (layout.item.kind !== "app") return [];
        try {
          const { appId } = superjson.parse<{ appId?: unknown }>(layout.item.options);
          return typeof appId === "string" ? [[layout.itemId, appId] as const] : [];
        } catch {
          return [];
        }
      }),
    );
    const previewAppIds = [...new Set(appIdByItemId.values())];
    const previewApps =
      previewAppIds.length > 0
        ? await ctx.db.query.apps.findMany({
            columns: { id: true, iconUrl: true },
            where: inArray(apps.id, previewAppIds),
          })
        : [];
    const appIconUrlById = new Map(previewApps.map((app) => [app.id, app.iconUrl]));

    return dbBoards.map(({ layouts: boardLayouts, sections: boardSections, ...board }) => {
      const previewLayout = boardLayouts.at(0);

      const rootsByLane = new Map<BoardLane, (typeof boardSections)[number]>();
      for (const section of boardSections) {
        const lane = getRootSectionLane(section.xOffset);
        if (!rootsByLane.has(lane)) rootsByLane.set(lane, section);
      }
      const previewRoots = boardLanes.flatMap((lane) => {
        const root = rootsByLane.get(lane);
        return root ? [{ id: root.id, kind: "empty" as const, xOffset: root.xOffset, layouts: [] }] : [];
      });

      const rootColumnCountById = new Map(
        boardLanes.flatMap((lane) => {
          const root = rootsByLane.get(lane);
          return root && previewLayout ? [[root.id, getBoardLaneColumnCount(previewLayout, lane)] as const] : [];
        }),
      );
      const isInsideRootLane = (layout: { sectionId: string; xOffset: number }) => {
        const columnCount = rootColumnCountById.get(layout.sectionId);
        return columnCount !== undefined && columnCount > 0 && layout.xOffset < columnCount;
      };
      const isInsideParentRootLane = (layout: { parentSectionId: string | null; xOffset: number }) => {
        if (!layout.parentSectionId) return false;
        const columnCount = rootColumnCountById.get(layout.parentSectionId);
        return columnCount !== undefined && columnCount > 0 && layout.xOffset < columnCount;
      };

      const containerPreview = previewLayout
        ? previewSectionLayouts
            .filter(
              (layout) =>
                layout.layoutId === previewLayout.id &&
                layout.section.kind === "container" &&
                isInsideParentRootLane(layout),
            )
            .map((layout) => ({
              id: layout.sectionId,
              kind: "container" as const,
              xOffset: null,
              layouts: [layout],
            }))
        : [];
      const visibleContainerSizeById = new Map(
        containerPreview.map((section) => [section.id, section.layouts[0]] as const),
      );
      const isInsideVisibleContainer = (layout: { sectionId: string; xOffset: number; yOffset: number }) => {
        const containerLayout = visibleContainerSizeById.get(layout.sectionId);
        return (
          containerLayout !== undefined &&
          layout.xOffset < containerLayout.width &&
          layout.yOffset < containerLayout.height
        );
      };
      const itemPreview = previewLayout
        ? previewItemLayouts
            .filter(
              (layout) =>
                layout.layoutId === previewLayout.id && (isInsideRootLane(layout) || isInsideVisibleContainer(layout)),
            )
            .map((layout) => {
              const appId = appIdByItemId.get(layout.itemId);
              return {
                id: layout.itemId,
                kind: layout.item.kind,
                iconUrl: appId ? appIconUrlById.get(appId) : undefined,
                layouts: [layout],
              };
            })
        : [];

      return {
        ...board,
        isHome: currentUser?.homeBoardId === board.id,
        isMobileHome: currentUser?.mobileHomeBoardId === board.id,
        preview: previewLayout
          ? {
              primaryColor: board.primaryColor,
              layouts: [previewLayout],
              sections: [...previewRoots, ...containerPreview],
              items: itemPreview,
            }
          : null,
      };
    });
  }),
  catalog: publicProcedure
    .meta({ mcp: { enabled: true, description: "List every board the current user can access." } })
    .query(async ({ ctx }) => searchAccessibleBoardsAsync(ctx, "")),
  search: publicProcedure
    .meta({
      mcp: {
        enabled: true,
        description: "Search accessible boards by name. REQUIRED: query (string). OPTIONAL: limit (number).",
      },
    })
    .input(z.object({ query: z.string(), limit: z.number().min(1).max(100).default(10) }))
    .query(async ({ ctx, input }) => searchAccessibleBoardsAsync(ctx, input.query, input.limit)),
  createBoard: permissionRequiredProcedure
    .requiresPermission("board-create")
    .meta({
      openapi: {
        method: "POST",
        path: "/api/boards",
        tags: ["boards"],
        protect: true,
        summary: "Create a board",
        description:
          "Create a board under a unique name with base and mobile layouts. Optional gutter column counts apply to the base layout. Requires board-create permission. Returns the board ID, name, base layout ID, and mobile layout ID; sets the creator's home board if none is selected.",
      },
      mcp: {
        enabled: true,
        effect: "additive",
        description:
          "Create a new board with a unique name, column count (1-24), isPublic flag, and optional leftGutterColumnCount/rightGutterColumnCount (0-3 each, Base layout only; together they must leave at least one column). Returns { boardId, name, layoutId, mobileLayoutId }, where layoutId is the Base layout. Requires board-create permission",
      },
    })
    .input(boardCreateSchema)
    .output(z.object({ boardId: z.string(), name: z.string(), layoutId: z.string(), mobileLayoutId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await noBoardWithSimilarNameAsync(ctx.db, input.name);

      const boardId = createId();
      const mobileLayoutId = createId();
      const baseLayoutId = createId();
      const gutterColumnCounts = {
        left: input.leftGutterColumnCount ?? 0,
        right: input.rightGutterColumnCount ?? 0,
      };

      const user = await ctx.db.query.users.findFirst({
        where: eq(users.id, ctx.session.user.id),
        columns: {
          id: true,
          homeBoardId: true,
          mobileHomeBoardId: true,
        },
      });
      // Creation only sets the default Home board, even when requested from a mobile device.
      const homeBoardId = await getHomeIdBoardAsync(ctx.db, user ?? null, undefined);

      const createBoardCollection = createDbInsertCollectionWithoutTransaction(["boards", "sections", "layouts"]);

      createBoardCollection.boards.push({
        id: boardId,
        name: input.name,
        isPublic: input.isPublic,
        creatorId: ctx.session.user.id,
      });
      createBoardCollection.sections.push({
        id: createId(),
        kind: "empty",
        xOffset: 0,
        yOffset: 0,
        boardId,
      });
      for (const lane of ["left", "right"] as const) {
        if (gutterColumnCounts[lane] === 0) continue;
        createBoardCollection.sections.push({
          id: createId(),
          kind: "empty",
          xOffset: rootSectionOffsets[lane],
          yOffset: 0,
          boardId,
        });
      }
      createBoardCollection.layouts.push(
        {
          id: mobileLayoutId,
          name: "Mobile",
          columnCount: 3,
          leftGutterColumnCount: 0,
          rightGutterColumnCount: 0,
          breakpoint: 0,
          role: "mobile",
          boardId,
        },
        {
          id: baseLayoutId,
          name: "Base",
          columnCount: input.columnCount,
          leftGutterColumnCount: gutterColumnCounts.left,
          rightGutterColumnCount: gutterColumnCounts.right,
          breakpoint: 768,
          role: "base",
          boardId,
        },
      );

      await createBoardCollection.insertAllAsync(ctx.db);

      if (!homeBoardId) {
        await ctx.db
          .update(users)
          .set({ homeBoardId: boardId })
          .where(and(eq(users.id, ctx.session.user.id), isNull(users.homeBoardId)));
      }

      return { boardId, name: input.name, layoutId: baseLayoutId, mobileLayoutId };
    }),
  duplicateBoard: permissionRequiredProcedure
    .requiresPermission("board-create")
    .meta({
      openapi: {
        method: "POST",
        path: "/api/boards/{id}/duplicate",
        tags: ["boards"],
        protect: true,
        summary: "Duplicate a board",
        description:
          "Copy a board under a unique name and return the IDs of the copy and its base and mobile layouts. Requires board-create permission, view access to the source, and use access to its linked integrations. Widget configurations must be valid; boards containing Custom Widgets require admin permission.",
      },
      mcp: {
        enabled: true,
        effect: "additive",
        description:
          "Duplicate an existing board into a new board. Requires board-create permission, view permission on the source board, and use permission for every linked integration. Every widget-integration configuration must be valid. REQUIRED: id (source board ID), name (unique name for the new board). Returns { boardId, baseLayoutId, mobileLayoutId }",
      },
    })
    .input(boardDuplicateSchema)
    .output(z.object({ boardId: z.string(), baseLayoutId: z.string(), mobileLayoutId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.id), "view");
      await noBoardWithSimilarNameAsync(ctx.db, input.name);

      const board = await ctx.db.query.boards.findFirst({
        where: eq(boards.id, input.id),
        with: {
          layouts: true,
          sections: {
            with: {
              collapseStates: true,
              layouts: true,
            },
          },
          items: {
            with: {
              layouts: true,
              integrations: true,
            },
          },
        },
      });

      if (!board) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Board not found",
        });
      }

      const { sections: boardSections, items: boardItems, layouts: boardLayouts, ...boardProps } = board;
      throwIfCustomWidgetBoardDuplicationForbidden(ctx.session.user.permissions.includes("admin"), boardItems);
      await validateWidgetConfigurationsAsync(
        ctx,
        boardItems.map((item) => ({
          id: item.id,
          kind: item.kind,
          integrationIds: item.integrations.map(({ integrationId }) => integrationId),
        })),
      );

      const newBoardId = createId();

      const generatedMobileLayoutId = createId();
      const generatedMobilePositions =
        boardLayouts.length === 1 && boardLayouts[0]
          ? getUpdatedBoardLayout(board, {
              previous: {
                layoutId: boardLayouts[0].id,
                columnCount: boardLayouts[0].columnCount,
                leftGutterColumnCount: boardLayouts[0].leftGutterColumnCount,
                rightGutterColumnCount: boardLayouts[0].rightGutterColumnCount,
              },
              current: {
                layoutId: generatedMobileLayoutId,
                columnCount: 3,
                leftGutterColumnCount: 0,
                rightGutterColumnCount: 0,
              },
            })
          : null;
      const normalizedBoardLayouts =
        boardLayouts.length === 0
          ? [
              {
                id: generatedMobileLayoutId,
                name: "Mobile",
                columnCount: 3,
                leftGutterColumnCount: 0,
                rightGutterColumnCount: 0,
                breakpoint: 0,
                role: "mobile" as const,
                boardId: board.id,
              },
              {
                id: createId(),
                name: "Base",
                columnCount: 10,
                leftGutterColumnCount: 0,
                rightGutterColumnCount: 0,
                breakpoint: 768,
                role: "base" as const,
                boardId: board.id,
              },
            ]
          : boardLayouts.length === 1 && boardLayouts[0]
            ? [
                {
                  id: generatedMobileLayoutId,
                  name: "Mobile",
                  columnCount: 3,
                  leftGutterColumnCount: 0,
                  rightGutterColumnCount: 0,
                  breakpoint: 0,
                  role: "mobile" as const,
                  boardId: board.id,
                },
                { ...boardLayouts[0], breakpoint: 768, role: "base" as const },
              ]
            : normalizeBoardLayoutRoles(boardLayouts);
      const layoutsMap = new Map<string, string>(normalizedBoardLayouts.map((layout) => [layout.id, createId()]));
      const layoutsToInsert = normalizedBoardLayouts.map((layout) => ({
        ...layout,
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        id: layoutsMap.get(layout.id)!,
        boardId: newBoardId,
        resizeSource: null,
      }));
      const baseLayout = layoutsToInsert.find((layout) => layout.role === "base");
      const mobileLayout = layoutsToInsert.find((layout) => layout.role === "mobile");
      if (!baseLayout || !mobileLayout) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Board must have a Base and a Mobile layout" });
      }

      const itemMap = new Map<string, string>(boardItems.map((item) => [item.id, createId()]));
      const sectionMap = new Map<string, string>(boardSections.map((section) => [section.id, createId()]));
      const sectionsToInsert: InferInsertModel<typeof sections>[] = boardSections.map(
        ({ collapseStates: _, layouts: _layouts, ...section }) => {
          let options = section.options;
          if (section.kind === "container" && options) {
            const parsed: unknown = superjson.parse(options);
            if (isRecord(parsed) && isRecord(parsed.autoExpand) && typeof parsed.autoExpand.itemId === "string") {
              options = superjson.stringify({
                ...parsed,
                autoExpand: {
                  ...parsed.autoExpand,
                  itemId: itemMap.get(parsed.autoExpand.itemId) ?? null,
                },
              });
            }
            options = remapStoredDeckItems(options, itemMap);
          }
          return {
            ...section,
            options,
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
            id: sectionMap.get(section.id)!,
            boardId: newBoardId,
          };
        },
      );

      const sectionLayoutsToInsert: InferInsertModel<typeof sectionLayouts>[] = boardSections
        .flatMap((section) =>
          section.layouts.map(
            (layoutSection): InferInsertModel<typeof sectionLayouts> => ({
              ...layoutSection,
              // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
              layoutId: layoutsMap.get(layoutSection.layoutId)!,
              // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
              sectionId: sectionMap.get(layoutSection.sectionId)!,
              parentSectionId: layoutSection.parentSectionId
                ? // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                  sectionMap.get(layoutSection.parentSectionId)!
                : layoutSection.parentSectionId,
            }),
          ),
        )
        .concat(
          (generatedMobilePositions?.sectionLayouts ?? []).map((layoutSection) => ({
            ...layoutSection,
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
            layoutId: layoutsMap.get(layoutSection.layoutId)!,
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
            sectionId: sectionMap.get(layoutSection.sectionId)!,
            parentSectionId: layoutSection.parentSectionId
              ? // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                sectionMap.get(layoutSection.parentSectionId)!
              : null,
          })),
        );
      const sectionCollapseStatesToInsert: InferInsertModel<typeof sectionCollapseStates>[] = boardSections.flatMap(
        (section) =>
          section.collapseStates.map(
            (collapseState): InferInsertModel<typeof sectionCollapseStates> => ({
              ...collapseState,
              // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
              sectionId: sectionMap.get(collapseState.sectionId)!,
            }),
          ),
      );

      const itemsToInsert: InferInsertModel<typeof items>[] = boardItems.map(
        ({ integrations: _, layouts: _layouts, instanceId: _instanceId, ...item }) => ({
          ...item,
          // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
          id: itemMap.get(item.id)!,
          boardId: newBoardId,
        }),
      );

      const itemLayoutsToInsert: InferInsertModel<typeof itemLayouts>[] = boardItems
        .flatMap((item) =>
          item.layouts.map(
            (layoutSection): InferInsertModel<typeof itemLayouts> => ({
              ...layoutSection,
              // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
              sectionId: sectionMap.get(layoutSection.sectionId)!,
              // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
              itemId: itemMap.get(layoutSection.itemId)!,
              // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
              layoutId: layoutsMap.get(layoutSection.layoutId)!,
            }),
          ),
        )
        .concat(
          (generatedMobilePositions?.itemSectionLayouts ?? []).map((layoutSection) => ({
            ...layoutSection,
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
            sectionId: sectionMap.get(layoutSection.sectionId)!,
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
            itemId: itemMap.get(layoutSection.itemId)!,
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
            layoutId: layoutsMap.get(layoutSection.layoutId)!,
          })),
        );

      const itemIntegrationsToInsert = boardItems.flatMap((item) =>
        item.integrations.map((integration) => ({
          // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
          itemId: itemMap.get(item.id)!,
          integrationId: integration.integrationId,
        })),
      );

      await handleTransactionsAsync(ctx.db, {
        async handleAsync(db, schema) {
          await db.transaction(async (transaction) => {
            await transaction.insert(schema.boards).values({
              ...boardProps,
              id: newBoardId,
              name: input.name,
              creatorId: ctx.session.user.id,
            });

            if (layoutsToInsert.length > 0) {
              await transaction.insert(schema.layouts).values(layoutsToInsert);
            }

            if (sectionsToInsert.length > 0) {
              await transaction.insert(schema.sections).values(sectionsToInsert);
            }

            if (sectionLayoutsToInsert.length > 0) {
              await transaction.insert(schema.sectionLayouts).values(sectionLayoutsToInsert);
            }

            if (sectionCollapseStatesToInsert.length > 0) {
              await transaction.insert(schema.sectionCollapseStates).values(sectionCollapseStatesToInsert);
            }

            if (itemsToInsert.length > 0) {
              await transaction.insert(schema.items).values(itemsToInsert);
            }

            if (itemLayoutsToInsert.length > 0) {
              await transaction.insert(schema.itemLayouts).values(itemLayoutsToInsert);
            }

            if (itemIntegrationsToInsert.length > 0) {
              await transaction.insert(schema.integrationItems).values(itemIntegrationsToInsert);
            }
          });
        },
        handleSync(db) {
          db.transaction((transaction) => {
            transaction
              .insert(boards)
              .values({
                ...boardProps,
                id: newBoardId,
                name: input.name,
                creatorId: ctx.session.user.id,
              })
              .run();

            if (layoutsToInsert.length > 0) {
              transaction.insert(layouts).values(layoutsToInsert).run();
            }

            if (sectionsToInsert.length > 0) {
              transaction.insert(sections).values(sectionsToInsert).run();
            }

            if (sectionLayoutsToInsert.length > 0) {
              transaction.insert(sectionLayouts).values(sectionLayoutsToInsert).run();
            }

            if (sectionCollapseStatesToInsert.length > 0) {
              transaction.insert(sectionCollapseStates).values(sectionCollapseStatesToInsert).run();
            }

            if (itemsToInsert.length > 0) {
              transaction.insert(items).values(itemsToInsert).run();
            }

            if (itemLayoutsToInsert.length > 0) {
              transaction.insert(itemLayouts).values(itemLayoutsToInsert).run();
            }

            if (itemIntegrationsToInsert.length > 0) {
              transaction.insert(integrationItems).values(itemIntegrationsToInsert).run();
            }
          });
        },
      });

      return { boardId: newBoardId, baseLayoutId: baseLayout.id, mobileLayoutId: mobileLayout.id };
    }),
  renameBoard: protectedProcedure
    .meta({
      openapi: {
        method: "PATCH",
        path: "/api/boards/{id}/name",
        tags: ["boards"],
        protect: true,
        summary: "Rename a board",
        description: "Change a board's name to a unique name. Requires full access to the board.",
      },
      mcp: {
        enabled: true,
        description:
          "Rename a board by ID. Requires full permission on the board. REQUIRED: id (board ID), name (new unique board name)",
      },
    })
    .input(boardRenameSchema)
    .output(z.void())
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.id), "full");

      await noBoardWithSimilarNameAsync(ctx.db, input.name, [input.id]);

      await ctx.db.update(boards).set({ name: input.name }).where(eq(boards.id, input.id));
    }),
  changeBoardVisibility: protectedProcedure
    .meta({
      openapi: {
        method: "PATCH",
        path: "/api/boards/{id}/visibility",
        tags: ["boards"],
        protect: true,
        summary: "Change board visibility",
        description:
          "Make a board public or private. Requires full access to the board. A board selected as an instance desktop or mobile home board cannot be made private.",
      },
      mcp: {
        enabled: true,
        description:
          "Change board visibility. Requires full permission on the board. REQUIRED: id (board ID), visibility ('public' or 'private'). Home boards cannot be made private",
      },
    })
    .input(boardChangeVisibilitySchema)
    .output(z.void())
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.id), "full");
      const boardSettings = await getServerSettingByKeyAsync(ctx.db, "board");

      if (
        input.visibility !== "public" &&
        (boardSettings.homeBoardId === input.id || boardSettings.mobileHomeBoardId === input.id)
      ) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Cannot make home board private",
        });
      }

      await ctx.db
        .update(boards)
        .set({ isPublic: input.visibility === "public" })
        .where(eq(boards.id, input.id));
    }),
  deleteBoard: protectedProcedure
    .meta({
      openapi: {
        method: "DELETE",
        path: "/api/boards/{id}",
        tags: ["boards"],
        protect: true,
        summary: "Delete a board",
        description: "Delete a board by ID. Requires full access to the board.",
      },
      mcp: {
        enabled: true,
        effect: "destructive",
        description:
          "Delete a board by its ID. Requires full permission on the board. Use board_getAllBoards to find the board ID",
      },
    })
    .input(z.object({ id: z.string() }))
    .output(z.void())
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.id), "full");

      await ctx.db.delete(boards).where(eq(boards.id, input.id));
    }),
  setHomeBoard: protectedProcedure
    .meta({
      openapi: {
        method: "PATCH",
        path: "/api/boards/{id}/home",
        tags: ["boards"],
        protect: true,
        summary: "Set your desktop home board",
        description: "Select the current user's desktop home board. Requires view access to the board.",
      },
      mcp: {
        enabled: true,
        description:
          "Set the current user's desktop home board. Requires view permission on the board. REQUIRED: id (board ID)",
      },
    })
    .input(z.object({ id: z.string() }))
    .output(z.void())
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.id), "view");

      await ctx.db.update(users).set({ homeBoardId: input.id }).where(eq(users.id, ctx.session.user.id));
    }),
  setMobileHomeBoard: protectedProcedure
    .meta({
      openapi: {
        method: "PATCH",
        path: "/api/boards/{id}/mobile-home",
        tags: ["boards"],
        protect: true,
        summary: "Set your mobile home board",
        description: "Select the current user's mobile home board. Requires view access to the board.",
      },
      mcp: {
        enabled: true,
        description:
          "Set the current user's mobile home board. Requires view permission on the board. REQUIRED: id (board ID)",
      },
    })
    .input(z.object({ id: z.string() }))
    .output(z.void())
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.id), "view");

      await ctx.db.update(users).set({ mobileHomeBoardId: input.id }).where(eq(users.id, ctx.session.user.id));
    }),
  getHomeBoard: publicProcedure.query(async ({ ctx }) => {
    const userId = ctx.session?.user.id;
    const user = userId
      ? ((await ctx.db.query.users.findFirst({
          where: eq(users.id, userId),
        })) ?? null)
      : null;

    const homeBoardId = await getHomeIdBoardAsync(ctx.db, user, ctx.deviceType);

    if (!homeBoardId) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "No home board found",
      });
    }

    const boardWhere = eq(boards.id, homeBoardId);

    await throwIfActionForbiddenAsync(ctx, boardWhere, "view");

    return await getFullBoardWithWhereAsync(ctx.db, boardWhere, ctx.session?.user.id ?? null);
  }),
  getBoardByName: publicProcedure
    .meta({
      mcp: {
        enabled: true,
        description:
          "Read a board by name, including current sections, items, widget options and layout IDs used by board_saveBoard and board_saveLayouts. Only accessible boards are returned; obtain names from board_catalog. For item IDs/options/placements, prefer the smaller paginated board_getItems; use board_updateItemOptions or board_deleteItem for a single-item change.",
      },
    })
    .input(boardByNameSchema)
    .query(async ({ input, ctx }) => {
      const boardWhere = eq(sql`UPPER(${boards.name})`, input.name.toUpperCase());
      await throwIfActionForbiddenAsync(ctx, boardWhere, "view");

      return await getFullBoardWithWhereAsync(ctx.db, boardWhere, ctx.session?.user.id ?? null);
    }),
  getBoardSettings: protectedProcedure
    .meta({
      openapi: {
        method: "GET",
        path: "/api/boards/{id}/settings",
        tags: ["boards"],
        protect: true,
        summary: "Read board settings",
        description: "Read editable board settings. Requires modify access to the board.",
      },
      mcp: {
        enabled: true,
        description:
          "Read the editable visual and behavior settings for one board, including its current custom CSS. Requires modify permission. REQUIRED: id (board ID). Call this before proposing board settings or custom CSS changes",
      },
    })
    .input(z.object({ id: z.string() }))
    .output(boardSettingsSchema)
    .query(async ({ input, ctx }) => {
      const boardWhere = eq(boards.id, input.id);
      await throwIfActionForbiddenAsync(ctx, boardWhere, "modify");

      const board = await ctx.db.query.boards.findFirst({
        columns: {
          id: true,
          name: true,
          pageTitle: true,
          metaTitle: true,
          logoImageUrl: true,
          faviconImageUrl: true,
          backgroundImageUrl: true,
          backgroundImageAttachment: true,
          backgroundImageRepeat: true,
          backgroundImageSize: true,
          primaryColor: true,
          secondaryColor: true,
          opacity: true,
          containerOpacity: true,
          customCss: true,
          iconColor: true,
          itemRadius: true,
          disableStatus: true,
        },
        where: boardWhere,
      });
      if (!board) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Board not found" });
      }

      return {
        ...board,
        pageTitle: board.pageTitle ?? "",
        metaTitle: board.metaTitle ?? "",
        logoImageUrl: board.logoImageUrl ?? "",
        faviconImageUrl: board.faviconImageUrl ?? "",
        backgroundImageUrl: board.backgroundImageUrl ?? "",
        customCss: board.customCss ?? "",
        iconColor: board.iconColor ?? "",
      };
    }),
  getBoardLayouts: protectedProcedure
    .meta({
      openapi: {
        method: "GET",
        path: "/api/boards/{id}/layouts",
        tags: ["boards"],
        protect: true,
        summary: "Read dashboard layouts",
        description:
          "Read a board's Mobile, Base, and custom layouts ordered by breakpoint. Requires view access to the board.",
      },
    })
    .input(z.object({ id: z.string() }))
    .output(z.array(boardLayoutFieldsSchema))
    .query(async ({ ctx, input }) => {
      const boardWhere = eq(boards.id, input.id);
      await throwIfActionForbiddenAsync(ctx, boardWhere, "view");

      const boardLayouts = await ctx.db.query.layouts.findMany({
        columns: {
          id: true,
          name: true,
          columnCount: true,
          leftGutterColumnCount: true,
          rightGutterColumnCount: true,
          breakpoint: true,
          role: true,
        },
        where: eq(layouts.boardId, input.id),
        orderBy: asc(layouts.breakpoint),
      });
      if (ctx.session.apiKey?.readOnly || !boardLayoutsNeedRepair(boardLayouts)) return boardLayouts;

      const board = await getFullBoardWithWhereAsync(ctx.db, boardWhere, ctx.session.user.id);
      return board.layouts.map(({ resizeSource: _, ...layout }) => layout);
    }),
  saveLayouts: protectedProcedure
    .meta({
      openapi: {
        method: "PUT",
        path: "/api/boards/{id}/layouts",
        tags: ["boards"],
        protect: true,
        summary: "Save dashboard layouts",
        description: "Save the same responsive layout settings used by the dashboard editor. Requires modify access.",
      },
      mcp: {
        enabled: true,
        description:
          "Save dashboard layouts, preserving one Mobile and one Base layout. Requires modify access. Supply the board id and its complete layouts array from board_getBoardByName.",
      },
    })
    .input(boardSaveLayoutsSchema)
    .output(boardSaveLayoutsSchema.shape.layouts)
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.id), "modify");

      return await serializeBoardItemPlacementAsync(input.id, () =>
        saveBoardLayoutsAsync(ctx.db, input.id, (storedLayouts) => resolveBoardLayouts(input, storedLayouts), {
          keepAddedLayoutIds: input.initialLayouts !== undefined,
        }),
      );
    }),
  updateLayout: protectedProcedure
    .meta({
      openapi: {
        method: "PATCH",
        path: "/api/boards/{boardId}/layouts/{layoutId}",
        tags: ["boards"],
        protect: true,
        summary: "Update one dashboard layout",
        description:
          "Change one layout's name, column count, gutter column counts, or breakpoint and keep the other layouts. Items are rearranged as when saving all layouts. Requires modify access. The Mobile layout keeps breakpoint 0 and has no gutters.",
      },
    })
    .input(boardUpdateLayoutSchema)
    .output(boardLayoutFieldsSchema)
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.boardId), "modify");

      const savedLayouts = await serializeBoardItemPlacementAsync(input.boardId, () =>
        saveBoardLayoutsAsync(ctx.db, input.boardId, (storedLayouts) => {
          if (!storedLayouts.some((layout) => layout.id === input.layoutId)) {
            throw new TRPCError({ code: "NOT_FOUND", message: "Layout not found" });
          }

          const parsedLayouts = responsiveBoardLayoutsSchema.safeParse(
            normalizeMobileLayoutGutters(storedLayouts).map((layout) =>
              layout.id === input.layoutId
                ? {
                    ...layout,
                    name: input.name ?? layout.name,
                    columnCount: input.columnCount ?? layout.columnCount,
                    leftGutterColumnCount: input.leftGutterColumnCount ?? layout.leftGutterColumnCount,
                    rightGutterColumnCount: input.rightGutterColumnCount ?? layout.rightGutterColumnCount,
                    breakpoint: input.breakpoint ?? layout.breakpoint,
                  }
                : layout,
            ),
          );
          if (!parsedLayouts.success) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              cause: parsedLayouts.error,
              message: parsedLayouts.error.message,
            });
          }

          return parsedLayouts.data;
        }),
      );
      const savedLayout = savedLayouts.find((layout) => layout.id === input.layoutId);
      if (!savedLayout) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Layout not found" });
      }

      return savedLayout;
    }),
  resetLayout: protectedProcedure
    .meta({
      openapi: {
        method: "POST",
        path: "/api/boards/{boardId}/layouts/{layoutId}/reset",
        tags: ["boards"],
        protect: true,
        summary: "Reset a dashboard layout",
        description: "Reset a Mobile or custom layout from the Base layout. Requires modify access.",
      },
      mcp: {
        enabled: true,
        effect: "destructive",
        description:
          "Reset a board's Mobile or custom layout from its Base layout while preserving the target layout settings. Requires modify permission. REQUIRED: boardId (board ID), layoutId (non-Base layout ID)",
      },
    })
    .input(boardResetLayoutSchema)
    .output(z.void())
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.boardId), "modify");

      await serializeBoardItemPlacementAsync(input.boardId, async () => {
        const { board, snapshot } = await getBoardForWriteAsync(ctx.db, input.boardId, "layouts");
        const targetLayout = board.layouts.find((layout) => layout.id === input.layoutId);
        const baseLayout = board.layouts.find((layout) => layout.role === "base");

        if (!targetLayout) throw new TRPCError({ code: "NOT_FOUND", message: "Layout not found" });
        if (!baseLayout) {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Board must have a Base layout" });
        }
        if (targetLayout.role === "base") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "The Base layout cannot be reset" });
        }

        const deckUpdates = getDeckUpdatesAfterLayoutRemoval(snapshot, [targetLayout.id]);
        const projectedLayout = getUpdatedBoardLayout(board, {
          previous: {
            layoutId: baseLayout.id,
            columnCount: baseLayout.columnCount,
            leftGutterColumnCount: baseLayout.leftGutterColumnCount,
            rightGutterColumnCount: baseLayout.rightGutterColumnCount,
          },
          current: {
            layoutId: targetLayout.id,
            columnCount: targetLayout.columnCount,
            leftGutterColumnCount: targetLayout.leftGutterColumnCount,
            rightGutterColumnCount: targetLayout.rightGutterColumnCount,
          },
        });

        await handleTransactionsAsync(ctx.db, {
          async handleAsync(db, schema) {
            await writeBoardSnapshotAsync(db, snapshot, async (transaction) => {
              await transaction
                .update(schema.layouts)
                .set({ resizeSource: null })
                .where(eq(schema.layouts.id, targetLayout.id));
              await transaction.delete(schema.itemLayouts).where(eq(schema.itemLayouts.layoutId, targetLayout.id));
              await transaction
                .delete(schema.sectionLayouts)
                .where(eq(schema.sectionLayouts.layoutId, targetLayout.id));
              if (projectedLayout.itemSectionLayouts.length > 0) {
                await transaction.insert(schema.itemLayouts).values(projectedLayout.itemSectionLayouts);
              }
              if (projectedLayout.sectionLayouts.length > 0) {
                await transaction.insert(schema.sectionLayouts).values(projectedLayout.sectionLayouts);
              }
              for (const { id, options } of deckUpdates) {
                await transaction.update(schema.sections).set({ options }).where(eq(schema.sections.id, id));
              }
            });
          },
          handleSync(db) {
            writeBoardSnapshot(db, snapshot, (transaction) => {
              transaction.update(layouts).set({ resizeSource: null }).where(eq(layouts.id, targetLayout.id)).run();
              transaction.delete(itemLayouts).where(eq(itemLayouts.layoutId, targetLayout.id)).run();
              transaction.delete(sectionLayouts).where(eq(sectionLayouts.layoutId, targetLayout.id)).run();
              if (projectedLayout.itemSectionLayouts.length > 0) {
                transaction.insert(itemLayouts).values(projectedLayout.itemSectionLayouts).run();
              }
              if (projectedLayout.sectionLayouts.length > 0) {
                transaction.insert(sectionLayouts).values(projectedLayout.sectionLayouts).run();
              }
              for (const { id, options } of deckUpdates) {
                transaction.update(sections).set({ options }).where(eq(sections.id, id)).run();
              }
            });
          },
        });
      });
    }),
  savePartialBoardSettings: protectedProcedure
    .meta({
      openapi: {
        method: "PATCH",
        path: "/api/boards/{id}/settings",
        tags: ["boards"],
        protect: true,
        summary: "Update board settings",
        description:
          "Update the supplied appearance, metadata, background, custom CSS, or status settings. Omitted settings remain unchanged. Requires modify access to the board.",
      },
      mcp: {
        enabled: true,
        description:
          "Update visual and behavior settings for a board. Requires modify permission. REQUIRED: id (board ID). Optional fields include pageTitle, metaTitle, logoImageUrl, faviconImageUrl, backgroundImageUrl, colors, opacity, containerOpacity, customCss, itemRadius, and disableStatus. Set containerOpacity to null to follow opacity. Set primaryColor, secondaryColor, or itemRadius to null to inherit the instance theme.",
      },
    })
    .input(boardSavePartialSettingsSchema.extend({ id: z.string() }))
    .output(z.void())
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.id), "modify");

      await ctx.db
        .update(boards)
        .set({
          // general settings
          pageTitle: input.pageTitle,
          metaTitle: input.metaTitle,
          logoImageUrl: input.logoImageUrl,
          faviconImageUrl: input.faviconImageUrl,

          // background settings
          backgroundImageUrl: input.backgroundImageUrl,
          backgroundImageAttachment: input.backgroundImageAttachment,
          backgroundImageRepeat: input.backgroundImageRepeat,
          backgroundImageSize: input.backgroundImageSize,

          // appearance settings
          primaryColor: input.primaryColor,
          secondaryColor: input.secondaryColor,
          opacity: input.opacity,
          containerOpacity: input.containerOpacity,
          iconColor: input.iconColor,
          itemRadius: input.itemRadius,

          // custom css
          customCss: input.customCss,

          // Behavior settings
          disableStatus: input.disableStatus,
        })
        .where(eq(boards.id, input.id));
    }),
  getBoardContent: protectedProcedure
    .meta({
      openapi: {
        method: "GET",
        path: "/api/boards/{id}/content",
        tags: ["boards"],
        protect: true,
        summary: "Read dashboard content",
        description:
          "Read a board's complete sections and items, including widget options and placements, in the shape accepted by PUT /api/boards/{id}/content. The board name and layouts are included to resolve layout IDs and are ignored when saving. Pass contentRevision as expectedRevision when saving to reject stale edits. Requires view access to the board.",
      },
    })
    .input(z.object({ id: z.string() }))
    .output(boardContentSchema)
    .query(async ({ ctx, input }) => {
      const boardWhere = eq(boards.id, input.id);
      await throwIfActionForbiddenAsync(ctx, boardWhere, "view");

      const board = await getFullBoardWithWhereAsync(
        ctx.db,
        boardWhere,
        ctx.session.user.id,
        !ctx.session.apiKey?.readOnly,
      );
      return {
        id: board.id,
        name: board.name,
        contentRevision: board.contentRevision,
        layouts: board.layouts.map(({ resizeSource: _, ...layout }) => layout),
        sections: board.sections.map((section) => {
          if (section.kind !== "container") return section;
          const { collapsed: _, ...containerSection } = section;
          return containerSection;
        }),
        items: board.items,
      };
    }),
  saveEditorBoard: protectedProcedure
    .input(boardSaveSchema.required({ expectedRevision: true, saveId: true }))
    .output(boardSaveResultSchema)
    .mutation(async ({ ctx, input }) => {
      const saved = await saveBoardAsync(ctx, input);
      if (!saved) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Missing board save result" });
      return saved;
    }),
  recoverBoardSave: protectedProcedure.input(boardSaveSchema).mutation(async ({ input, ctx }) => {
    await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.id), "modify");
    if (!input.saveId || !input.expectedRevision) return null;
    const current = await ctx.db.query.boards.findFirst(getBoardSnapshotQuery(input.id));
    if (current?.saveReceipt?.requestHash !== getBoardSaveHash(ctx.session.user.id, input)) return null;
    const saved = parseBoardSaveReceipt(current.saveReceipt);
    if (getBoardContentRevision(current) !== saved.contentRevision) return { ...saved, changed: true };
    return saved;
  }),
  saveBoard: protectedProcedure
    .meta({
      openapi: {
        method: "PUT",
        path: "/api/boards/{id}/content",
        tags: ["boards"],
        protect: true,
        summary: "Save dashboard content",
        successDescription:
          "With expectedRevision, the JSON response must include the new contentRevision. Set includeCreatedItems to also receive createdItems when widgets are inserted. Without expectedRevision, the response body is empty (zero bytes), which some clients represent as {}.",
        errorResponses: [400, 401, 403, 404, 409, 500],
        description:
          "Save the editor's complete sections and items arrays, including widget options and placements. Omitted items and sections are removed. Pass the original contentRevision as expectedRevision to reject stale edits and receive the new contentRevision. This is required if the stored or submitted board contains any deck cards, even in disabled decks. Preserve options.smart on existing decks or explicitly set enabled to false to turn them off. Placements must fit their parent section's columns in each layout. A container with options.smart.enabled and at least one card in options.smart.states is a deck (with no cards it behaves as a plain container): each item belongs to the card in options.smart.states[].itemIds, items on different cards may share cells, card item IDs that are not placed in that container are dropped, and placed items missing from every card join the first card with room, trying cards without the legacy enabled: false flag before those with it; a save that leaves more than 128 items on one card is rejected. Requires modify access; Custom Widget placement changes require admin access.",
      },
      mcp: {
        enabled: true,
        description:
          "Save complete dashboard sections and items, including widget options and placements. Omitted entries are removed. Read board_getBoardByName first and pass its contentRevision as expectedRevision to reject stale edits and receive the new contentRevision. This is required if the stored or submitted board contains any deck cards, even in disabled decks. Preserve options.smart on existing decks or explicitly set enabled to false to turn them off. Placements must fit their parent section's columns in each layout. A container with options.smart.enabled and at least one card in options.smart.states is a deck (with no cards it behaves as a plain container): each item belongs to exactly one card listed in options.smart.states[].itemIds (at most 32 cards, 128 items per card), items on different cards may share cells, nested containers belong to the first card, card item IDs not placed in that container are dropped, and placed items missing from every card join the first card with room, trying cards without the legacy enabled: false flag before those with it; a save that leaves more than 128 items on one card is rejected. Up to five empty main canvas roots (xOffset 0) represent tabs, ordered by yOffset, with optional name. Preserve all tabs and their items. Requires modify access; Custom Widget placement changes require admin access.",
      },
    })
    .input(boardSaveSchema)
    .output(boardSaveResultSchema.optional())
    .mutation(({ input, ctx }) => saveBoardAsync(ctx, input)),
};

async function saveBoardAsync(ctx: { db: Database; session: Session }, input: z.infer<typeof boardSaveSchema>) {
  await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.id), "modify");

  const { board: dbBoard, snapshot } = await getBoardForWriteAsync(ctx.db, input.id, "content");
  const hasDecks = dbBoard.sections.some(hasDeckCards) || input.sections.some(hasDeckCards);
  if (!input.expectedRevision && hasDecks) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Reload the board and pass its contentRevision as expectedRevision when saving deck cards.",
    });
  }
  const requestHash = input.saveId && input.expectedRevision && getBoardSaveHash(ctx.session.user.id, input);
  if (input.expectedRevision) {
    const current = getBoardContentRevision(snapshot);
    if (input.expectedRevision !== current) {
      if (requestHash && requestHash === snapshot.saveReceipt?.requestHash) {
        const previous = parseBoardSaveReceipt(snapshot.saveReceipt);
        if (previous.contentRevision === current) return previous;
      }
      throw boardSaveConflict();
    }
  }

  let saved: { contentRevision: string } | undefined;
  let createdItems: { id: string; instanceId: string }[] | undefined;
  await serializeBoardItemPlacementAsync(input.id, async () => {
    const submittedSectionIds = getSubmittedIds(input.sections, "Section");
    const submittedItemIds = getSubmittedIds(input.items, "Item");
    const storedSections = new Map(dbBoard.sections.map((section) => [section.id, section]));
    const storedItems = new Map(dbBoard.items.map((item) => [item.id, item]));
    for (const section of input.sections) {
      const stored = storedSections.get(section.id);
      if (stored && stored.kind !== section.kind) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `Section "${section.id}" cannot change kind` });
      }
    }

    const effective = hasDecks
      ? {
          items: getEffectiveItemPlacements(input.items, storedItems),
          sections: getEffectiveSectionPlacements(input.sections, storedSections),
        }
      : input;
    throwIfBoardLayoutBoundsInvalid(
      getBoardLayoutBoundsIssue({
        layouts: dbBoard.layouts,
        items: includeUnappliedPlacements(effective.items, input.items),
        sections: includeUnappliedPlacements(effective.sections, input.sections),
      }),
    );
    throwIfBoardTabsInvalid(input.sections);
    await validateWidgetConfigurationsAsync(ctx, input.items, dbBoard.items);
    throwIfCustomWidgetPlacementChangeForbidden({
      isAdmin: ctx.session.user.permissions.includes("admin"),
      submittedItems: input.items,
      storedItems: dbBoard.items,
    });

    for (const item of input.items) {
      if (item.kind === "app") item.options = normalizeAppWidgetOptions(item.options);
      if (item.kind !== "timetable") continue;
      const previousItem = storedItems.get(item.id);
      let previousOptions: Record<string, unknown> | undefined;
      if (previousItem?.kind === "timetable") previousOptions = previousItem.options;
      await validateTimetableOptionsChangeAsync(item.options, previousOptions);
    }

    for (const section of input.sections) {
      const smart = section.kind === "container" ? section.options.smart : undefined;
      if (!smart?.enabled || smart.states.length === 0) {
        if (smart) smart.states = pruneDeckCards(smart.states, getDeckMemberIds(effective.items, section.id));
        const stored = storedSections.get(section.id);
        if (stored?.kind !== "container") continue;
        const deck = stored.options.smart;
        if (!deck?.enabled || deck.states.length === 0) continue;
        if (!smart) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `Missing deck settings for container "${section.id}". Reload the board before saving.`,
          });
        }
        throwIfNewDeckCardOverlap(section.id, [], effective, dbBoard);
        continue;
      }
      const memberIds = getDeckMemberIds(effective.items, section.id);
      const states = canonicalizeDeckCards(smart.states, memberIds);
      const canonical = containerDeckOptionsSchema.safeParse({ ...smart, states });
      if (!canonical.success) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: getDeckSaveError(section.id, states, canonical.error),
        });
      }
      smart.states = canonical.data.states;
      throwIfNewDeckCardOverlap(section.id, smart.states, effective, dbBoard);
    }

    const addedItems = input.items.filter(({ id }) => !storedItems.has(id));
    const itemRows = addedItems.map((item) => ({
      id: item.id,
      instanceId: createId(),
      kind: item.kind,
      options: superjson.stringify(item.options),
      advancedOptions: superjson.stringify(item.advancedOptions),
      boardId: dbBoard.id,
    }));
    if (input.includeCreatedItems && itemRows.length > 0) {
      createdItems = itemRows.map(({ id, instanceId }) => ({ id, instanceId }));
    }
    const getReceipt = (result: { contentRevision: string }) => {
      if (!requestHash) return;
      return { boardId: input.id, requestHash, result: JSON.stringify({ ...result, createdItems }) };
    };
    const addedSections = input.sections.filter(({ id }) => !storedSections.has(id));
    const updatedItems = input.items.filter(({ id }) => storedItems.has(id));
    const getItemUpdate = (item: (typeof updatedItems)[number]) => ({
      kind: item.kind,
      instanceId: storedItems.get(item.id)?.kind === item.kind ? undefined : createId(),
      options: superjson.stringify(item.options),
      advancedOptions: superjson.stringify(item.advancedOptions),
    });
    const updatedSections = input.sections.filter(({ id }) => storedSections.has(id));
    const removedItems = dbBoard.items.filter(({ id }) => !submittedItemIds.has(id));
    const removedSections = dbBoard.sections.filter(({ id }) => !submittedSectionIds.has(id));

    await handleTransactionsAsync(ctx.db, {
      async handleAsync(db, schema) {
        await writeBoardSnapshotAsync(db, snapshot, async (transaction) => {
          if (addedSections.length > 0) {
            await transaction.insert(schema.sections).values(
              addedSections.map((section) => ({
                id: section.id,
                kind: section.kind,
                yOffset: section.kind === "empty" ? section.yOffset : null,
                xOffset: section.kind === "empty" ? section.xOffset : null,
                options: section.kind === "empty" ? emptySuperJSON : superjson.stringify(section.options),
                name: getStoredSectionName(section) ?? null,
                boardId: dbBoard.id,
              })),
            );

            const sectionLayoutsToInsert = addedSections
              .filter((section) => section.kind === "container")
              .flatMap((section) =>
                section.layouts.map(
                  (sectionLayout): InferInsertModel<typeof schema.sectionLayouts> => ({
                    layoutId: sectionLayout.layoutId,
                    sectionId: section.id,
                    parentSectionId: sectionLayout.parentSectionId,
                    height: sectionLayout.height,
                    width: sectionLayout.width,
                    xOffset: sectionLayout.xOffset,
                    yOffset: sectionLayout.yOffset,
                  }),
                ),
              );

            if (sectionLayoutsToInsert.length > 0) {
              await transaction.insert(schema.sectionLayouts).values(sectionLayoutsToInsert);
            }
          }

          if (addedItems.length > 0) {
            await transaction.insert(schema.items).values(itemRows);
            await transaction.insert(schema.itemLayouts).values(
              addedItems.flatMap((item) =>
                item.layouts.map(
                  (layoutSection): InferInsertModel<typeof schema.itemLayouts> => ({
                    layoutId: layoutSection.layoutId,
                    sectionId: layoutSection.sectionId,
                    itemId: item.id,
                    height: layoutSection.height,
                    width: layoutSection.width,
                    xOffset: layoutSection.xOffset,
                    yOffset: layoutSection.yOffset,
                  }),
                ),
              ),
            );
          }

          const inputIntegrationRelations = input.items.flatMap(({ integrationIds, id: itemId }) =>
            integrationIds.map((integrationId) => ({
              integrationId,
              itemId,
            })),
          );
          const dbIntegrationRelations = dbBoard.items.flatMap(({ integrationIds, id: itemId }) =>
            integrationIds.map((integrationId) => ({
              integrationId,
              itemId,
            })),
          );
          const addedIntegrationRelations = inputIntegrationRelations.filter(
            (inputRelation) =>
              !dbIntegrationRelations.some(
                (dbRelation) =>
                  dbRelation.itemId === inputRelation.itemId &&
                  dbRelation.integrationId === inputRelation.integrationId,
              ),
          );

          if (addedIntegrationRelations.length > 0) {
            await transaction.insert(schema.integrationItems).values(
              addedIntegrationRelations.map((relation) => ({
                itemId: relation.itemId,
                integrationId: relation.integrationId,
              })),
            );
          }

          for (const item of updatedItems) {
            const result = await transaction
              .update(schema.items)
              .set(getItemUpdate(item))
              .where(and(eq(schema.items.boardId, dbBoard.id), eq(schema.items.id, item.id)));
            throwIfBoardItemMissing(result.rowCount);

            for (const itemSectionLayout of item.layouts) {
              await transaction
                .update(schema.itemLayouts)
                .set({
                  height: itemSectionLayout.height,
                  width: itemSectionLayout.width,
                  xOffset: itemSectionLayout.xOffset,
                  yOffset: itemSectionLayout.yOffset,
                  sectionId: itemSectionLayout.sectionId,
                })
                .where(
                  and(
                    eq(schema.itemLayouts.itemId, item.id),
                    eq(schema.itemLayouts.layoutId, itemSectionLayout.layoutId),
                  ),
                );
            }
          }

          for (const section of updatedSections) {
            await transaction
              .update(schema.sections)
              .set({
                yOffset: section.kind === "empty" ? section.yOffset : null,
                xOffset: section.kind === "empty" ? section.xOffset : null,
                options: section.kind === "empty" ? emptySuperJSON : superjson.stringify(section.options),
                name: getStoredSectionName(section),
              })
              .where(eq(schema.sections.id, section.id));

            if (section.kind !== "container") continue;

            for (const sectionLayout of section.layouts) {
              await transaction
                .update(schema.sectionLayouts)
                .set({
                  height: sectionLayout.height,
                  width: sectionLayout.width,
                  xOffset: sectionLayout.xOffset,
                  yOffset: sectionLayout.yOffset,
                  parentSectionId: sectionLayout.parentSectionId,
                })
                .where(
                  and(
                    eq(schema.sectionLayouts.sectionId, section.id),
                    eq(schema.sectionLayouts.layoutId, sectionLayout.layoutId),
                  ),
                );
            }
          }

          const removedIntegrationRelations = dbIntegrationRelations.filter(
            (dbRelation) =>
              !inputIntegrationRelations.some(
                (inputRelation) =>
                  dbRelation.itemId === inputRelation.itemId &&
                  dbRelation.integrationId === inputRelation.integrationId,
              ),
          );

          for (const relation of removedIntegrationRelations) {
            await transaction
              .delete(schema.integrationItems)
              .where(
                and(
                  eq(integrationItems.itemId, relation.itemId),
                  eq(integrationItems.integrationId, relation.integrationId),
                ),
              );
          }

          const itemIds = removedItems.map((item) => item.id);
          if (itemIds.length > 0) {
            await transaction.delete(schema.items).where(inArray(schema.items.id, itemIds));
          }

          const sectionIds = removedSections.map((section) => section.id);

          if (sectionIds.length > 0) {
            await transaction.delete(schema.sections).where(inArray(schema.sections.id, sectionIds));
          }
          if (input.expectedRevision) {
            const current = await transaction.query.boards.findFirst(getBoardSnapshotQuery(input.id));
            saved = { contentRevision: getBoardContentRevision(current, requestHash) };
            const receipt = getReceipt(saved);
            if (receipt) {
              await transaction
                .insert(schema.boardSaveReceipts)
                .values(receipt)
                .onConflictDoUpdate({ target: schema.boardSaveReceipts.boardId, set: receipt });
            }
          }
        });
      },
      handleSync(db) {
        writeBoardSnapshot(db, snapshot, (transaction) => {
          if (addedSections.length > 0) {
            transaction
              .insert(sections)
              .values(
                addedSections.map((section) => ({
                  id: section.id,
                  kind: section.kind,
                  yOffset: section.kind === "empty" ? section.yOffset : null,
                  xOffset: section.kind === "empty" ? section.xOffset : null,
                  options: section.kind === "empty" ? emptySuperJSON : superjson.stringify(section.options),
                  name: getStoredSectionName(section) ?? null,
                  boardId: dbBoard.id,
                })),
              )
              .run();

            const sectionLayoutsToInsert = addedSections
              .filter((section) => section.kind === "container")
              .flatMap((section) =>
                section.layouts.map(
                  (sectionLayout): InferInsertModel<typeof sectionLayouts> => ({
                    layoutId: sectionLayout.layoutId,
                    sectionId: section.id,
                    parentSectionId: sectionLayout.parentSectionId,
                    height: sectionLayout.height,
                    width: sectionLayout.width,
                    xOffset: sectionLayout.xOffset,
                    yOffset: sectionLayout.yOffset,
                  }),
                ),
              );

            if (sectionLayoutsToInsert.length > 0) {
              transaction.insert(sectionLayouts).values(sectionLayoutsToInsert).run();
            }
          }

          if (addedItems.length > 0) {
            transaction.insert(items).values(itemRows).run();
            transaction
              .insert(itemLayouts)
              .values(
                addedItems.flatMap((item) =>
                  item.layouts.map(
                    (layoutSection): InferInsertModel<typeof itemLayouts> => ({
                      layoutId: layoutSection.layoutId,
                      sectionId: layoutSection.sectionId,
                      itemId: item.id,
                      height: layoutSection.height,
                      width: layoutSection.width,
                      xOffset: layoutSection.xOffset,
                      yOffset: layoutSection.yOffset,
                    }),
                  ),
                ),
              )
              .run();
          }

          const inputIntegrationRelations = input.items.flatMap(({ integrationIds, id: itemId }) =>
            integrationIds.map((integrationId) => ({
              integrationId,
              itemId,
            })),
          );
          const dbIntegrationRelations = dbBoard.items.flatMap(({ integrationIds, id: itemId }) =>
            integrationIds.map((integrationId) => ({
              integrationId,
              itemId,
            })),
          );
          const addedIntegrationRelations = inputIntegrationRelations.filter(
            (inputRelation) =>
              !dbIntegrationRelations.some(
                (dbRelation) =>
                  dbRelation.itemId === inputRelation.itemId &&
                  dbRelation.integrationId === inputRelation.integrationId,
              ),
          );

          if (addedIntegrationRelations.length > 0) {
            transaction
              .insert(integrationItems)
              .values(
                addedIntegrationRelations.map((relation) => ({
                  itemId: relation.itemId,
                  integrationId: relation.integrationId,
                })),
              )
              .run();
          }

          for (const item of updatedItems) {
            const result = transaction
              .update(items)
              .set(getItemUpdate(item))
              .where(and(eq(items.boardId, dbBoard.id), eq(items.id, item.id)))
              .run();
            throwIfBoardItemMissing(result.changes);

            for (const itemSectionLayout of item.layouts) {
              transaction
                .update(itemLayouts)
                .set({
                  height: itemSectionLayout.height,
                  width: itemSectionLayout.width,
                  xOffset: itemSectionLayout.xOffset,
                  yOffset: itemSectionLayout.yOffset,
                  sectionId: itemSectionLayout.sectionId,
                })
                .where(and(eq(itemLayouts.itemId, item.id), eq(itemLayouts.layoutId, itemSectionLayout.layoutId)))
                .run();
            }
          }

          for (const section of updatedSections) {
            transaction
              .update(sections)
              .set({
                yOffset: section.kind === "empty" ? section.yOffset : null,
                xOffset: section.kind === "empty" ? section.xOffset : null,
                options: section.kind === "empty" ? emptySuperJSON : superjson.stringify(section.options),
                name: getStoredSectionName(section),
              })
              .where(eq(sections.id, section.id))
              .run();

            if (section.kind !== "container") continue;

            for (const sectionLayout of section.layouts) {
              transaction
                .update(sectionLayouts)
                .set({
                  height: sectionLayout.height,
                  width: sectionLayout.width,
                  xOffset: sectionLayout.xOffset,
                  yOffset: sectionLayout.yOffset,
                  parentSectionId: sectionLayout.parentSectionId,
                })
                .where(
                  and(eq(sectionLayouts.sectionId, section.id), eq(sectionLayouts.layoutId, sectionLayout.layoutId)),
                )
                .run();
            }
          }

          const removedIntegrationRelations = dbIntegrationRelations.filter(
            (dbRelation) =>
              !inputIntegrationRelations.some(
                (inputRelation) =>
                  dbRelation.itemId === inputRelation.itemId &&
                  dbRelation.integrationId === inputRelation.integrationId,
              ),
          );

          for (const relation of removedIntegrationRelations) {
            transaction
              .delete(integrationItems)
              .where(
                and(
                  eq(integrationItems.itemId, relation.itemId),
                  eq(integrationItems.integrationId, relation.integrationId),
                ),
              )
              .run();
          }

          const itemIds = removedItems.map((item) => item.id);
          if (itemIds.length > 0) {
            transaction.delete(items).where(inArray(items.id, itemIds)).run();
          }

          const sectionIds = removedSections.map((section) => section.id);

          if (sectionIds.length > 0) {
            transaction.delete(sections).where(inArray(sections.id, sectionIds)).run();
          }
          if (input.expectedRevision) {
            const current = transaction.query.boards.findFirst(getBoardSnapshotQuery(input.id)).sync();
            saved = { contentRevision: getBoardContentRevision(current, requestHash) };
            const receipt = getReceipt(saved);
            if (receipt) {
              transaction
                .insert(boardSaveReceipts)
                .values(receipt)
                .onConflictDoUpdate({ target: boardSaveReceipts.boardId, set: receipt })
                .run();
            }
          }
        });
      },
    });
  });
  if (saved && createdItems) return { ...saved, createdItems };
  return saved;
}

export const boardRouter = createTRPCRouter({
  ...boardManagementProcedures,
  getBoardPermissions: protectedProcedure
    .meta({
      openapi: {
        method: "GET",
        path: "/api/boards/{id}/permissions",
        tags: ["boards"],
        protect: true,
        summary: "Read board permissions",
        description:
          "Return the users and groups with explicit permissions on a board, and the groups that inherit access through global board permissions. Requires full access to the board.",
      },
    })
    .input(byIdSchema)
    .output(boardPermissionsSchema)
    .query(async ({ input, ctx }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.id), "full");

      const dbGroupPermissions = await ctx.db.query.groupPermissions.findMany({
        where: inArray(
          groupPermissions.permission,
          getPermissionsWithParents(["board-view-all", "board-modify-all", "board-full-all"]),
        ),
        columns: {
          groupId: false,
        },
        with: {
          group: {
            columns: {
              id: true,
              name: true,
            },
          },
        },
      });

      const userPermissions = await ctx.db.query.boardUserPermissions.findMany({
        where: eq(boardUserPermissions.boardId, input.id),
        with: {
          user: {
            columns: {
              id: true,
              name: true,
              image: true,
              email: true,
            },
          },
        },
      });

      const dbGroupBoardPermission = await ctx.db.query.boardGroupPermissions.findMany({
        where: eq(boardGroupPermissions.boardId, input.id),
        with: {
          group: {
            columns: {
              id: true,
              name: true,
            },
          },
        },
      });

      return {
        inherited: dbGroupPermissions.toSorted((permissionA, permissionB) => {
          return permissionA.group.name.localeCompare(permissionB.group.name);
        }),
        users: userPermissions
          .map(({ user, permission }) => ({
            user,
            permission,
          }))
          .toSorted((permissionA, permissionB) => {
            return (permissionA.user.name ?? "").localeCompare(permissionB.user.name ?? "");
          }),
        groups: dbGroupBoardPermission
          .map(({ group, permission }) => ({
            group: {
              id: group.id,
              name: group.name,
            },
            permission,
          }))
          .toSorted((permissionA, permissionB) => {
            return permissionA.group.name.localeCompare(permissionB.group.name);
          }),
      };
    }),
  saveUserBoardPermissions: protectedProcedure
    .meta({
      openapi: {
        method: "PUT",
        path: "/api/boards/{entityId}/permissions/users",
        tags: ["boards"],
        protect: true,
        summary: "Replace user board permissions",
        description:
          "Replace all explicit user permissions on a board. Omitted users lose their explicit permission; each user can be listed once. Requires full access to the board.",
      },
    })
    .input(boardSavePermissionsSchema)
    .output(z.void())
    .mutation(async ({ input, ctx }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.entityId), "full");
      await throwIfPermissionPrincipalsInvalidAsync(
        ctx.db,
        "user",
        input.permissions.map(({ principalId }) => principalId),
      );

      await handleTransactionsAsync(ctx.db, {
        async handleAsync(db, schema) {
          await db.transaction(async (transaction) => {
            await transaction
              .delete(schema.boardUserPermissions)
              .where(eq(boardUserPermissions.boardId, input.entityId));
            if (input.permissions.length === 0) {
              return;
            }
            await transaction.insert(schema.boardUserPermissions).values(
              input.permissions.map((permission) => ({
                userId: permission.principalId,
                permission: permission.permission,
                boardId: input.entityId,
              })),
            );
          });
        },
        handleSync(db) {
          db.transaction((transaction) => {
            transaction.delete(boardUserPermissions).where(eq(boardUserPermissions.boardId, input.entityId)).run();
            if (input.permissions.length === 0) {
              return;
            }
            transaction
              .insert(boardUserPermissions)
              .values(
                input.permissions.map((permission) => ({
                  userId: permission.principalId,
                  permission: permission.permission,
                  boardId: input.entityId,
                })),
              )
              .run();
          });
        },
      });
    }),
  saveGroupBoardPermissions: protectedProcedure
    .meta({
      openapi: {
        method: "PUT",
        path: "/api/boards/{entityId}/permissions/groups",
        tags: ["boards"],
        protect: true,
        summary: "Replace group board permissions",
        description:
          "Replace all explicit group permissions on a board. Omitted groups lose their explicit permission; each group can be listed once. Requires full access to the board.",
      },
    })
    .input(boardSavePermissionsSchema)
    .output(z.void())
    .mutation(async ({ input, ctx }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.entityId), "full");
      await throwIfPermissionPrincipalsInvalidAsync(
        ctx.db,
        "group",
        input.permissions.map(({ principalId }) => principalId),
      );

      await handleTransactionsAsync(ctx.db, {
        async handleAsync(db, schema) {
          await db.transaction(async (transaction) => {
            await transaction
              .delete(schema.boardGroupPermissions)
              .where(eq(boardGroupPermissions.boardId, input.entityId));
            if (input.permissions.length === 0) {
              return;
            }
            await transaction.insert(schema.boardGroupPermissions).values(
              input.permissions.map((permission) => ({
                groupId: permission.principalId,
                permission: permission.permission,
                boardId: input.entityId,
              })),
            );
          });
        },
        handleSync(db) {
          db.transaction((transaction) => {
            transaction.delete(boardGroupPermissions).where(eq(boardGroupPermissions.boardId, input.entityId)).run();
            if (input.permissions.length === 0) {
              return;
            }
            transaction
              .insert(boardGroupPermissions)
              .values(
                input.permissions.map((permission) => ({
                  groupId: permission.principalId,
                  permission: permission.permission,
                  boardId: input.entityId,
                })),
              )
              .run();
          });
        },
      });
    }),
  addItem: protectedProcedure
    .meta({
      openapi: {
        method: "POST",
        path: "/api/boards/items",
        tags: ["boards"],
        protect: true,
        summary: "Add an item to a board",
        description:
          "Add a widget or app to the first available position in the main canvas of each layout and return its item ID. Requires modify access to the board and use access to linked integrations. Widget configurations must be valid; placing Custom Widgets requires admin permission.",
      },
      mcp: {
        enabled: true,
        effect: "additive",
        description:
          "Add a widget/app item to a board after configure_widget has reviewed it. Automatically places it in the main canvas at the first free grid position without overlapping items or containers. Use the configure_widget result's boardId, kind, options, and integrationIds exactly. Optional size {width,height} sets grid dimensions; width is capped by each layout's available columns. Integration IDs must be accessible to the current user. To create a formatted dashboard note, configure kind 'notebook' with options { content: Tiptap-compatible HTML, showToolbar: boolean, allowReadOnlyCheck: boolean }. Returns { itemId }",
      },
    })
    .input(addItemToBoardSchema)
    .output(z.object({ itemId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.boardId), "modify");

      if (input.kind === "app") input.options = normalizeAppWidgetOptions(input.options);

      await validateWidgetConfigurationsAsync(ctx, [
        { id: "", kind: input.kind, integrationIds: input.integrationIds },
      ]);
      throwIfCustomWidgetPlacementChangeForbidden({
        isAdmin: ctx.session.user.permissions.includes("admin"),
        submittedItems: [{ id: "", kind: input.kind, options: input.options }],
        storedItems: [],
      });

      if (input.kind === "timetable") {
        await validateTimetableOptionsChangeAsync(input.options);
      }

      const itemId = createId();
      await writeItemPlacementAsync(ctx.db, input.boardId, (board) => {
        const emptySection = board.sections
          .filter((section) => section.kind === "empty" && getRootSectionLane(section.xOffset) === "main")
          .toSorted(
            (sectionA, sectionB) =>
              (sectionA.yOffset ?? 0) - (sectionB.yOffset ?? 0) || sectionA.id.localeCompare(sectionB.id),
          )[0];

        if (!emptySection) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Board has no main section to place items in" });
        }

        const defaultSize = input.size ?? widgetDefaultSizes[input.kind as WidgetKind] ?? { width: 1, height: 1 };
        const layoutRows: (typeof itemLayouts.$inferInsert)[] = board.layouts.map((layout) => {
          const columnCount = getBoardLaneColumnCount(layout, getRootSectionLane(emptySection.xOffset));
          const size = { ...defaultSize, width: Math.min(columnCount, defaultSize.width) };
          const itemPlacements = board.items
            .flatMap((item) => item.layouts)
            .filter((itemLayout) => itemLayout.sectionId === emptySection.id && itemLayout.layoutId === layout.id);
          const containerPlacements = board.sections
            .filter((section) => section.kind === "container")
            .flatMap((section) => section.layouts)
            .filter(
              (sectionLayout) =>
                sectionLayout.parentSectionId === emptySection.id && sectionLayout.layoutId === layout.id,
            );
          const position = findFirstAvailableBoardItemPosition(
            [...itemPlacements, ...containerPlacements],
            columnCount,
            size,
          );

          if (!position) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Board section is full, no free grid position available",
            });
          }

          return {
            itemId,
            sectionId: emptySection.id,
            layoutId: layout.id,
            ...position,
            width: size.width,
            height: size.height,
          };
        });

        for (const placement of layoutRows) {
          throwIfBoardLayoutBoundsInvalid(
            getBoardPlacementBoundsIssue(board, placement, placement.sectionId, `Item "${itemId}"`),
          );
        }

        const writes = [
          ctx.db
            .insert(items)
            .values({
              id: itemId,
              boardId: input.boardId,
              kind: input.kind,
              options: superjson.stringify(input.options),
              advancedOptions: emptySuperJSON,
            })
            .getSQL(),
        ];
        if (layoutRows.length > 0) writes.push(ctx.db.insert(itemLayouts).values(layoutRows).getSQL());
        if (input.integrationIds.length > 0) {
          writes.push(
            ctx.db
              .insert(integrationItems)
              .values(input.integrationIds.map((integrationId) => ({ itemId, integrationId })))
              .getSQL(),
          );
        }
        return writes;
      });
      return { itemId };
    }),
  getItems: publicProcedure
    .meta({
      mcp: {
        enabled: true,
        description:
          "Read a page of board items with IDs, widget options, integration IDs and existing placements, without board images or creator profiles. Requires view access. Get boardId from board_catalog or board_search. Optional itemId selects one item; otherwise follow nextCursor until null. Use this before board_updateItemOptions or board_deleteItem. Default limit 10, maximum 50.",
      },
    })
    .input(
      z.object({
        boardId: z.string().min(1).max(255),
        itemId: z.string().min(1).max(255).optional(),
        cursor: z.string().min(1).max(255).optional(),
        limit: z.number().int().min(1).max(50).default(10),
      }),
    )
    .query(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.boardId), "view");
      const itemFilters = [eq(items.boardId, input.boardId)];
      if (input.itemId) itemFilters.push(eq(items.id, input.itemId));
      if (input.cursor) itemFilters.push(gt(items.id, input.cursor));
      const page = await ctx.db.query.items.findMany({
        where: and(...itemFilters),
        orderBy: asc(items.id),
        limit: input.limit + 1,
        with: { layouts: true, integrations: { columns: { integrationId: true } } },
      });
      const pageItems = page.slice(0, input.limit);
      let nextCursor: string | null = null;
      if (page.length > input.limit) nextCursor = pageItems.at(-1)?.id ?? null;
      return {
        items: pageItems.map(({ integrations: linkedIntegrations, ...item }) => ({
          ...item,
          options: superjson.parse<Record<string, unknown>>(item.options),
          advancedOptions: superjson.parse<BoardItemAdvancedOptions>(item.advancedOptions),
          integrationIds: linkedIntegrations.map(({ integrationId }) => integrationId),
        })),
        nextCursor,
      };
    }),
  updateItemOptions: protectedProcedure
    .meta({
      mcp: {
        enabled: true,
        description:
          "Patch the top-level options of one existing widget without changing its ID, integration bindings, advanced options or placements. Requires modify access; configuring Custom Widgets requires admin. Get boardId and itemId from board_getItems. Supply only changed option keys; arrays and nested objects replace that option's entire value. Concurrent changes to any option can cause CONFLICT. Re-read board_getItems with boardId and itemId before retrying. Retry only if instanceId, kind and the values of all keys you intend to change still match your previous read. For smartHome-controls use presentation: 'controlPanel' for controls or 'entities' for the entity list. Returns { itemId }.",
      },
    })
    .input(
      z.object({
        boardId: z.string().min(1).max(255),
        itemId: z.string().min(1).max(255),
        options: z
          .record(z.string(), z.unknown())
          .refine((options) => Buffer.byteLength(JSON.stringify(options)) <= 65_536, "Options patch exceeds 64 KiB"),
      }),
    )
    .output(z.object({ itemId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.boardId), "modify");
      return await serializeBoardItemPlacementAsync(input.boardId, async () => {
        const itemWhere = and(eq(items.boardId, input.boardId), eq(items.id, input.itemId));
        const item = await ctx.db.query.items.findFirst({ where: itemWhere });
        if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Item not found on this board" });
        const previousOptions = superjson.parse<Record<string, unknown>>(item.options);
        let options = { ...previousOptions, ...input.options };
        if (item.kind === "app") options = normalizeAppWidgetOptions(options);
        throwIfCustomWidgetPlacementChangeForbidden({
          isAdmin: ctx.session.user.permissions.includes("admin"),
          submittedItems: [{ id: item.id, kind: item.kind, options }],
          storedItems: [{ id: item.id, kind: item.kind, options: previousOptions }],
        });
        if (item.kind === "timetable") await validateTimetableOptionsChangeAsync(options, previousOptions);
        await updateStoredItemOptionsAsync(ctx.db, item, options);
        return { itemId: item.id };
      });
    }),
  deleteItem: protectedProcedure
    .meta({
      openapi: {
        method: "DELETE",
        path: "/api/boards/{boardId}/items/{itemId}",
        tags: ["boards"],
        protect: true,
        summary: "Delete one board item",
        description:
          "Remove one item with its placements and integration links and return the deleted item ID. Requires modify access to the board.",
      },
      mcp: {
        enabled: true,
        description:
          "Permanently delete one widget/app item and its placements from a board. Requires modify access. Read board_getItems first to identify the intended boardId and itemId. Other items and their placements are preserved. Returns { itemId }.",
      },
    })
    .input(boardItemByIdSchema)
    .output(z.object({ itemId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.boardId), "modify");
      return await serializeBoardItemPlacementAsync(input.boardId, async () => {
        const itemWhere = and(eq(items.boardId, input.boardId), eq(items.id, input.itemId));
        const containerWhere = and(eq(sections.boardId, input.boardId), eq(sections.kind, "container"));
        const keepItem = (itemId: string) => itemId !== input.itemId;
        await handleTransactionsAsync(ctx.db, {
          async handleAsync(db, schema) {
            await db.transaction(async (transaction) => {
              await lockBoardAsync(transaction, input.boardId);
              const result = await transaction.delete(schema.items).where(itemWhere);
              if (!result.rowCount) throw new TRPCError({ code: "NOT_FOUND", message: "Item not found on this board" });
              const containers = await transaction
                .select({ id: schema.sections.id, options: schema.sections.options })
                .from(schema.sections)
                .where(containerWhere)
                .for("update");
              for (const { id, options } of getDeckUpdates(containers, keepItem)) {
                await transaction.update(schema.sections).set({ options }).where(eq(schema.sections.id, id));
              }
            });
          },
          handleSync(db) {
            db.transaction((transaction) => {
              const result = transaction.delete(items).where(itemWhere).run();
              if (!result.changes) throw new TRPCError({ code: "NOT_FOUND", message: "Item not found on this board" });
              const containers = transaction
                .select({ id: sections.id, options: sections.options })
                .from(sections)
                .where(containerWhere)
                .all();
              for (const { id, options } of getDeckUpdates(containers, keepItem)) {
                transaction.update(sections).set({ options }).where(eq(sections.id, id)).run();
              }
            });
          },
        });
        return { itemId: input.itemId };
      });
    }),
  updateItemLayout: protectedProcedure
    .meta({
      openapi: {
        method: "PATCH",
        path: "/api/boards/{boardId}/items/{itemId}/layouts/{layoutId}",
        tags: ["boards"],
        protect: true,
        summary: "Move or resize one board item",
        description:
          "Update one item's position and size in one existing layout without replacing the board. Requires modify access. The item stays in its current section and deck card. Out-of-bounds placements are rejected. In a plain section, overlap with any other item or container is rejected. In a deck, only items on the same card block the move, and nested containers block it only for items on the first card, because nested containers belong to the first card.",
      },
      mcp: {
        enabled: true,
        description:
          "Move or resize one existing board item in one layout. Requires modify access to boardId. Obtain itemId and layoutId from the board, then provide xOffset, yOffset, width, and height in grid cells. The item stays in its current section. In a deck container (options.smart.enabled with at least one card) it also stays on its card (options.smart.states[].itemIds): overlap with items on the same card is rejected, overlap with nested containers is rejected only on the first card (nested containers belong to the first card), and items on other cards may share its cells. In a plain section the mutation rejects overlap with any other item or container. It never replaces or deletes other board content.",
      },
    })
    .input(updateBoardItemLayoutSchema)
    .output(updateBoardItemLayoutSchema)
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.boardId), "modify");

      await writeItemPlacementAsync(ctx.db, input.boardId, (board) => {
        const layout = board.layouts.find((candidate) => candidate.id === input.layoutId);
        const item = board.items.find((candidate) => candidate.id === input.itemId);
        const itemLayout = item?.layouts.find((candidate) => candidate.layoutId === input.layoutId);
        if (!layout || !item || !itemLayout) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Item layout not found on this board" });
        }

        const section = board.sections.find((candidate) => candidate.id === itemLayout.sectionId);
        if (!section) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Item section not found on this board" });
        }

        throwIfBoardLayoutBoundsInvalid(getBoardPlacementBoundsIssue(board, input, section.id, `Item "${item.id}"`));
        if (input.yOffset + input.height > 32767) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Item layout exceeds its section bounds" });
        }

        const card = getDeckCardOfItem(section, board.items, item.id);
        const otherItemPlacements = board.items
          .filter((candidate) => candidate.id !== item.id && (!card || card.itemIds.includes(candidate.id)))
          .flatMap((candidate) => candidate.layouts)
          .filter((candidate) => candidate.layoutId === layout.id && candidate.sectionId === section.id);
        const childSectionPlacements = board.sections
          .flatMap((candidate) => candidate.layouts)
          .filter((candidate) => candidate.layoutId === layout.id && candidate.parentSectionId === section.id)
          .filter(() => !card || card.holdsContainers);
        if (
          [...otherItemPlacements, ...childSectionPlacements].some((placement) =>
            doBoardItemPlacementsOverlap(input, placement),
          )
        ) {
          throw new TRPCError({ code: "CONFLICT", message: "Item layout overlaps another item or section" });
        }

        const update = ctx.db
          .update(itemLayouts)
          .set({
            xOffset: input.xOffset,
            yOffset: input.yOffset,
            width: input.width,
            height: input.height,
          })
          .where(
            and(
              eq(itemLayouts.itemId, item.id),
              eq(itemLayouts.layoutId, layout.id),
              eq(itemLayouts.sectionId, section.id),
            ),
          );

        return [update.getSQL()];
      });
      return input;
    }),
  getItem: protectedProcedure
    .meta({
      openapi: {
        method: "GET",
        path: "/api/boards/{boardId}/items/{itemId}",
        tags: ["boards"],
        protect: true,
        summary: "Read one board item",
        description:
          "Read one item's kind, widget options, advanced options, integration IDs, and placements in the shape used by the board content. Requires view access to the board.",
      },
    })
    .input(boardItemByIdSchema)
    .output(boardItemSchema)
    .query(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.boardId), "view");

      return await getBoardItemAsync(ctx.db, input.boardId, input.itemId);
    }),
  updateItem: protectedProcedure
    .meta({
      openapi: {
        method: "PATCH",
        path: "/api/boards/{boardId}/items/{itemId}",
        tags: ["boards"],
        protect: true,
        summary: "Update one board item",
        description:
          "Replace the supplied widget options, advanced options, or integration IDs of one item without replacing the board. Omitted fields remain unchanged; the kind and placements cannot be changed here. Requires modify access to the board and use access to newly linked integrations; changing Custom Widget options requires admin permission.",
      },
    })
    .input(updateBoardItemSchema)
    .output(boardItemSchema)
    .mutation(async ({ ctx, input }) => {
      await throwIfActionForbiddenAsync(ctx, eq(boards.id, input.boardId), "modify");

      return await serializeBoardItemPlacementAsync(input.boardId, async () => {
        const storedItem = await getBoardItemAsync(ctx.db, input.boardId, input.itemId);
        if (storedItem.kind === "app" && input.options !== undefined) {
          input.options = normalizeAppWidgetOptions(input.options);
        }
        const submittedItem: z.infer<typeof boardItemSchema> = {
          ...storedItem,
          options: input.options ?? storedItem.options,
          advancedOptions: input.advancedOptions ?? storedItem.advancedOptions,
          integrationIds: input.integrationIds ?? storedItem.integrationIds,
        };

        await validateWidgetConfigurationsAsync(ctx, [submittedItem], [storedItem]);
        throwIfCustomWidgetPlacementChangeForbidden({
          isAdmin: ctx.session.user.permissions.includes("admin"),
          submittedItems: [submittedItem],
          storedItems: [storedItem],
        });
        if (submittedItem.kind === "timetable" && input.options !== undefined) {
          await validateTimetableOptionsChangeAsync(submittedItem.options, storedItem.options);
        }

        const addedIntegrationIds = submittedItem.integrationIds.filter(
          (integrationId) => !storedItem.integrationIds.includes(integrationId),
        );
        const removedIntegrationIds = storedItem.integrationIds.filter(
          (integrationId) => !submittedItem.integrationIds.includes(integrationId),
        );
        const itemUpdate = {
          options: input.options === undefined ? undefined : superjson.stringify(submittedItem.options),
          advancedOptions:
            input.advancedOptions === undefined ? undefined : superjson.stringify(submittedItem.advancedOptions),
        };
        const shouldUpdateItem = input.options !== undefined || input.advancedOptions !== undefined;

        await handleTransactionsAsync(ctx.db, {
          async handleAsync(db, schema) {
            await db.transaction(async (transaction) => {
              await lockBoardAsync(transaction, input.boardId);
              if (shouldUpdateItem) {
                await transaction
                  .update(schema.items)
                  .set(itemUpdate)
                  .where(and(eq(schema.items.id, submittedItem.id), eq(schema.items.boardId, input.boardId)));
              }
              if (removedIntegrationIds.length > 0) {
                await transaction
                  .delete(schema.integrationItems)
                  .where(
                    and(
                      eq(schema.integrationItems.itemId, submittedItem.id),
                      inArray(schema.integrationItems.integrationId, removedIntegrationIds),
                    ),
                  );
              }
              if (addedIntegrationIds.length > 0) {
                await transaction
                  .insert(schema.integrationItems)
                  .values(addedIntegrationIds.map((integrationId) => ({ itemId: submittedItem.id, integrationId })));
              }
            });
          },
          handleSync(db) {
            db.transaction((transaction) => {
              if (shouldUpdateItem) {
                transaction
                  .update(items)
                  .set(itemUpdate)
                  .where(and(eq(items.id, submittedItem.id), eq(items.boardId, input.boardId)))
                  .run();
              }
              if (removedIntegrationIds.length > 0) {
                transaction
                  .delete(integrationItems)
                  .where(
                    and(
                      eq(integrationItems.itemId, submittedItem.id),
                      inArray(integrationItems.integrationId, removedIntegrationIds),
                    ),
                  )
                  .run();
              }
              if (addedIntegrationIds.length > 0) {
                transaction
                  .insert(integrationItems)
                  .values(addedIntegrationIds.map((integrationId) => ({ itemId: submittedItem.id, integrationId })))
                  .run();
              }
            });
          },
        });

        return await getBoardItemAsync(ctx.db, input.boardId, input.itemId);
      });
    }),
});

/**
 * Get the home board id of the user with the given device type
 * For an example of a user with deviceType = 'mobile' it would go through the following order:
 * 1. user.mobileHomeBoardId
 * 2. user.homeBoardId
 * 3. group.mobileHomeBoardId of the lowest positions group
 * 4. group.homeBoardId of the lowest positions group
 * 5. everyoneGroup.mobileHomeBoardId
 * 6. everyoneGroup.homeBoardId
 * 7. serverSettings.mobileHomeBoardId
 * 8. serverSettings.homeBoardId
 * 9. show NOT_FOUND error
 */
export const getHomeIdBoardAsync = async (
  db: Database,
  user: Pick<InferSelectModel<typeof users>, "id" | "homeBoardId" | "mobileHomeBoardId"> | null,
  deviceType: DeviceType,
) => {
  const settingKey = deviceType === "mobile" ? "mobileHomeBoardId" : "homeBoardId";

  if (!user) {
    const boardSettings = await getServerSettingByKeyAsync(db, "board");
    return boardSettings[settingKey] ?? boardSettings.homeBoardId;
  }

  if (user[settingKey]) return user[settingKey];
  if (user.homeBoardId) return user.homeBoardId;

  const lowestGroupExceptEveryone = await db
    .select({
      homeBoardId: groups.homeBoardId,
      mobileHomeBoardId: groups.mobileHomeBoardId,
    })
    .from(groups)
    .leftJoin(groupMembers, eq(groups.id, groupMembers.groupId))
    .where(and(eq(groupMembers.userId, user.id), not(eq(groups.name, everyoneGroup)), not(isNull(groups[settingKey]))))
    .orderBy(asc(groups.position))
    .limit(1)
    .then((result) => result[0]);

  if (lowestGroupExceptEveryone?.[settingKey]) return lowestGroupExceptEveryone[settingKey];
  if (lowestGroupExceptEveryone?.homeBoardId) return lowestGroupExceptEveryone.homeBoardId;

  const dbEveryoneGroup = await db.query.groups.findFirst({
    where: eq(groups.name, everyoneGroup),
  });

  if (dbEveryoneGroup?.[settingKey]) return dbEveryoneGroup[settingKey];
  if (dbEveryoneGroup?.homeBoardId) return dbEveryoneGroup.homeBoardId;

  const boardSettings = await getServerSettingByKeyAsync(db, "board");
  return boardSettings[settingKey] ?? boardSettings.homeBoardId;
};

const noBoardWithSimilarNameAsync = async (db: Database, name: string, ignoredIds: string[] = []) => {
  const boards = await db.query.boards.findMany({
    columns: {
      id: true,
      name: true,
    },
  });

  const board = boards.find(
    (board) => board.name.toLowerCase() === name.toLowerCase() && !ignoredIds.includes(board.id),
  );

  if (board) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Board with similar name already exists",
    });
  }
};

const saveBoardLayoutsAsync = async (
  db: Database,
  boardId: string,
  getRequestedLayouts: (storedLayouts: BoardSnapshot["layouts"]) => z.infer<typeof responsiveBoardLayoutsSchema>,
  { keepAddedLayoutIds = false }: { keepAddedLayoutIds?: boolean } = {},
) => {
  const { board, snapshot } = await getBoardForWriteAsync(db, boardId, "layouts");
  const requestedLayouts = getRequestedLayouts(snapshot.layouts);
  const gutterRoots = getMissingGutterRoots(snapshot, requestedLayouts);
  const projectionBoard = { ...board, sections: [...board.sections, ...gutterRoots] };
  const existingLayoutsById = new Map(board.layouts.map((layout) => [layout.id, layout]));
  const submittedLayoutIds = new Set(requestedLayouts.map(({ id }) => id));
  const addedLayouts = requestedLayouts.filter(({ id }) => !existingLayoutsById.has(id));
  const removedLayouts = board.layouts.filter(({ id }) => !submittedLayoutIds.has(id));

  if (addedLayouts.some((layout) => layout.role !== "custom")) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "New layouts must use the custom role" });
  }
  if (removedLayouts.some((layout) => layout.role !== "custom")) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Mobile and Base layouts cannot be removed" });
  }
  if (
    requestedLayouts.some((layout) => {
      const existingLayout = existingLayoutsById.get(layout.id);
      return existingLayout && existingLayout.role !== layout.role;
    })
  ) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Layout roles cannot be changed" });
  }

  const baseLayout = board.layouts.find((layout) => layout.role === "base");
  if (!baseLayout) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Board must have a Base layout" });
  }

  const layoutsToInsert: InferInsertModel<typeof layouts>[] = [];
  const itemSectionLayoutsToInsert: InferInsertModel<typeof itemLayouts>[] = [];
  const sectionLayoutsToInsert: InferInsertModel<typeof sectionLayouts>[] = [];
  const savedLayoutIds = new Map<string, string>();
  const requestedBaseLayout = requestedLayouts.find((layout) => layout.id === baseLayout.id);
  const resizedBaseLayout =
    requestedBaseLayout &&
    (requestedBaseLayout.columnCount !== baseLayout.columnCount ||
      requestedBaseLayout.leftGutterColumnCount !== baseLayout.leftGutterColumnCount ||
      requestedBaseLayout.rightGutterColumnCount !== baseLayout.rightGutterColumnCount)
      ? getUpdatedBoardLayout(projectionBoard, {
          previous: {
            layoutId: baseLayout.id,
            columnCount: baseLayout.columnCount,
            leftGutterColumnCount: baseLayout.leftGutterColumnCount,
            rightGutterColumnCount: baseLayout.rightGutterColumnCount,
          },
          current: {
            layoutId: baseLayout.id,
            columnCount: requestedBaseLayout.columnCount,
            leftGutterColumnCount: requestedBaseLayout.leftGutterColumnCount,
            rightGutterColumnCount: requestedBaseLayout.rightGutterColumnCount,
          },
        })
      : null;
  const baseSourceElements = resizedBaseLayout ? getElementsForProjectedLayout(resizedBaseLayout) : undefined;
  const baseSourceGeometry = {
    layoutId: baseLayout.id,
    columnCount: requestedBaseLayout?.columnCount ?? baseLayout.columnCount,
    leftGutterColumnCount: requestedBaseLayout?.leftGutterColumnCount ?? baseLayout.leftGutterColumnCount,
    rightGutterColumnCount: requestedBaseLayout?.rightGutterColumnCount ?? baseLayout.rightGutterColumnCount,
  };

  for (const addedLayout of addedLayouts) {
    const layoutId = keepAddedLayoutIds ? addedLayout.id : createId();
    savedLayoutIds.set(addedLayout.id, layoutId);
    layoutsToInsert.push({
      id: layoutId,
      name: addedLayout.name,
      columnCount: addedLayout.columnCount,
      leftGutterColumnCount: addedLayout.leftGutterColumnCount,
      rightGutterColumnCount: addedLayout.rightGutterColumnCount,
      breakpoint: addedLayout.breakpoint,
      role: "custom",
      boardId: board.id,
    });

    const projectedLayout = getUpdatedBoardLayout(projectionBoard, {
      previous: {
        ...baseSourceGeometry,
        elements: baseSourceElements,
      },
      current: {
        layoutId,
        columnCount: addedLayout.columnCount,
        leftGutterColumnCount: addedLayout.leftGutterColumnCount,
        rightGutterColumnCount: addedLayout.rightGutterColumnCount,
      },
    });
    itemSectionLayoutsToInsert.push(...projectedLayout.itemSectionLayouts);
    sectionLayoutsToInsert.push(...projectedLayout.sectionLayouts);
  }

  const itemSectionLayoutsToUpdate: InferInsertModel<typeof itemLayouts>[] = [];
  const sectionLayoutsToUpdate: InferInsertModel<typeof sectionLayouts>[] = [];
  const layoutsToUpdate = requestedLayouts.filter(({ id }) => existingLayoutsById.has(id));
  const resizeSourcesToUpdate = new Map<string, string | null>();

  for (const updatedLayout of layoutsToUpdate) {
    const dbLayout = existingLayoutsById.get(updatedLayout.id);
    if (
      !dbLayout ||
      (dbLayout.columnCount === updatedLayout.columnCount &&
        dbLayout.leftGutterColumnCount === updatedLayout.leftGutterColumnCount &&
        dbLayout.rightGutterColumnCount === updatedLayout.rightGutterColumnCount)
    )
      continue;

    const projectedLayout =
      updatedLayout.role === "base" && resizedBaseLayout
        ? resizedBaseLayout
        : getUpdatedBoardLayout(projectionBoard, {
            previous: {
              layoutId: dbLayout.id,
              columnCount: dbLayout.columnCount,
              leftGutterColumnCount: dbLayout.leftGutterColumnCount,
              rightGutterColumnCount: dbLayout.rightGutterColumnCount,
            },
            current: {
              layoutId: dbLayout.id,
              columnCount: updatedLayout.columnCount,
              leftGutterColumnCount: updatedLayout.leftGutterColumnCount,
              rightGutterColumnCount: updatedLayout.rightGutterColumnCount,
            },
          });
    resizeSourcesToUpdate.set(updatedLayout.id, projectedLayout.resizeSource);
    itemSectionLayoutsToUpdate.push(...projectedLayout.itemSectionLayouts);
    sectionLayoutsToUpdate.push(...projectedLayout.sectionLayouts);
  }

  const removedLayoutIds = removedLayouts.map((layout) => layout.id);
  const deckUpdates = getDeckUpdatesAfterLayoutRemoval(snapshot, removedLayoutIds);

  await handleTransactionsAsync(db, {
    async handleAsync(database, schema) {
      await writeBoardSnapshotAsync(database, snapshot, async (transaction) => {
        if (gutterRoots.length > 0) await transaction.insert(schema.sections).values(gutterRoots);
        if (layoutsToInsert.length > 0) await transaction.insert(schema.layouts).values(layoutsToInsert);
        if (itemSectionLayoutsToInsert.length > 0) {
          await transaction.insert(schema.itemLayouts).values(itemSectionLayoutsToInsert);
        }
        if (sectionLayoutsToInsert.length > 0) {
          await transaction.insert(schema.sectionLayouts).values(sectionLayoutsToInsert);
        }

        for (const itemLayout of itemSectionLayoutsToUpdate) {
          await transaction
            .update(schema.itemLayouts)
            .set({
              height: itemLayout.height,
              width: itemLayout.width,
              xOffset: itemLayout.xOffset,
              yOffset: itemLayout.yOffset,
              sectionId: itemLayout.sectionId,
            })
            .where(
              and(
                eq(schema.itemLayouts.itemId, itemLayout.itemId),
                eq(schema.itemLayouts.layoutId, itemLayout.layoutId),
              ),
            );
        }
        for (const sectionLayout of sectionLayoutsToUpdate) {
          await transaction
            .update(schema.sectionLayouts)
            .set({
              height: sectionLayout.height,
              width: sectionLayout.width,
              xOffset: sectionLayout.xOffset,
              yOffset: sectionLayout.yOffset,
              parentSectionId: sectionLayout.parentSectionId,
            })
            .where(
              and(
                eq(schema.sectionLayouts.sectionId, sectionLayout.sectionId),
                eq(schema.sectionLayouts.layoutId, sectionLayout.layoutId),
              ),
            );
        }
        for (const layout of layoutsToUpdate) {
          await transaction
            .update(schema.layouts)
            .set({
              ...getResizeSourceUpdate(resizeSourcesToUpdate, layout.id),
              name: layout.name,
              columnCount: layout.columnCount,
              leftGutterColumnCount: layout.leftGutterColumnCount,
              rightGutterColumnCount: layout.rightGutterColumnCount,
              breakpoint: layout.breakpoint,
            })
            .where(eq(schema.layouts.id, layout.id));
        }
        if (removedLayoutIds.length > 0) {
          await transaction.delete(schema.layouts).where(inArray(schema.layouts.id, removedLayoutIds));
        }
        for (const { id, options } of deckUpdates) {
          await transaction.update(schema.sections).set({ options }).where(eq(schema.sections.id, id));
        }
      });
    },
    handleSync(database) {
      writeBoardSnapshot(database, snapshot, (transaction) => {
        if (gutterRoots.length > 0) transaction.insert(sections).values(gutterRoots).run();
        if (layoutsToInsert.length > 0) transaction.insert(layouts).values(layoutsToInsert).run();
        if (itemSectionLayoutsToInsert.length > 0) {
          transaction.insert(itemLayouts).values(itemSectionLayoutsToInsert).run();
        }
        if (sectionLayoutsToInsert.length > 0) {
          transaction.insert(sectionLayouts).values(sectionLayoutsToInsert).run();
        }

        for (const itemLayout of itemSectionLayoutsToUpdate) {
          transaction
            .update(itemLayouts)
            .set({
              height: itemLayout.height,
              width: itemLayout.width,
              xOffset: itemLayout.xOffset,
              yOffset: itemLayout.yOffset,
              sectionId: itemLayout.sectionId,
            })
            .where(and(eq(itemLayouts.itemId, itemLayout.itemId), eq(itemLayouts.layoutId, itemLayout.layoutId)))
            .run();
        }
        for (const sectionLayout of sectionLayoutsToUpdate) {
          transaction
            .update(sectionLayouts)
            .set({
              height: sectionLayout.height,
              width: sectionLayout.width,
              xOffset: sectionLayout.xOffset,
              yOffset: sectionLayout.yOffset,
              parentSectionId: sectionLayout.parentSectionId,
            })
            .where(
              and(
                eq(sectionLayouts.sectionId, sectionLayout.sectionId),
                eq(sectionLayouts.layoutId, sectionLayout.layoutId),
              ),
            )
            .run();
        }
        for (const layout of layoutsToUpdate) {
          transaction
            .update(layouts)
            .set({
              ...getResizeSourceUpdate(resizeSourcesToUpdate, layout.id),
              name: layout.name,
              columnCount: layout.columnCount,
              leftGutterColumnCount: layout.leftGutterColumnCount,
              rightGutterColumnCount: layout.rightGutterColumnCount,
              breakpoint: layout.breakpoint,
            })
            .where(eq(layouts.id, layout.id))
            .run();
        }
        if (removedLayoutIds.length > 0) transaction.delete(layouts).where(inArray(layouts.id, removedLayoutIds)).run();
        for (const { id, options } of deckUpdates) {
          transaction.update(sections).set({ options }).where(eq(sections.id, id)).run();
        }
      });
    },
  });

  return requestedLayouts
    .map((layout) => ({
      ...layout,
      id: savedLayoutIds.get(layout.id) ?? layout.id,
      role: existingLayoutsById.get(layout.id)?.role ?? "custom",
    }))
    .toSorted((layoutA, layoutB) => layoutA.breakpoint - layoutB.breakpoint);
};

type SubmittedSection = z.infer<typeof sectionSchema>;

const hasDeckCards = (section: SubmittedSection) =>
  section.kind === "container" && (section.options.smart?.states.length ?? 0) > 0;

const getStoredSectionName = (section: SubmittedSection) => {
  if (section.kind !== "empty") return null;
  return section.name;
};

const throwIfBoardItemMissing = (updatedRows: number | null) => {
  if (updatedRows === 1) return;
  throw new TRPCError({
    code: "CONFLICT",
    message: "An item was removed from this board. Reload the board before saving.",
  });
};

const throwIfBoardTabsInvalid = (submittedSections: readonly SubmittedSection[]) => {
  const tabCount = getBoardTabSections(submittedSections).length;
  if (tabCount === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This board requires at least one main canvas tab",
    });
  }
  if (tabCount <= maxBoardTabs) return;

  throw new TRPCError({
    code: "BAD_REQUEST",
    message: `This board supports at most ${maxBoardTabs} main canvas tabs`,
  });
};

const getResizeSourceUpdate = (sources: ReadonlyMap<string, string | null>, layoutId: string) => {
  if (!sources.has(layoutId)) return {};
  return { resizeSource: sources.get(layoutId) ?? null };
};

interface BoardForLayoutProjection {
  id: string;
  layouts: Array<{ id: string; resizeSource?: string | null }>;
  items: Array<{
    id: string;
    layouts: Array<{
      layoutId: string;
      sectionId: string;
      width: number;
      height: number;
      xOffset: number;
      yOffset: number;
    }>;
  }>;
  sections: Array<{
    id: string;
    kind: string;
    xOffset?: number | null;
    yOffset?: number | null;
    options?: unknown;
    layouts?: Array<{
      layoutId: string;
      parentSectionId: string | null;
      width: number;
      height: number;
      xOffset: number;
      yOffset: number;
    }>;
  }>;
}

const readSectionOptions = (options: unknown): unknown => {
  if (typeof options === "string") return superjson.parse(options);
  return options;
};

const getUpdatedBoardLayout = (
  board: BoardForLayoutProjection,
  options: {
    previous: BoardLayoutGeometry & { elements?: GridAlgorithmItem[] };
    current: BoardLayoutGeometry;
  },
) => {
  const currentElements = options.previous.elements ?? getElementsForLayout(board, options.previous.layoutId);
  const savedLayout = board.layouts.find((layout) => layout.id === options.previous.layoutId);
  let serializedSource: string | null | undefined;
  if (options.previous.layoutId === options.current.layoutId) serializedSource = savedLayout?.resizeSource;
  const deckSections = board.sections.map((section) => ({ ...section, options: readSectionOptions(section.options) }));
  const membership = getDeckMembershipSignature(deckSections, board.items, currentElements);
  const source = getLayoutResizeSource(options.previous, currentElements, serializedSource, membership);
  const elements = source.elements;
  const updatedElements = projectRootSections({
    sections: board.sections,
    elements,
    source: source.geometry,
    target: options.current,
    getLayer: createDeckLayerResolver(deckSections, board.items, elements),
  });
  if (!updatedElements) throw new Error(`Board "${board.id}" has no main canvas root`);
  const updatedElementById = new Map(updatedElements.map((element) => [element.id, element]));

  const itemSectionLayoutsCollection = board.items.flatMap((item): InferInsertModel<typeof itemLayouts>[] => {
    const currentElement = updatedElementById.get(item.id);
    if (!currentElement || currentElement.type !== "item") return [];

    return [
      {
        itemId: item.id,
        layoutId: options.current.layoutId,
        sectionId: currentElement.sectionId,
        height: currentElement.height,
        width: currentElement.width,
        xOffset: currentElement.xOffset,
        yOffset: currentElement.yOffset,
      },
    ];
  });

  const sectionLayoutsCollection = board.sections.flatMap((section): InferInsertModel<typeof sectionLayouts>[] => {
    if (section.kind !== "container") return [];
    const currentElement = updatedElementById.get(section.id);
    if (!currentElement || currentElement.type !== "section") return [];

    return [
      {
        layoutId: options.current.layoutId,
        sectionId: section.id,
        parentSectionId: currentElement.sectionId,
        height: currentElement.height,
        width: currentElement.width,
        xOffset: currentElement.xOffset,
        yOffset: currentElement.yOffset,
      },
    ];
  });

  return {
    itemSectionLayouts: itemSectionLayoutsCollection,
    sectionLayouts: sectionLayoutsCollection,
    resizeSource: serializeLayoutResizeSource(
      source,
      options.current,
      updatedElements,
      getDeckMembershipSignature(deckSections, board.items, updatedElements),
    ),
  };
};

const getElementsForProjectedLayout = (
  projectedLayout: ReturnType<typeof getUpdatedBoardLayout>,
): GridAlgorithmItem[] => [
  ...projectedLayout.itemSectionLayouts.map((layout) => ({
    id: layout.itemId,
    type: "item" as const,
    height: layout.height,
    width: layout.width,
    xOffset: layout.xOffset,
    yOffset: layout.yOffset,
    sectionId: layout.sectionId,
  })),
  ...projectedLayout.sectionLayouts.flatMap((layout) =>
    layout.parentSectionId
      ? [
          {
            id: layout.sectionId,
            type: "section" as const,
            height: layout.height,
            width: layout.width,
            xOffset: layout.xOffset,
            yOffset: layout.yOffset,
            sectionId: layout.parentSectionId,
          },
        ]
      : [],
  ),
];

interface BoardLayoutGeometry {
  layoutId: string;
  columnCount: number;
  leftGutterColumnCount: number;
  rightGutterColumnCount: number;
}

const getMissingGutterRoots = (
  snapshot: BoardSnapshot,
  requestedLayouts: z.infer<typeof boardSaveLayoutsSchema>["layouts"],
) =>
  (["left", "right"] as const)
    .filter((lane) => {
      if (!requestedLayouts.some((layout) => getBoardLaneColumnCount(layout, lane) > 0)) return false;
      const roots = snapshot.sections.filter(
        (section) => section.kind === "empty" && section.xOffset === rootSectionOffsets[lane],
      );
      if (roots.length > 1) throw new Error(`Board "${snapshot.id}" has multiple ${lane} canvas roots`);
      return roots.length === 0;
    })
    .map((lane) => ({
      id: createId(),
      boardId: snapshot.id,
      kind: "empty" as const,
      xOffset: rootSectionOffsets[lane],
      yOffset: 0,
      options: emptySuperJSON,
    }));

const getElementsForLayout = (board: BoardForLayoutProjection, layoutId: string) => {
  const sectionElements = board.sections
    .filter((section) => section.kind === "container")
    .flatMap((section) => {
      const clonedLayout = section.layouts?.find((sectionLayout) => sectionLayout.layoutId === layoutId);
      if (!clonedLayout?.parentSectionId) return [];

      return [
        {
          id: section.id,
          type: "section" as const,
          height: clonedLayout.height,
          width: clonedLayout.width,
          xOffset: clonedLayout.xOffset,
          yOffset: clonedLayout.yOffset,
          sectionId: clonedLayout.parentSectionId,
        },
      ];
    });

  const itemElements = board.items.flatMap((item) => {
    const clonedLayout = item.layouts.find((itemLayout) => itemLayout.layoutId === layoutId);
    if (!clonedLayout) return [];

    return [
      {
        id: item.id,
        type: "item" as const,
        height: clonedLayout.height,
        width: clonedLayout.width,
        xOffset: clonedLayout.xOffset,
        yOffset: clonedLayout.yOffset,
        sectionId: clonedLayout.sectionId,
      },
    ];
  });

  return [...itemElements, ...sectionElements];
};

const protectedLayoutRepairPromises = new Map<string, Promise<void>>();

const getBoardAccessContextAsync = async (db: Database, userId: string | undefined) => {
  const currentUser = await db.query.users.findFirst({
    where: eq(users.id, userId ?? ""),
    columns: {
      homeBoardId: true,
      mobileHomeBoardId: true,
    },
    with: {
      boardPermissions: { columns: { boardId: true } },
      groups: {
        columns: { groupId: true },
        with: {
          group: {
            columns: {},
            with: {
              boardPermissions: { columns: { boardId: true } },
              permissions: { columns: { permission: true } },
            },
          },
        },
      },
    },
  });
  const userPermissions = currentUser?.boardPermissions ?? [];
  const groupMemberships = currentUser?.groups ?? [];
  const boardIds = userPermissions
    .map((permission) => permission.boardId)
    .concat(
      groupMemberships.flatMap((membership) =>
        membership.group.boardPermissions.map((permission) => permission.boardId),
      ),
    );

  return { boardIds, currentUser, groupMemberships };
};

const getCanViewAllBoards = (
  groupMemberships: Awaited<ReturnType<typeof getBoardAccessContextAsync>>["groupMemberships"],
) => {
  const permissions = new Set(
    groupMemberships.flatMap((membership) => membership.group.permissions.map(({ permission }) => permission)),
  );
  return getPermissionsWithChildren([...permissions]).includes("board-view-all");
};

export const getAccessibleBoardIdsForUserAsync = async (db: Database, userId: string) => {
  const { boardIds, groupMemberships } = await getBoardAccessContextAsync(db, userId);
  const accessibleBoards = await db.query.boards.findMany({
    columns: { id: true },
    where: getAccessibleBoardsWhere(getCanViewAllBoards(groupMemberships), userId, boardIds),
  });
  return new Set(accessibleBoards.map(({ id }) => id));
};

const getBoardGroupPermissionWhere = (
  groupMemberships: Awaited<ReturnType<typeof getBoardAccessContextAsync>>["groupMemberships"],
) =>
  groupMemberships.length > 0
    ? inArray(
        boardGroupPermissions.groupId,
        groupMemberships.map((membership) => membership.groupId),
      )
    : eq(boardGroupPermissions.groupId, "");

const getAccessibleBoardsWhere = (canViewAll: boolean | undefined, userId: string | undefined, boardIds: string[]) =>
  canViewAll
    ? undefined
    : or(
        eq(boards.isPublic, true),
        eq(boards.creatorId, userId ?? ""),
        boardIds.length > 0 ? inArray(boards.id, boardIds) : undefined,
      );

const repairBoardLayoutsAsync = (db: Database, boardId: string) => {
  const pending = protectedLayoutRepairPromises.get(boardId);
  if (pending) return pending;
  const repair = seedProtectedBoardLayoutsAsync(db, boardId).finally(() => {
    protectedLayoutRepairPromises.delete(boardId);
  });
  protectedLayoutRepairPromises.set(boardId, repair);
  return repair;
};

const getBoardSnapshotQuery = (boardId: string) => ({
  where: eq(boards.id, boardId),
  columns: { id: true as const },
  with: {
    saveReceipt: { columns: { requestHash: true as const, result: true as const } },
    layouts: { orderBy: asc(layouts.id) },
    sections: { with: { layouts: { orderBy: asc(sectionLayouts.layoutId) } } },
    items: {
      with: {
        layouts: { orderBy: [asc(itemLayouts.layoutId), asc(itemLayouts.sectionId)] },
        integrations: { columns: { integrationId: true as const }, orderBy: asc(integrationItems.integrationId) },
      },
    },
  },
});

const readBoardSnapshotAsync = async (db: Database, boardId: string) => {
  const query = getBoardSnapshotQuery(boardId);
  let snapshot = await db.query.boards.findFirst(query);
  if (snapshot && boardLayoutsNeedRepair(snapshot.layouts)) {
    await repairBoardLayoutsAsync(db, boardId);
    snapshot = await db.query.boards.findFirst(query);
  }
  if (!snapshot) throw new TRPCError({ code: "NOT_FOUND", message: "Board not found" });
  return snapshot;
};

type BoardSnapshot = Awaited<ReturnType<typeof readBoardSnapshotAsync>>;
type BoardWriteSnapshot = BoardSnapshot & { scope: "layouts" | "content" };

const getBoardForWriteAsync = async (db: Database, boardId: string, scope: BoardWriteSnapshot["scope"]) => {
  const snapshot = await readBoardSnapshotAsync(db, boardId);
  return { snapshot: { ...snapshot, scope }, board: parseBoardContent(snapshot) };
};

const haveSameSnapshotRows = <T extends { id: string }>(
  previous: T[],
  current: T[],
  matches: (left: T, right: T) => boolean = isDeepStrictEqual,
) => {
  if (previous.length !== current.length) return false;
  const byId = new Map<string, T>();
  for (const row of previous) byId.set(row.id, row);
  return current.every((row) => {
    const stored = byId.get(row.id);
    return stored !== undefined && matches(stored, row);
  });
};

const defaultAdvancedOptions = superjson.stringify(itemAdvancedOptionsSchema.parse({}));

const getBoardContentRevision = (board: BoardSnapshot | undefined, requestHash = board?.saveReceipt?.requestHash) => {
  if (!board) throw boardSaveConflict();
  const hash = createHash("sha256").update(JSON.stringify(board.id));
  if (requestHash) hash.update(requestHash);
  const addRows = (rows: unknown[]) => {
    for (const row of rows.map((value) => JSON.stringify(value)).toSorted()) hash.update(row);
  };
  addRows(board.layouts);
  addRows(
    board.sections.map(({ collapseStates: _states, layouts: _layouts, ...section }: StoredBoardSection) => section),
  );
  addRows(board.sections.flatMap((section) => section.layouts));
  addRows(
    board.items.map(({ integrations: _integrations, layouts: _layouts, ...item }) => {
      if (item.advancedOptions === emptySuperJSON) item.advancedOptions = defaultAdvancedOptions;
      return item;
    }),
  );
  addRows(board.items.flatMap((item) => item.layouts));
  addRows(board.items.flatMap((item) => item.integrations.map(({ integrationId }) => [item.id, integrationId])));
  return hash.digest("hex");
};

const boardSaveConflict = () =>
  new TRPCError({ code: "CONFLICT", message: "Board changed since it was loaded. Reload the board before saving." });

class LayoutBreakpointConflict extends FlattenError {}

const resolveBoardLayouts = (
  input: z.infer<typeof boardSaveLayoutsSchema>,
  storedLayouts: BoardSnapshot["layouts"],
) => {
  if (!input.initialLayouts) {
    if (input.recoverLayoutIds?.length) throw new TRPCError({ code: "BAD_REQUEST" });
    return input.layouts;
  }
  const schema = boardSaveLayoutsSchema.shape.layouts;
  const stored = schema.safeParse(normalizeMobileLayoutGutters(storedLayouts));
  if (!stored.success) throw boardSaveConflict();
  const loadedIds = new Set(input.initialLayouts.map(({ id }) => id));
  const recovering = new Set(input.recoverLayoutIds);
  const submitted = input.layouts.map((layout) => {
    if (loadedIds.has(layout.id)) return layout;
    const draftKey = createHash("sha256")
      .update(JSON.stringify([input.id, layout.id]))
      .digest("hex")
      .slice(0, 32);
    const saved = stored.data.find(({ id }) => id.startsWith(`${draftKey}-`));
    if (recovering.delete(layout.id) && !saved) throw boardSaveConflict();
    if (saved && loadedIds.has(saved.id)) throw boardSaveConflict();
    return { ...layout, id: saved?.id ?? `${draftKey}-${createId()}` };
  });
  if (recovering.size > 0) throw boardSaveConflict();
  const merged = getLayoutsToSave(submitted, input.initialLayouts, stored.data);
  if (!merged) throw boardSaveConflict();
  const validated = schema.safeParse(merged);
  if (validated.success) return validated.data;

  const breakpoints = new Set<number>();
  for (const { breakpoint } of merged) {
    if (breakpoints.has(breakpoint)) {
      const owner = stored.data.find((layout) => layout.breakpoint === breakpoint);
      if (!owner) throw boardSaveConflict();
      const cause = new LayoutBreakpointConflict("Layout breakpoint already in use", {
        breakpoint,
        layoutName: owner.name,
      });
      throw new TRPCError({ code: "CONFLICT", cause });
    }
    breakpoints.add(breakpoint);
  }
  throw boardSaveConflict();
};

const assertBoardCurrent = (snapshot: BoardWriteSnapshot, current: BoardSnapshot | undefined) => {
  if (
    current &&
    snapshot.saveReceipt?.requestHash === current.saveReceipt?.requestHash &&
    isDeepStrictEqual(snapshot.layouts, current.layouts) &&
    haveSameSnapshotRows(snapshot.sections, current.sections) &&
    haveSameSnapshotRows(snapshot.items, current.items, (previous, item) => {
      if (snapshot.scope === "layouts") return isDeepStrictEqual(previous.layouts, item.layouts);
      return isDeepStrictEqual(previous, item);
    })
  )
    return;
  throw boardSaveConflict();
};

const writeBoardSnapshotAsync = async (
  db: HomarrDatabasePostgresql,
  snapshot: BoardWriteSnapshot,
  write: (transaction: HomarrDatabasePostgresql) => Promise<void>,
) => {
  await db.transaction(async (transaction) => {
    await lockBoardAsync(transaction, snapshot.id);
    if (snapshot.scope === "content") {
      await transaction.execute(
        sql`select ${items.id} from ${items} where ${eq(items.boardId, snapshot.id)} for update`,
      );
      const integrationIds = new Set(
        snapshot.items.flatMap((item) => item.integrations.map(({ integrationId }) => integrationId)),
      );
      if (integrationIds.size > 0) {
        await transaction.execute(
          sql`select ${integrations.id} from ${integrations} where ${inArray(integrations.id, [...integrationIds])} for key share`,
        );
      }
    }
    assertBoardCurrent(snapshot, await transaction.query.boards.findFirst(getBoardSnapshotQuery(snapshot.id)));
    await write(transaction);
  });
};

const writeBoardSnapshot = (
  db: Pick<Database, "transaction">,
  snapshot: BoardWriteSnapshot,
  write: (transaction: Pick<Database, "insert" | "update" | "delete" | "query">) => void,
) => {
  db.transaction(
    (transaction) => {
      assertBoardCurrent(snapshot, transaction.query.boards.findFirst(getBoardSnapshotQuery(snapshot.id)).sync());
      write(transaction);
    },
    { behavior: "immediate" },
  );
};

const writeItemPlacementAsync = async (
  db: Database,
  boardId: string,
  prepare: (board: BoardWithLayoutPositions) => SQL[],
) => {
  await serializeBoardItemPlacementAsync(boardId, async () => {
    const updated = await writeBoardPlacementsAsync(db, boardId, prepare);
    if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Board not found" });
  });
};

const getFullBoardWithWhereAsync = async (
  db: Database,
  where: SQL<unknown>,
  userId: string | null,
  repairProtectedLayouts = true,
) => {
  const groupPermissionWhere = userId
    ? inArray(
        boardGroupPermissions.groupId,
        db.select({ groupId: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, userId)),
      )
    : eq(boardGroupPermissions.groupId, "");
  const board = await db.query.boards.findFirst({
    where,
    with: {
      saveReceipt: { columns: { requestHash: true, result: true } },
      creator: {
        columns: {
          id: true,
          name: true,
          image: true,
        },
      },
      sections: {
        with: {
          collapseStates: {
            where: eq(sectionCollapseStates.userId, userId ?? ""),
          },
          layouts: true,
        },
      },
      items: {
        with: {
          integrations: {
            columns: {
              integrationId: true,
            },
          },
          layouts: true,
        },
      },
      layouts: true,
      userPermissions: {
        where: eq(boardUserPermissions.userId, userId ?? ""),
        columns: {
          permission: true,
        },
      },
      groupPermissions: {
        where: groupPermissionWhere,
      },
    },
  });

  if (!board) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Board not found",
    });
  }

  if (repairProtectedLayouts && boardLayoutsNeedRepair(board.layouts)) {
    await repairBoardLayoutsAsync(db, board.id);
    return getFullBoardWithWhereAsync(db, where, userId, false);
  }

  const { saveReceipt, ...publicBoard } = board;
  const editor: { lastEditorRevision?: string } = {};
  if (saveReceipt) editor.lastEditorRevision = parseBoardSaveReceipt(saveReceipt).contentRevision;
  return { ...publicBoard, ...parseBoardContent(board), ...editor, contentRevision: getBoardContentRevision(board) };
};

type StoredBoardSection = BoardSnapshot["sections"][number] & { collapseStates?: { collapsed: boolean }[] };

const parseBoardContent = (board: BoardSnapshot) => {
  return {
    id: board.id,
    layouts: board.layouts
      .map(({ boardId: _, resizeSource, ...layout }) => {
        const result: typeof layout & { resizeSource?: string | null } = layout;
        if (resizeSource) result.resizeSource = resizeSource;
        return result;
      })
      .toSorted((layoutA, layoutB) => layoutA.breakpoint - layoutB.breakpoint),
    sections: board.sections.map(({ collapseStates, ...section }: StoredBoardSection) =>
      parseSection({
        ...section,
        xOffset: section.xOffset,
        yOffset: section.yOffset,
        options: superjson.parse(section.options ?? emptySuperJSON),
        layouts: section.layouts.map((layout) => ({
          xOffset: layout.xOffset,
          yOffset: layout.yOffset,
          width: layout.width,
          height: layout.height,
          parentSectionId: layout.parentSectionId,
          layoutId: layout.layoutId,
        })),
        collapsed: collapseStates?.at(0)?.collapsed ?? false,
      }),
    ),
    items: board.items.map(parseStoredItem).filter((item): item is NonNullable<typeof item> => item !== null),
  };
};

const getBoardItemAsync = async (db: Database, boardId: string, itemId: string) => {
  const item = await db.query.items.findFirst({
    where: and(eq(items.id, itemId), eq(items.boardId, boardId)),
    with: {
      integrations: {
        columns: {
          integrationId: true,
        },
      },
      layouts: true,
    },
  });
  const parsedItem = item ? parseStoredItem(item) : null;
  if (!parsedItem) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Item not found" });
  }

  return parsedItem;
};

export const boardLayoutsNeedRepair = (
  boardLayouts: Array<{ id: string; breakpoint: number; role: "mobile" | "base" | "custom" }>,
) => {
  const mobileLayouts = boardLayouts.filter((layout) => layout.role === "mobile");
  const baseLayouts = boardLayouts.filter((layout) => layout.role === "base");

  return (
    mobileLayouts.length !== 1 ||
    baseLayouts.length !== 1 ||
    mobileLayouts.at(0)?.breakpoint !== 0 ||
    new Set(boardLayouts.map((layout) => layout.breakpoint)).size !== boardLayouts.length
  );
};

const forKind = <T extends WidgetKind>(kind: T) =>
  z.object({
    kind: z.literal(kind),
    options: z.record(z.string(), z.unknown()),
  });

const outputItemSchema = zodUnionFromArray(widgetKinds.map((kind) => forKind(kind))).and(
  sharedItemSchema.extend({ instanceId: z.string().nullish() }),
);

const boardLogger = createLogger({ module: "board" });

const parseItem = (item: unknown) => {
  const result = outputItemSchema.safeParse(item);

  if (!result.success) {
    boardLogger.warn("Failed to parse board item, skipping", { error: result.error.message });
    return null;
  }
  return result.data;
};

const parseStoredItem = ({
  integrations: itemIntegrations,
  ...item
}: InferSelectModel<typeof items> & {
  integrations: Pick<InferSelectModel<typeof integrationItems>, "integrationId">[];
  layouts: InferSelectModel<typeof itemLayouts>[];
}) =>
  parseItem({
    ...item,
    layouts: item.layouts.map((layout) => ({
      xOffset: layout.xOffset,
      yOffset: layout.yOffset,
      width: layout.width,
      height: layout.height,
      layoutId: layout.layoutId,
      sectionId: layout.sectionId,
    })),
    integrationIds: itemIntegrations.map((item) => item.integrationId),
    advancedOptions: superjson.parse<BoardItemAdvancedOptions>(item.advancedOptions),
    options: superjson.parse<Record<string, unknown>>(item.options),
  });

const parseSection = (section: unknown) => {
  const result = sectionSchema.safeParse(section);

  if (!result.success) {
    throw new Error(result.error.message);
  }
  return result.data;
};

const remapStoredDeckItems = (options: string, itemMap: ReadonlyMap<string, string>) => {
  const parsed: unknown = superjson.parse(options);
  if (!isRecord(parsed) || parsed.smart === undefined) return options;
  const deck = containerDeckOptionsSchema.safeParse(parsed.smart);
  if (!deck.success) return options;
  return superjson.stringify({ ...parsed, smart: { ...deck.data, states: remapDeckCards(deck.data.states, itemMap) } });
};

const getDeckUpdatesAfterLayoutRemoval = (snapshot: BoardSnapshot, layoutIds: readonly string[]) => {
  if (layoutIds.length === 0) return [];
  const removed = new Set(layoutIds);
  const retainedSections = new Map(
    snapshot.items.map((item) => [
      item.id,
      new Set(item.layouts.filter((layout) => !removed.has(layout.layoutId)).map((layout) => layout.sectionId)),
    ]),
  );
  return getDeckUpdates(
    snapshot.sections.filter((section) => section.kind === "container"),
    (itemId, sectionId) => retainedSections.get(itemId)?.has(sectionId) ?? false,
  );
};

const getDeckUpdates = (
  containers: readonly { id: string; options: string | null }[],
  keepItem: (itemId: string, sectionId: string) => boolean,
) =>
  containers.flatMap(({ id, options }) => {
    const parsed = readSectionOptions(options);
    if (!isRecord(parsed) || !isRecord(parsed.smart) || !Array.isArray(parsed.smart.states)) return [];
    let changed = false;
    for (const card of parsed.smart.states) {
      if (!isRecord(card) || !Array.isArray(card.itemIds)) continue;
      const retained = card.itemIds.filter((itemId) => typeof itemId !== "string" || keepItem(itemId, id));
      if (retained.length === card.itemIds.length) continue;
      card.itemIds = retained;
      changed = true;
    }
    if (!changed) return [];
    return [{ id, options: superjson.stringify(parsed) }];
  });

interface PlacementRectangle extends BoardItemPlacementRectangle {
  layoutId: string;
}

type PlacedItem = { id: string; layouts: readonly (PlacementRectangle & { sectionId: string })[] };

interface PlacedSection {
  id: string;
  kind: SubmittedSection["kind"];
  xOffset?: number;
  options?: unknown;
  layouts?: readonly (PlacementRectangle & { parentSectionId: string | null })[];
}

interface DeckBoardState {
  items: readonly PlacedItem[];
  sections: readonly PlacedSection[];
}

interface DeckOccupant {
  key: string;
  label: string;
  group: string;
  rects: readonly PlacementRectangle[];
}

const getSubmittedIds = (entries: readonly (PlacedItem | PlacedSection)[], type: "Item" | "Section") => {
  const ids = new Set<string>();
  for (const { id, layouts: placements } of entries) {
    if (ids.has(id)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `${type} "${id}" is submitted more than once` });
    }
    ids.add(id);
    if (placements && new Set(placements.map(({ layoutId }) => layoutId)).size !== placements.length) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `${type} "${id}" has multiple placements in one layout` });
    }
  }
  return ids;
};

const getDeckSaveError = (sectionId: string, states: readonly DeckCardOptions[], error: z.ZodError) => {
  const issue = error.issues[0];
  const [, cardIndex, field, itemIndex] = issue?.path ?? [];
  let card: DeckCardOptions | undefined;
  if (typeof cardIndex === "number") card = states[cardIndex];
  let itemId: string | undefined;
  if (typeof itemIndex === "number") itemId = card?.itemIds[itemIndex];
  let reason = issue?.message ?? "invalid deck options";
  if (field === "itemIds" && itemId === undefined) {
    reason = `card "${card?.id}" would hold more than ${deckCardItemLimit} placed items`;
  }
  if (itemId !== undefined && issue?.code === "too_big") reason = `item ID "${itemId}" is longer than 128 characters`;
  if (itemId !== undefined && issue?.code === "custom") reason = `item "${itemId}" is listed on more than one card`;
  return `Deck "${sectionId}" cannot be saved: ${reason}`;
};

const getDeckOccupants = (
  state: DeckBoardState,
  sectionId: string,
  getItemGroup: (itemId: string) => string,
  containerGroup: string,
): DeckOccupant[] => [
  ...state.items.flatMap((item) => {
    const rects = item.layouts.filter((layout) => layout.sectionId === sectionId);
    if (rects.length === 0) return [];
    return [
      { key: JSON.stringify(["item", item.id]), label: `item "${item.id}"`, group: getItemGroup(item.id), rects },
    ];
  }),
  ...state.sections.flatMap((section) => {
    const rects = (section.layouts ?? []).filter((layout) => layout.parentSectionId === sectionId);
    if (section.kind !== "container" || rects.length === 0) return [];
    return [
      {
        key: JSON.stringify(["section", section.id]),
        label: `container "${section.id}"`,
        group: containerGroup,
        rects,
      },
    ];
  }),
];

function* getSameGroupOverlaps(occupants: readonly DeckOccupant[]) {
  const byGroupAndLayout = new Map<string, { occupant: DeckOccupant; rect: PlacementRectangle }[]>();
  for (const occupant of occupants) {
    for (const rect of occupant.rects) {
      const groupKey = JSON.stringify([occupant.group, rect.layoutId]);
      const entries = byGroupAndLayout.get(groupKey) ?? [];
      for (const { occupant: other, rect: otherRect } of entries) {
        if (other.key === occupant.key || !doBoardItemPlacementsOverlap(otherRect, rect)) continue;
        yield { first: other, second: occupant, layoutId: rect.layoutId };
      }
      entries.push({ occupant, rect });
      byGroupAndLayout.set(groupKey, entries);
    }
  }
}

const getStoredDeckGroups = (stored: DeckBoardState, sectionId: string) => {
  const section = stored.sections.find(({ id }) => id === sectionId);
  let deck: ContainerDeckOptions | undefined;
  if (section?.kind === "container" && isRecord(section.options)) {
    const parsed = containerDeckOptionsSchema.safeParse(section.options.smart);
    if (parsed.success && parsed.data.enabled && parsed.data.states.length > 0) deck = parsed.data;
  }
  if (!deck) return { getItemGroup: () => sectionId, containerGroup: sectionId };
  const cards = resolveDeckCards(deck.states, getDeckMemberIds(stored.items, sectionId));
  const cardOfItem = new Map(cards.flatMap((card) => card.itemIds.map((itemId) => [itemId, card.id] as const)));
  const firstCardId = cards[0]?.id ?? sectionId;
  return { getItemGroup: (itemId: string) => cardOfItem.get(itemId) ?? firstCardId, containerGroup: firstCardId };
};

const getStoredDeckPlacements = (stored: DeckBoardState, sectionId: string) => {
  const { getItemGroup, containerGroup } = getStoredDeckGroups(stored, sectionId);
  const occupants = getDeckOccupants(stored, sectionId, getItemGroup, containerGroup);
  return new Map(
    occupants.map(({ key, group, rects }) => [
      key,
      { group, byLayout: new Map(rects.map((rect) => [rect.layoutId, rect])) },
    ]),
  );
};

const throwIfNewDeckCardOverlap = (
  sectionId: string,
  states: readonly DeckCardOptions[],
  effective: DeckBoardState,
  dbBoard: DeckBoardState,
) => {
  const cardOfItem = new Map(states.flatMap((card) => card.itemIds.map((itemId) => [itemId, card.id] as const)));
  const firstCardId = states[0]?.id ?? sectionId;
  const occupants = getDeckOccupants(
    effective,
    sectionId,
    (itemId) => cardOfItem.get(itemId) ?? firstCardId,
    firstCardId,
  );
  let stored: ReturnType<typeof getStoredDeckPlacements> | undefined;
  for (const { first, second, layoutId } of getSameGroupOverlaps(occupants)) {
    stored ??= getStoredDeckPlacements(dbBoard, sectionId);
    const left = stored.get(first.key);
    const right = stored.get(second.key);
    if (left && right && left.group === right.group) {
      const a = left.byLayout.get(layoutId);
      const b = right.byLayout.get(layoutId);
      if (a && b && doBoardItemPlacementsOverlap(a, b)) continue;
    }
    const [firstLabel, secondLabel] =
      first.key < second.key ? [first.label, second.label] : [second.label, first.label];
    const location = states.length === 0 ? `in container "${sectionId}"` : `on one card of deck "${sectionId}"`;
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${firstLabel} and ${secondLabel} would overlap ${location} in layout "${layoutId}"`,
    });
  }
};

const overlaySubmittedLayouts = <TLayout extends { layoutId: string }>(
  submitted: readonly TLayout[],
  stored: readonly TLayout[],
) => {
  const submittedByLayout = new Map(submitted.map((layout) => [layout.layoutId, layout]));
  return stored.map((layout) => submittedByLayout.get(layout.layoutId) ?? layout);
};

const includeUnappliedPlacements = <T extends { layouts?: readonly PlacementRectangle[] }>(
  effective: readonly T[],
  submitted: readonly T[],
) => {
  if (effective === submitted) return effective;
  const unapplied = submitted.filter((entry, index) =>
    entry.layouts?.some((layout) => !effective[index]?.layouts?.includes(layout)),
  );
  return [...effective, ...unapplied];
};

const getEffectiveItemPlacements = (
  submitted: readonly PlacedItem[],
  storedById: ReadonlyMap<string, PlacedItem>,
): PlacedItem[] =>
  submitted.map((item) => {
    const storedItem = storedById.get(item.id);
    if (!storedItem) return item;
    return { id: item.id, layouts: overlaySubmittedLayouts(item.layouts, storedItem.layouts) };
  });

const getEffectiveSectionPlacements = (
  submitted: readonly SubmittedSection[],
  storedById: ReadonlyMap<string, SubmittedSection>,
): PlacedSection[] =>
  submitted.map((section) => {
    const storedSection = storedById.get(section.id);
    if (section.kind !== "container" || storedSection?.kind !== "container") return section;
    return { ...section, layouts: overlaySubmittedLayouts(section.layouts, storedSection.layouts) };
  });

const getDeckMemberIds = (
  boardItems: readonly { id: string; layouts: readonly { sectionId: string }[] }[],
  sectionId: string,
) => [
  ...new Set(
    boardItems.filter((item) => item.layouts.some((layout) => layout.sectionId === sectionId)).map(({ id }) => id),
  ),
];

const getDeckCardOfItem = (
  section: { id: string; kind: string; options: string | null },
  boardItems: readonly PlacedItem[],
  itemId: string,
) => {
  if (section.kind !== "container" || !section.options) return null;
  const parsed = containerSectionOptionsSchema.safeParse(superjson.parse(section.options));
  const deck = parsed.success ? parsed.data.smart : undefined;
  if (!deck?.enabled || deck.states.length === 0) return null;
  const cards = resolveDeckCards(deck.states, getDeckMemberIds(boardItems, section.id));
  const index = cards.findIndex(({ itemIds }) => itemIds.includes(itemId));
  return { itemIds: cards[index]?.itemIds ?? [], holdsContainers: index === 0 };
};
