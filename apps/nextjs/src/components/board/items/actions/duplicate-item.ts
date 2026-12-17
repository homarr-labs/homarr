import { createId } from "@homarr/common";
import { getDeckCardOfEntry, resolveDeckPlacement, updateContainerDeck } from "@homarr/boards/deck";
import { getBoardTabs } from "@homarr/boards/tabs";
import { getRootSectionLane } from "@homarr/definitions";

import type { Board, ItemLayout, Section } from "~/app/[locale]/boards/_types";
import { getBoardLaneColumnCount } from "~/components/board/layout";
import { getDeckRowLimit } from "./assign-deck-card";
import { getFirstEmptyPosition } from "./empty-position";
import type { DeckCardScope } from "./section-elements";
import { getSectionElements } from "./section-elements";

export interface DuplicateItemInput {
  itemId: string;
  fallbackSectionId?: string;
}

export const duplicateItemCallback =
  ({ itemId, fallbackSectionId }: DuplicateItemInput) =>
  (previous: Board): Board => {
    const itemToDuplicate = previous.items.find((item) => item.id === itemId);
    if (!itemToDuplicate) return previous;

    const clonedItem = structuredClone(itemToDuplicate);
    delete clonedItem.instanceId;
    const id = createId();
    const cardBySection = new Map<string, string>();
    const clonedLayouts: ItemLayout[] = [];
    for (const layout of clonedItem.layouts) {
      const placement = getNextPosition(previous, layout, fallbackSectionId, itemId);
      if (!placement) return previous;
      const { cardId, ...position } = placement;
      if (cardId) cardBySection.set(position.sectionId, cardId);
      clonedLayouts.push({ ...layout, ...position });
    }

    let next: Board = { ...previous, items: previous.items.concat({ ...clonedItem, id, layouts: clonedLayouts }) };
    for (const [sectionId, cardId] of cardBySection) {
      const assigned = updateContainerDeck(next, sectionId, { type: "assign", cardId, itemIds: [id] });
      if (assigned === next) return previous;
      next = assigned;
    }
    return next;
  };

const getNextPosition = (
  board: Board,
  layout: ItemLayout,
  fallbackSectionId: string | undefined,
  itemId: string,
): { xOffset: number; yOffset: number; sectionId: string; cardId?: string } | null => {
  const currentSection = board.sections.find((section) => section.id === layout.sectionId);
  if (currentSection) {
    const sourceCard = getDeckCardOfEntry(board, currentSection.id, { id: itemId, type: "item" });
    const placement = resolveDeckPlacement(board, { sectionId: currentSection.id, cardId: sourceCard?.id });
    if (placement.status === "rejected") return null;
    const card = placement.status === "card" ? placement : undefined;
    const emptySectionPosition = getEmptySectionPosition(board, layout, currentSection, card);
    if (emptySectionPosition) {
      return {
        ...emptySectionPosition,
        sectionId: currentSection.id,
        cardId: card?.cardId,
      };
    }
    if (card) return null;
  }

  const tabs = getBoardTabs(board);
  const firstSection = tabs.find((tab) => tab.id === fallbackSectionId) ?? tabs.at(0);

  if (!firstSection) {
    throw new Error("Your board is full. reason='no first section'");
  }

  const emptySectionPosition = getEmptySectionPosition(board, layout, firstSection);

  if (!emptySectionPosition) {
    throw new Error("Your board is full. reason='no empty positions'");
  }

  return {
    ...emptySectionPosition,
    sectionId: firstSection.id,
  };
};

const getEmptySectionPosition = (
  board: Board,
  layout: ItemLayout,
  section: Section,
  card?: DeckCardScope,
): { xOffset: number; yOffset: number } | undefined => {
  const boardLayout = board.layouts.find((candidate) => candidate.id === layout.layoutId);
  if (!boardLayout) return;

  const sectionElements = getSectionElements(board, {
    sectionId: section.id,
    layoutId: layout.layoutId,
    card,
  });
  if (section.kind === "empty") {
    const columnCount = getBoardLaneColumnCount(boardLayout, getRootSectionLane(section.xOffset));

    const size = {
      width: layout.width,
      height: layout.height,
    };
    return getFirstEmptyPosition(sectionElements, columnCount, undefined, size);
  }

  const sectionLayout = section.layouts.find((candidate) => candidate.layoutId === layout.layoutId);
  if (!sectionLayout) return;

  const rowCount = card ? getDeckRowLimit(section, sectionLayout) : sectionLayout.height;
  return getFirstEmptyPosition(sectionElements, sectionLayout.width, rowCount, {
    width: layout.width,
    height: layout.height,
  });
};
