import { sql } from "drizzle-orm";

import type { HomarrDatabase, HomarrDatabasePostgresql } from "../driver";

type Connection = HomarrDatabase | HomarrDatabasePostgresql;

export const statementTimeMs = (db: Connection) => {
  if ("execute" in db) return sql<number>`extract(epoch from statement_timestamp())::double precision * 1000`;
  return sql<number>`unixepoch('subsec') * 1000`;
};

export const getStatementTimeMsAsync = async (db: Connection) => {
  const query = sql`select ${statementTimeMs(db)} as ms`;
  if ("execute" in db) return (await db.execute<{ ms: number }>(query)).rows[0]?.ms;
  return db.get<{ ms: number }>(query)?.ms;
};
