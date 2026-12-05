import { getContainerDeck, updateContainerDeck } from "@homarr/boards/deck";

import type { Board } from "~/app/[locale]/boards/_types";
import { getFirstEmptyPosition } from "./empty-position";
import { getSectionElements } from "./section-elements";

const overlaps = (
  a: { xOffset: number; yOffset: number; width: number; height: number },
  b: { xOffset: number; yOffset: number; width: number; height: number },
) =>
  a.xOffset < b.xOffset + b.width &&
  a.xOffset + a.width > b.xOffset &&
  a.yOffset < b.yOffset + b.height &&
  a.yOffset + a.height > b.yOffset;

export const assignDeckCard = (
  board: Board,
  sectionId: string,
  cardId: string,
  itemIds: readonly string[],
  placedLayoutIds: ReadonlySet<string>,
): Board | null => {
  const assigned = updateContainerDeck(board, sectionId, { type: "assign", cardId, itemIds });
  if (assigned === board) return null;
  const card = getContainerDeck(assigned, sectionId)?.cards.find(({ id }) => id === cardId);
  const container = assigned.sections.find((section) => section.id === sectionId);
  if (!card || container?.kind !== "container") return null;

  let next = assigned;
  for (const itemId of itemIds) {
    const item = next.items.find(({ id }) => id === itemId);
    if (!item) return null;
    const layouts: typeof item.layouts = [];
    for (const layout of item.layouts) {
      const containerLayout = container.layouts.find(({ layoutId }) => layoutId === layout.layoutId);
      if (layout.sectionId !== sectionId || placedLayoutIds.has(layout.layoutId) || !containerLayout) {
        layouts.push(layout);
        continue;
      }
      const elements = getSectionElements(next, {
        sectionId,
        layoutId: layout.layoutId,
        card: { itemIds: card.itemIds.filter((id) => id !== itemId), holdsContainers: card.holdsContainers },
      });
      const width = Math.min(layout.width, containerLayout.width);
      const fitsInPlace =
        layout.xOffset + width <= containerLayout.width &&
        layout.yOffset + layout.height <= containerLayout.height &&
        !elements.some((element) => overlaps(element, { ...layout, width }));
      const spot = fitsInPlace
        ? { xOffset: layout.xOffset, yOffset: layout.yOffset }
        : getFirstEmptyPosition(elements, containerLayout.width, containerLayout.height, {
            width,
            height: layout.height,
          });
      if (!spot) return null;
      layouts.push({ ...layout, ...spot, width });
    }
    next = {
      ...next,
      items: next.items.map((candidate) => (candidate.id === itemId ? { ...candidate, layouts } : candidate)),
    };
  }
  return next;
};
