import { TRPCError } from "@trpc/server";
import { stringify } from "superjson";

import type { Database } from "@homarr/db";
import { and, eq, isNull } from "@homarr/db";
import { items } from "@homarr/db/schema";

export const updateStoredItemOptionsAsync = async (
  db: Database,
  item: typeof items.$inferSelect,
  options: Record<string, unknown>,
) => {
  const updated = await db
    .update(items)
    .set({ options: stringify(options) })
    .where(
      and(
        eq(items.boardId, item.boardId),
        eq(items.id, item.id),
        item.instanceId === null ? isNull(items.instanceId) : eq(items.instanceId, item.instanceId),
        eq(items.kind, item.kind),
        eq(items.options, item.options),
      ),
    )
    .returning({ id: items.id });
  if (updated.length === 0) {
    throw new TRPCError({ code: "CONFLICT", message: "Item changed while updating options; read it again" });
  }
};
