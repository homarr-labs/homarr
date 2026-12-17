import { getContainerDeck, updateContainerDeck } from "@homarr/boards/deck";
import { boardGridCoordinateLimit } from "@homarr/validation/shared";

import type { Board, ContainerSection } from "~/app/[locale]/boards/_types";
import { getFirstEmptyPosition } from "./empty-position";
import type { DeckCardScope } from "./section-elements";
import { getSectionElements } from "./section-elements";

interface Rect {
  xOffset: number;
  yOffset: number;
  width: number;
  height: number;
}

interface Mover {
  id: string;
  rect: Rect;
}

const overlaps = (a: Rect, b: Rect) =>
  a.xOffset < b.xOffset + b.width &&
  a.xOffset + a.width > b.xOffset &&
  a.yOffset < b.yOffset + b.height &&
  a.yOffset + a.height > b.yOffset;

export const getDeckRowLimit = (container: ContainerSection, containerLayout: { height: number }) => {
  if (container.options.scrollable) return boardGridCoordinateLimit;
  return containerLayout.height;
};

export const getPlacementKey = (layoutId: string, itemId: string) => JSON.stringify([layoutId, itemId]);

const packMovers = (
  fixed: readonly Rect[],
  movers: readonly Mover[],
  area: Rect,
  keepPositions: boolean,
  fitsRows: (rect: Rect) => boolean,
) => {
  const occupied = [...fixed];
  const positions = new Map<string, Rect>();
  let ordered = movers;
  if (!keepPositions) ordered = movers.toSorted((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height);
  for (const { id, rect } of ordered) {
    const width = Math.min(rect.width, area.width);
    const candidate = { ...rect, width };
    const fitsInPlace =
      keepPositions &&
      candidate.xOffset + width <= area.width &&
      fitsRows(candidate) &&
      !occupied.some((element) => overlaps(element, candidate));
    let spot: Rect | undefined = candidate;
    if (!fitsInPlace) {
      const position = getFirstEmptyPosition(occupied, area.width, area.height, { width, height: rect.height });
      spot = position && { ...rect, ...position, width };
    }
    if (!spot) return null;
    occupied.push(spot);
    positions.set(id, spot);
  }
  return positions;
};

const getBottom = ({ yOffset, height }: Rect) => yOffset + height;

interface AssignDeckCardOptions {
  boundByContent?: boolean;
}

export const assignDeckCard = (
  board: Board,
  sectionId: string,
  cardId: string,
  itemIds: readonly string[],
  placed: ReadonlySet<string>,
  { boundByContent = false }: AssignDeckCardOptions = {},
): Board | null => {
  const assigned = updateContainerDeck(board, sectionId, { type: "assign", cardId, itemIds });
  if (assigned === board) return null;
  const card = getContainerDeck(assigned, sectionId)?.cards.find(({ id }) => id === cardId);
  if (!card) return null;
  return packContainerItems(assigned, sectionId, itemIds, { card, placed, boundByContent });
};

interface PackContainerItemsOptions extends AssignDeckCardOptions {
  card?: DeckCardScope;
  placed?: ReadonlySet<string>;
}

export const packContainerItems = (
  assigned: Board,
  sectionId: string,
  itemIds: readonly string[],
  { card, placed, boundByContent = false }: PackContainerItemsOptions,
): Board | null => {
  const container = assigned.sections.find((section) => section.id === sectionId);
  if (container?.kind !== "container") return null;

  const positions = new Map<string, Rect>();
  for (const containerLayout of container.layouts) {
    const { layoutId } = containerLayout;
    const movers: Mover[] = [];
    for (const itemId of itemIds) {
      const layout = assigned.items
        .find(({ id }) => id === itemId)
        ?.layouts.find((entry) => entry.layoutId === layoutId);
      if (!layout || layout.sectionId !== sectionId || placed?.has(getPlacementKey(layoutId, itemId))) continue;
      movers.push({ id: itemId, rect: layout });
    }
    if (movers.length === 0) continue;
    const moverIds = new Set(movers.map(({ id }) => id));
    const fixed = getSectionElements(assigned, { sectionId, layoutId, card }).filter(
      (entry) => entry.kind === "container" || !moverIds.has(entry.id),
    );
    let height = getDeckRowLimit(container, containerLayout);
    if (boundByContent) {
      const contentHeight = Math.max(height, ...fixed.map(getBottom), ...movers.map(({ rect }) => getBottom(rect)));
      height = Math.min(boardGridCoordinateLimit, contentHeight);
    }
    const area = { xOffset: 0, yOffset: 0, width: containerLayout.width, height };
    let fitsRows = (rect: Rect) => getBottom(rect) <= area.height;
    if (boundByContent) {
      fitsRows = (rect) => rect.yOffset <= boardGridCoordinateLimit && rect.height <= boardGridCoordinateLimit;
    }
    const packed = packMovers(fixed, movers, area, true, fitsRows) ?? packMovers(fixed, movers, area, false, fitsRows);
    if (!packed) return null;
    for (const [itemId, rect] of packed) positions.set(getPlacementKey(layoutId, itemId), rect);
  }

  return {
    ...assigned,
    items: assigned.items.map((item) => {
      if (!itemIds.includes(item.id)) return item;
      return {
        ...item,
        layouts: item.layouts.map((layout) => {
          const rect = positions.get(getPlacementKey(layout.layoutId, item.id));
          if (!rect) return layout;
          return { ...layout, xOffset: rect.xOffset, yOffset: rect.yOffset, width: rect.width };
        }),
      };
    }),
  };
};
