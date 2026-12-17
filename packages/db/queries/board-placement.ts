import { eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import type { HomarrDatabase, HomarrDatabasePostgresql } from "../driver";
import { boards } from "../schema";
import type { itemLayouts, layouts, sectionLayouts, sections } from "../schema";

export interface BoardWithLayoutPositions {
  id: string;
  layouts: (typeof layouts.$inferSelect)[];
  items: { id: string; layouts: (typeof itemLayouts.$inferSelect)[] }[];
  sections: (typeof sections.$inferSelect & { layouts: (typeof sectionLayouts.$inferSelect)[] })[];
}

export const lockBoardAsync = async (transaction: HomarrDatabasePostgresql, boardId: string) => {
  await transaction.execute(sql`select ${boards.id} from ${boards} where ${eq(boards.id, boardId)} for update`);
};

export const writeBoardPlacementsAsync = async (
  db: HomarrDatabase | HomarrDatabasePostgresql,
  boardId: string,
  prepare: (board: BoardWithLayoutPositions) => SQL[],
) => {
  const query = {
    where: eq(boards.id, boardId),
    columns: { id: true },
    with: {
      layouts: true,
      items: { columns: { id: true }, with: { layouts: true } },
      sections: { with: { layouts: true } },
    },
  } as const;
  if ("execute" in db) {
    return await db.transaction(async (transaction) => {
      await lockBoardAsync(transaction, boardId);
      const board = await transaction.query.boards.findFirst(query);
      if (!board) return false;
      for (const write of prepare(board)) await transaction.execute(write);
      return true;
    });
  }

  return db.transaction(
    (transaction) => {
      const board = transaction.query.boards.findFirst(query).sync();
      if (!board) return false;
      for (const write of prepare(board)) transaction.run(write);
      return true;
    },
    { behavior: "immediate" },
  );
};
