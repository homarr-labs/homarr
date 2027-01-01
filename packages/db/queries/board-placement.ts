import { and, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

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

export const writeBoardPlacementsAsync = async (
  db: HomarrDatabase | HomarrDatabasePostgresql,
  boardId: string,
  prepare: (
    board: BoardWithLayoutPositions,
    linkedApps: Pick<typeof apps.$inferSelect, "id" | "dockerContainer" | "href">[],
  ) => SQL[],
  dockerImport?: { access: SQL; containers: string[] },
) => {
  // Check access and read possible repeats after locking the destination, including across replicas.
  const linkedAppsQuery = {
    where: inArray(apps.dockerContainer, dockerImport?.containers ?? []),
    columns: { id: true, dockerContainer: true, href: true },
  } as const;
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
      const linkedApps = dockerImport ? await transaction.query.apps.findMany(linkedAppsQuery) : [];
      for (const write of prepare(board, linkedApps)) await transaction.execute(write);
      return true;
    });
  }

  return db.transaction(
    (transaction) => {
      const board = transaction.query.boards.findFirst(query).sync();
      if (!board) return false;
      const linkedApps = dockerImport ? transaction.query.apps.findMany(linkedAppsQuery).sync() : [];
      for (const write of prepare(board, linkedApps)) transaction.run(write);
      return true;
    },
    { behavior: "immediate" },
  );
};
