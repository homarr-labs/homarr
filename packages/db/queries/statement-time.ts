import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { PoolClient } from "pg";

import type { HomarrDatabase, HomarrDatabasePostgresql } from "../driver";

type Connection = HomarrDatabase | HomarrDatabasePostgresql;
type PooledConnection = HomarrDatabase | (HomarrDatabasePostgresql & { $client: Pool });

const lookupTimeoutMs = 500;
const statementTimePools = new WeakMap<Pool, Pool>();

const getStatementTimePool = (source: Pool) => {
  const existing = statementTimePools.get(source);
  if (existing) return existing;

  const pool = new Pool({
    ...source.options,
    password: source.options.password,
    max: 1,
    connectionTimeoutMillis: lookupTimeoutMs,
    allowExitOnIdle: true,
  });
  pool.on("error", () => undefined);
  statementTimePools.set(source, pool);
  return pool;
};

export const statementTimeMs = (db: Connection) => {
  if ("execute" in db) return sql<number>`extract(epoch from statement_timestamp())::double precision * 1000`;
  return sql<number>`unixepoch('subsec') * 1000`;
};

export const getStatementTimeMsAsync = async (db: PooledConnection, signal: AbortSignal) => {
  signal.throwIfAborted();
  const query = sql`select ${statementTimeMs(db)} as ms`;
  if (!("execute" in db)) return db.get<{ ms: number }>(query)?.ms;

  const pool = getStatementTimePool(db.$client);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(lookupTimeoutMs)]);
  const interrupted = Promise.withResolvers<undefined>();
  const cancel = () => interrupted.resolve(undefined);
  deadline.addEventListener("abort", cancel, { once: true });

  let client: PoolClient | undefined;
  const lookupAsync = async () => {
    const acquired = await pool.connect();
    if (deadline.aborted) {
      acquired.release();
      return undefined;
    }
    client = acquired;
    client.on("error", interrupted.reject);
    return (await drizzle(client).execute<{ ms: number }>(query)).rows[0]?.ms;
  };

  let ms: number | undefined;
  try {
    ms = await Promise.race([lookupAsync(), interrupted.promise]);
    return ms;
  } finally {
    deadline.removeEventListener("abort", cancel);
    client?.off("error", interrupted.reject);
    client?.release(ms === undefined);
  }
};
