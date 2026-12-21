import { COLLAPSED_SECTION_ROW_COUNT } from "./constants";
import { doGridPlacementsOverlap, resolvePinnedGridCollisions } from "@homarr/boards/grid";

import { normalizeGridPlacement } from "./geometry";
import type { GridPlacement } from "./types";

interface ReflowOptions {
  columnCount: number;
  /**
   * A pinned item keeps its requested x/y while every other item compacts
   * around it. Use this for the item currently being moved or resized.
   */
  pinnedItemId?: string;
}

interface CollapsedLayoutOptions {
  columnCount: number;
  collapsedItemIds: ReadonlySet<string>;
  collapsedRowCount?: number;
  collapsedRowCountById?: ReadonlyMap<string, number>;
}

export { doGridPlacementsOverlap };

/**
 * Resolves overlaps and vertically compacts items. Ordering is based on the
 * persisted position and stable id, so the result does not depend on React or
 * database array order.
 */
export const reflowVerticalLayout = <TPlacement extends GridPlacement>(
  placements: readonly TPlacement[],
  { columnCount, pinnedItemId }: ReflowOptions,
): TPlacement[] => {
  assertUniqueIds(placements);

  const normalized = placements.map((placement) => normalizeGridPlacement(placement, columnCount));
  const pinned = pinnedItemId ? normalized.find((placement) => placement.id === pinnedItemId) : undefined;

  if (pinnedItemId && !pinned) {
    throw new Error(`Pinned grid item "${pinnedItemId}" does not exist`);
  }

  const placed: TPlacement[] = pinned ? [pinned] : [];
  const candidates = normalized.filter((placement) => placement.id !== pinnedItemId).toSorted(comparePlacements);

  for (const candidate of candidates) {
    placed.push({
      ...candidate,
      y: findFirstAvailableRow(candidate, placed),
    });
  }

  const byId = new Map(placed.map((placement) => [placement.id, placement]));
  return normalized.map((placement) => getRequiredPlacement(byId, placement.id));
};

/**
 * Produces the view-only layout after inline containers are collapsed. Only
 * display geometry changes; callers retain the persisted expanded height.
 */
export const getCollapsedDisplayLayout = <TPlacement extends GridPlacement>(
  placements: readonly TPlacement[],
  {
    columnCount,
    collapsedItemIds,
    collapsedRowCount = COLLAPSED_SECTION_ROW_COUNT,
    collapsedRowCountById,
  }: CollapsedLayoutOptions,
): TPlacement[] => {
  if (!Number.isFinite(collapsedRowCount) || collapsedRowCount <= 0) {
    throw new RangeError("collapsedRowCount must be positive and finite");
  }

  const normalized = placements.map((placement) => normalizeGridPlacement(placement, columnCount));
  const displayPlacements = normalized.map((placement) => {
    if (!collapsedItemIds.has(placement.id)) return placement;
    const height = collapsedRowCountById?.get(placement.id) ?? collapsedRowCount;
    if (!Number.isFinite(height) || height < 0) {
      throw new RangeError("collapsed row counts must be zero or positive and finite");
    }
    return { ...placement, h: height };
  });

  return reflowCollapsedDisplayLayout(normalized, displayPlacements, collapsedItemIds);
};

/**
 * Inverse of `getCollapsedDisplayLayout` for an item that is being moved among
 * saved `placements`: the saved row whose resulting position is displayed
 * closest to `displayRow`. Each candidate row is resolved like a move, so
 * neighbours that hold the item back count. Between two displayed rows a tie
 * goes to the lower one, like rounding; saved rows that are displayed alike
 * keep the first, which leaves no hidden gap above the item.
 */
export const getSavedRowForCollapsedDisplayRow = <TPlacement extends GridPlacement>(
  placements: readonly TPlacement[],
  options: CollapsedLayoutOptions,
  item: TPlacement,
  displayRow: number,
) => {
  const neighbours = placements.filter((placement) => placement.id !== item.id);
  const collapsedPlacements = neighbours.filter(
    (placement) => options.collapsedItemIds.has(placement.id) && doGridPlacementsOverlapHorizontally(item, placement),
  );
  const hiddenRowCount = collapsedPlacements.reduce((sum, placement) => sum + placement.h, 0);
  const firstRow = Math.max(0, Math.floor(displayRow));
  let savedRow = firstRow;
  let closestDistance = Number.POSITIVE_INFINITY;
  let closestDisplayRow = Number.NEGATIVE_INFINITY;
  for (let row = firstRow; row <= firstRow + hiddenRowCount + 1; row += 1) {
    // A row hidden inside a collapsed container is never a target of its own.
    if (collapsedPlacements.some((placement) => row > placement.y && row < placement.y + placement.h)) continue;
    const moved = { ...item, y: row };
    const resolved = resolvePinnedGridCollisions([...neighbours, moved], moved, options.columnCount);
    const savedPlacement = resolved.find((placement) => placement.id === item.id);
    const displayedPlacement = getCollapsedDisplayLayout(resolved, options).find(
      (placement) => placement.id === item.id,
    );
    if (!savedPlacement || !displayedPlacement) continue;
    const distance = Math.abs(displayedPlacement.y - displayRow);
    const isLowerDisplayRow = displayedPlacement.y > closestDisplayRow;
    if (distance < closestDistance || (distance === closestDistance && isLowerDisplayRow)) {
      savedRow = savedPlacement.y;
      closestDistance = distance;
      closestDisplayRow = displayedPlacement.y;
    }
  }
  return savedRow;
};

/**
 * Applies the requested placement and pins it while neighbors compact into
 * free space or move down. This is the deterministic fallback used by
 * keyboard/numeric editing and can also validate a drag library result.
 */
export const placeGridItem = <TPlacement extends GridPlacement>(
  placements: readonly TPlacement[],
  nextPlacement: TPlacement,
  columnCount: number,
) => {
  if (!placements.some((placement) => placement.id === nextPlacement.id)) {
    throw new Error(`Grid item "${nextPlacement.id}" does not exist`);
  }

  return reflowVerticalLayout(
    placements.map((placement) => (placement.id === nextPlacement.id ? nextPlacement : placement)),
    {
      columnCount,
      pinnedItemId: nextPlacement.id,
    },
  );
};

export const sortGridPlacementsForReadingOrder = <TPlacement extends GridPlacement>(
  placements: readonly TPlacement[],
) => placements.toSorted(comparePlacements);

const findFirstAvailableRow = (candidate: GridPlacement, placed: readonly GridPlacement[]) => {
  let y = 0;
  for (;;) {
    const atRow = { ...candidate, y };
    const collisions = placed.filter((placement) => doGridPlacementsOverlap(atRow, placement));
    if (collisions.length === 0) return y;

    y = Math.max(...collisions.map((placement) => placement.y + placement.h));
  }
};

const reflowCollapsedDisplayLayout = <TPlacement extends GridPlacement>(
  expandedPlacements: readonly TPlacement[],
  displayPlacements: readonly TPlacement[],
  collapsedItemIds: ReadonlySet<string>,
): TPlacement[] => {
  assertUniqueIds(expandedPlacements);
  const displayById = new Map(displayPlacements.map((placement) => [placement.id, placement]));
  const collapsedPlacements = expandedPlacements.filter((placement) => collapsedItemIds.has(placement.id));
  const placed: TPlacement[] = [];

  for (const expandedPlacement of expandedPlacements.toSorted(comparePlacements)) {
    const candidate = getRequiredPlacement(displayById, expandedPlacement.id);
    const verticalShift = getCollapsedVerticalShift(expandedPlacement, collapsedPlacements, displayById);
    placed.push({
      ...candidate,
      y: findFirstAvailableRowAtOrAfter(candidate, placed, Math.max(0, candidate.y - verticalShift)),
    });
  }

  const byId = new Map(placed.map((placement) => [placement.id, placement]));
  return displayPlacements.map((placement) => getRequiredPlacement(byId, placement.id));
};

const getCollapsedVerticalShift = (
  candidate: GridPlacement,
  collapsedPlacements: readonly GridPlacement[],
  displayById: ReadonlyMap<string, GridPlacement>,
) => {
  const removedIntervals = collapsedPlacements
    .filter(
      (collapsed) =>
        collapsed.id !== candidate.id &&
        collapsed.y < candidate.y &&
        doGridPlacementsOverlapHorizontally(candidate, collapsed),
    )
    .map((collapsed) => ({
      start: collapsed.y + getRequiredPlacement(displayById, collapsed.id).h,
      // A container can outgrow its saved footprint and overlap this neighbour.
      // Only remove the collapsed space above the neighbour's saved row.
      end: Math.min(collapsed.y + collapsed.h, candidate.y),
    }))
    .toSorted((first, second) => first.start - second.start || first.end - second.end);

  let shift = 0;
  let intervalEnd = Number.NEGATIVE_INFINITY;
  for (const interval of removedIntervals) {
    const start = Math.max(interval.start, intervalEnd);
    if (interval.end > start) shift += interval.end - start;
    intervalEnd = Math.max(intervalEnd, interval.end);
  }
  return shift;
};

const doGridPlacementsOverlapHorizontally = (first: GridPlacement, second: GridPlacement) =>
  first.x < second.x + second.w && first.x + first.w > second.x;

const findFirstAvailableRowAtOrAfter = (
  candidate: GridPlacement,
  placed: readonly GridPlacement[],
  minimumRow: number,
) => {
  let y = minimumRow;
  for (;;) {
    const atRow = { ...candidate, y };
    const collisions = placed.filter((placement) => doGridPlacementsOverlap(atRow, placement));
    if (collisions.length === 0) return y;

    y = Math.max(...collisions.map((placement) => placement.y + placement.h));
  }
};

const comparePlacements = (first: GridPlacement, second: GridPlacement) =>
  first.y - second.y || first.x - second.x || (first.id === second.id ? 0 : first.id < second.id ? -1 : 1);

const assertUniqueIds = (placements: readonly GridPlacement[]) => {
  const ids = new Set<string>();
  for (const placement of placements) {
    if (ids.has(placement.id)) throw new Error(`Duplicate grid item id "${placement.id}"`);
    ids.add(placement.id);
  }
};

const getRequiredPlacement = <TPlacement extends GridPlacement>(
  placements: ReadonlyMap<string, TPlacement>,
  id: string,
) => {
  const placement = placements.get(id);
  if (!placement) throw new Error(`Grid item "${id}" was lost during layout`);

  return placement;
};
