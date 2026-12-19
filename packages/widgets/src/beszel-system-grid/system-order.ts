import type { BeszelSystemStatus } from "../beszel/_shared/types";

/** A system entry in the manual sort order option, keyed like the grid card row keys. */
export interface BeszelSystemOrderItem {
  rowKey: string;
  name: string;
  status: BeszelSystemStatus;
  integrationName: string;
}

type BeszelOrderSource = readonly {
  integrationId: string;
  integrationName: string;
  systems: readonly { id: string; name: string; status: BeszelSystemStatus }[];
}[];

/**
 * Flattens getSystems results into order items with integration-qualified keys
 * (`integrationId:systemId`, matching the grid card row keys), in automatic order.
 */
export const flattenBeszelOrderSystems = (results: BeszelOrderSource): BeszelSystemOrderItem[] =>
  results
    .flatMap((result) =>
      result.systems.map((system) => ({
        rowKey: `${result.integrationId}:${system.id}`,
        name: system.name,
        status: system.status,
        integrationName: result.integrationName,
      })),
    )
    .toSorted((a, b) => a.name.localeCompare(b.name));

/**
 * Orders systems for display: systems present in `order` come first in that order;
 * systems not listed keep their relative (automatic) order after them. An empty or
 * missing order means automatic ordering. Stale order entries are ignored.
 */
export const applyBeszelSystemOrder = <T extends { rowKey: string }>(
  systems: readonly T[],
  order: readonly string[] | null | undefined,
): T[] => {
  if (!order || order.length === 0) return [...systems];
  const rank = new Map(order.map((rowKey, index) => [rowKey, index]));
  return [...systems].toSorted((a, b) => {
    const rankA = rank.get(a.rowKey);
    const rankB = rank.get(b.rowKey);
    if (rankA === undefined) return rankB === undefined ? 0 : 1;
    if (rankB === undefined) return -1;
    return rankA - rankB;
  });
};
