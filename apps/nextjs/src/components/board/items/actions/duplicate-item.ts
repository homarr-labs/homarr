import { createId } from "@homarr/common";
import { getBoardTabs } from "@homarr/boards/tabs";
import { getRootSectionLane } from "@homarr/definitions";
import { assignSmartContainerItems, getSmartContainerPlacementState } from "@homarr/validation/smart-container";

import type { Board, ItemLayout, Section } from "~/app/[locale]/boards/_types";
import { getBoardLaneColumnCount } from "~/components/board/layout";
import { getFirstEmptyPosition } from "./empty-position";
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
    const id = createId();
    const tabBySection = new Map<string, string>();
    const clonedLayouts = clonedItem.layouts.map((layout) => {
      const { tabId, ...position } = getNextPosition(previous, layout, fallbackSectionId, itemToDuplicate.id);
      if (tabId) tabBySection.set(position.sectionId, tabId);
      return { ...layout, ...position };
    });
    const sections = previous.sections.map((section) => {
      const tabId = tabBySection.get(section.id);
      if (!tabId) return section;
      return assignSmartContainerItems(section, tabId, [id]);
    });

    return {
      ...previous,
      items: previous.items.concat({ ...clonedItem, id, layouts: clonedLayouts }),
      sections,
    };
  };

const getNextPosition = (
  board: Board,
  layout: ItemLayout,
  fallbackSectionId: string | undefined,
  itemId: string,
): { xOffset: number; yOffset: number; sectionId: string; tabId?: string } => {
  const currentSection = board.sections.find((section) => section.id === layout.sectionId);
  const smart = currentSection?.kind === "container" && currentSection.options.smart;
  const memberTab = smart && smart.states.find(({ itemIds }) => itemIds.includes(itemId));
  const tab =
    currentSection &&
    getSmartContainerPlacementState(currentSection, board.items, memberTab ? memberTab.id : undefined);
  if (currentSection && (!smart || !smart.enabled || tab)) {
    const emptySectionPosition = getEmptySectionPosition(board, layout, currentSection, tab?.itemIds);
    if (emptySectionPosition) {
      return {
        ...emptySectionPosition,
        sectionId: currentSection.id,
        tabId: tab?.id,
      };
    }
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
  itemIds?: readonly string[],
): { xOffset: number; yOffset: number } | undefined => {
  const boardLayout = board.layouts.find((candidate) => candidate.id === layout.layoutId);
  if (!boardLayout) return;

  const sectionElements = getSectionElements(board, { sectionId: section.id, layoutId: layout.layoutId, itemIds });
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

  return getFirstEmptyPosition(sectionElements, sectionLayout.width, sectionLayout.height, {
    width: layout.width,
    height: layout.height,
  });
};
