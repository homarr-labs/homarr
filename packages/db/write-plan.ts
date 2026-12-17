import type { SQL } from "drizzle-orm";
import { DrizzleError } from "drizzle-orm";

import type { HomarrDatabase } from "./driver";
import { handleDiffrentDbDriverOperationsAsync } from "./transactions";

export function executeWritePlanAsync(db: HomarrDatabase, plan: readonly SQL[]): Promise<void>;
export function executeWritePlanAsync(
  db: HomarrDatabase,
  plan: readonly SQL[],
  guardReturningRow: SQL,
): Promise<boolean>;
export async function executeWritePlanAsync(
  db: HomarrDatabase,
  plan: readonly SQL[],
  guardReturningRow?: SQL,
): Promise<boolean | void> {
  const statements = [...plan];
  if (statements.length === 0 && !guardReturningRow) return;

  let applied = false;
  await handleDiffrentDbDriverOperationsAsync(db, {
    async handleAsync(connection) {
      await connection.transaction(async (transaction) => {
        if (guardReturningRow && !(await transaction.execute(guardReturningRow)).rowCount) return;

        for (const statement of statements) {
          await transaction.execute(statement);
        }
        applied = true;
      });
    },
    handleSync(connection) {
      connection.transaction((transaction) => {
        try {
          if (guardReturningRow && !transaction.get(guardReturningRow)) return;

          for (const statement of statements) {
            transaction.run(statement);
          }
          applied = true;
        } catch (error) {
          if (error instanceof DrizzleError && error.cause !== undefined) throw error.cause;
          throw error;
        }
      });
    },
  });
  if (guardReturningRow) return applied;
}
