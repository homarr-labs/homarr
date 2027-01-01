import { and, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { parse } from "superjson";

import type { HomarrDatabase, HomarrDatabasePostgresql } from "../driver";
import { apps, boards } from "../schema";
import type { itemLayouts, layouts, sectionLayouts, sections } from "../schema";

export interface BoardWithLayoutPositions {
  id: string;
  layouts: (typeof layouts.$inferSelect)[];
  items: { id: string; kind?: string; options?: string; layouts: (typeof itemLayouts.$inferSelect)[] }[];
  sections: (typeof sections.$inferSelect & { layouts: (typeof sectionLayouts.$inferSelect)[] })[];
}

export const lockBoardAsync = async (transaction: HomarrDatabasePostgresql, boardId: string) => {
  await transaction.execute(sql`select ${boards.id} from ${boards} where ${eq(boards.id, boardId)} for update`);
};

type AppLink = Pick<typeof apps.$inferSelect, "dockerContainer" | "href">;

const getPlacedApps = (board: BoardWithLayoutPositions) => {
  const tiles = board.items.flatMap((item) => {
    if (item.kind !== "app" || !item.options) return [];
    try {
      const { appId, dockerContainer } = parse<{ appId?: unknown; dockerContainer?: { value?: unknown } }>(
        item.options,
      );
      if (typeof appId !== "string" || !appId) return [];
      return [{ appId, override: typeof dockerContainer?.value === "string" ? dockerContainer.value : undefined }];
    } catch {
      // Unreadable options cannot identify a duplicate. The tile still occupies its saved cells.
      return [];
    }
  });
  return {
    query: {
      where: inArray(apps.id, [...new Set(tiles.map((tile) => tile.appId))]),
      columns: { id: true, dockerContainer: true, href: true },
    } as const,
    links(rows: (AppLink & { id: string })[]) {
      const byId = new Map(rows.map((row) => [row.id, row]));
      return tiles.flatMap(({ appId, override }) => {
        const app = byId.get(appId);
        // The App widget can override the Docker link independently on each tile.
        return app ? [{ dockerContainer: override ?? app.dockerContainer, href: app.href }] : [];
      });
    },
  };
};

export const writeBoardPlacementsAsync = async (
  db: HomarrDatabase | HomarrDatabasePostgresql,
  boardId: string,
  prepare: (board: BoardWithLayoutPositions, linkedApps: AppLink[]) => SQL[],
  dockerImport?: { access: SQL },
) => {
  // Check access and read possible repeats after locking the destination, including across replicas.
  const query = {
    where: and(eq(boards.id, boardId), dockerImport?.access),
    columns: { id: true },
    with: {
      layouts: true,
      items: { columns: { id: true, kind: !!dockerImport, options: !!dockerImport }, with: { layouts: true } },
      sections: { with: { layouts: true } },
    },
  } as const;
  if ("execute" in db) {
    return await db.transaction(async (transaction) => {
      await lockBoardAsync(transaction, boardId);
      const board = await transaction.query.boards.findFirst(query);
      if (!board) return false;
      const placed = dockerImport && getPlacedApps(board);
      const linkedApps = placed ? placed.links(await transaction.query.apps.findMany(placed.query)) : [];
      for (const write of prepare(board, linkedApps)) await transaction.execute(write);
      return true;
    });
  }

  return db.transaction(
    (transaction) => {
      const board = transaction.query.boards.findFirst(query).sync();
      if (!board) return false;
      const placed = dockerImport && getPlacedApps(board);
      const linkedApps = placed ? placed.links(transaction.query.apps.findMany(placed.query).sync()) : [];
      for (const write of prepare(board, linkedApps)) transaction.run(write);
      return true;
    },
    { behavior: "immediate" },
  );
};
