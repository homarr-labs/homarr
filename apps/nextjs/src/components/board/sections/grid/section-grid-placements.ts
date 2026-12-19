import { getContainerDeck } from "@homarr/boards/deck";
import { getLayoutRowCount } from "@homarr/boards/grid";
import { getBoardLayoutData, getContainerMinimumSizes } from "@homarr/boards/layout-data";
import { getBoardLaneColumnCount, getRootSectionLane } from "@homarr/definitions";
import { boardGridCoordinateLimit } from "@homarr/validation/shared";

import type { Board, ContainerSection, ContainerSectionLayout } from "~/app/[locale]/boards/_types";
import { getCollapsedDisplayLayout } from "~/components/board/layout/reflow";
import type { SectionGridPlacement } from "./use-grid-layout-actions";

export const getSectionGridPlacements = (
  board: Board,
  layoutId: string,
  sectionId: string,
  cardId?: string,
): SectionGridPlacement[] => {
  const data = getBoardLayoutData(board, layoutId);
  const card =
    cardId === undefined ? undefined : getContainerDeck(board, sectionId)?.cards.find(({ id }) => id === cardId);
  const items = (data.itemsBySectionId.get(sectionId) ?? []).filter((item) => !card || card.itemIds.includes(item.id));
  const innerSections = card && !card.holdsContainers ? [] : (data.innerSectionsByParentId.get(sectionId) ?? []);
  return [...items, ...innerSections].map((entry) => ({
    id: entry.id,
    type: entry.type,
    x: entry.xOffset,
    y: entry.yOffset,
    w: entry.width,
    h: entry.height,
  }));
};

export const getDeckCardPlacementArea = (
  board: Board,
  container: ContainerSection,
  { layoutId, width: columns, height }: ContainerSectionLayout,
  cardId: string,
  activeLayoutId = layoutId,
) => {
  const occupied = getSectionGridPlacements(board, layoutId, container.id, cardId);
  if (occupied.some((entry) => entry.type === "section")) {
    const minimums = getContainerMinimumSizes(board, layoutId);
    const expanded = occupied.map((entry) => {
      if (entry.type !== "section") return entry;
      return { ...entry, h: Math.max(entry.h, minimums.get(entry.id)?.height ?? 1) };
    });
    const displayed = getCollapsedDisplayLayout(expanded, { columnCount: columns, collapsedItemIds: new Set() });
    for (const [index, entry] of displayed.entries()) {
      const saved = occupied[index];
      if (saved && (entry.y !== saved.y || entry.h !== saved.h)) occupied.push(entry);
    }
  }

  let rows = boardGridCoordinateLimit;
  if (!container.options.scrollable && layoutId === activeLayoutId) {
    const contentHeight = getContainerMinimumSizes(board, layoutId).get(container.id)?.height ?? 1;
    rows = Math.min(boardGridCoordinateLimit, Math.max(height, contentHeight, getLayoutRowCount(occupied)));
  }
  return { occupied, columns, rows };
};

export const getSectionGridColumnCount = (board: Board, layoutId: string, sectionId: string): number | null => {
  const section = getBoardLayoutData(board, layoutId).sectionsById.get(sectionId);
  if (!section) return null;
  if (section.kind === "container") {
    return section.layouts.find((layout) => layout.layoutId === layoutId)?.width ?? null;
  }

  const layout = board.layouts.find((candidate) => candidate.id === layoutId);
  return layout ? getBoardLaneColumnCount(layout, getRootSectionLane(section.xOffset)) : null;
};
