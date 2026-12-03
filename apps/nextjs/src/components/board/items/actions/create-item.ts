import { getBoardLayouts } from "@homarr/boards/context";
import { getBoardTabs } from "@homarr/boards/tabs";
import { createId } from "@homarr/common";
import type { Modify } from "@homarr/common/types";
import { getRootSectionLane } from "@homarr/definitions";
import type { WidgetKind } from "@homarr/definitions";
import { widgetDefaultSizes } from "@homarr/definitions";
import { assignSmartContainerItems, getSmartContainerPlacementState } from "@homarr/validation/smart-container";
import type { BoardItemAdvancedOptions } from "@homarr/validation/shared";

import type { Board, ContainerSection, EmptySection, Item, ItemLayout } from "~/app/[locale]/boards/_types";
import { getBoardLaneColumnCount } from "~/components/board/layout";
import { getFirstEmptyPosition } from "./empty-position";
import { getSectionElements } from "./section-elements";

export interface CreateItemInput {
  id?: string;
  kind: WidgetKind;
  options?: Record<string, unknown>;
  integrationIds?: string[];
  targetSectionId?: string;
  containerTabId?: string;
  advancedOptions?: BoardItemAdvancedOptions;
  size?: { width: number; height: number };
  position?: { layoutId: string; x: number; y: number };
}

export class NoItemPlacementSpaceError extends Error {
  constructor() {
    super("Your board is full");
    this.name = "NoItemPlacementSpaceError";
  }
}

export const createItemCallback =
  ({
    id,
    kind,
    options = {},
    integrationIds = [],
    targetSectionId,
    containerTabId,
    advancedOptions,
    size,
    position,
  }: CreateItemInput) =>
  (previous: Board): Board => {
    const firstCanvasSection = getBoardTabs(previous).at(0);
    const requestedSection = targetSectionId
      ? previous.sections.find(
          (section): section is EmptySection | ContainerSection =>
            section.id === targetSectionId && (section.kind === "empty" || section.kind === "container"),
        )
      : undefined;
    let targetSection = requestedSection ?? firstCanvasSection;

    if (!targetSection) return previous;
    const tab = getSmartContainerPlacementState(targetSection, previous.items, containerTabId);
    if (containerTabId && !tab) return previous;

    let itemLayouts: ItemLayout[] = [];
    if (tab || targetSection.kind !== "container" || !targetSection.options.smart?.enabled) {
      itemLayouts = createItemLayouts(previous, targetSection, kind, size, position, tab?.itemIds);
    }
    if (containerTabId && itemLayouts.length === 0) return previous;
    if (itemLayouts.length === 0 && firstCanvasSection && targetSection.id !== firstCanvasSection.id) {
      targetSection = firstCanvasSection;
      itemLayouts = createItemLayouts(previous, targetSection, kind, size, position);
    }
    if (itemLayouts.length === 0) return previous;
    const widget = {
      id: id ?? createId(),
      kind,
      options,
      layouts: itemLayouts,
      integrationIds,
      advancedOptions: advancedOptions ?? { title: null, customCssClasses: [], borderColor: "" },
    } satisfies Modify<
      Item,
      {
        kind: WidgetKind;
      }
    >;

    let sections = previous.sections;
    if (tab) {
      const assigned = assignSmartContainerItems(targetSection, tab.id, [widget.id]);
      sections = sections.map((section) => (section.id === assigned.id ? assigned : section));
    }
    return { ...previous, items: previous.items.concat(widget), sections };
  };

/**
 * Whether createItemCallback would actually place an item of this kind,
 * so a caller that needs the result of a step before placement (for example persisting a
 * record server side, which it cannot easily undo) can check first instead of after.
 */
export const hasRoomForItem = (board: Board, kind: WidgetKind, size?: { width: number; height: number }): boolean => {
  try {
    return createItemCallback({ kind, size })(board) !== board;
  } catch {
    return false;
  }
};

const defaultItemSize = { width: 1, height: 1 };

const getWidgetItemSize = (kind: WidgetKind) => widgetDefaultSizes[kind] ?? defaultItemSize;

const createItemLayouts = (
  board: Board,
  currentSection: EmptySection | ContainerSection,
  kind: WidgetKind,
  requestedSize?: { width: number; height: number },
  position?: { layoutId: string; x: number; y: number },
  itemIds?: readonly string[],
): ItemLayout[] => {
  const layouts = getBoardLayouts(board);
  const itemSize = requestedSize ?? getWidgetItemSize(kind);

  return layouts.flatMap((layoutId) => {
    const boardLayout = board.layouts.find((layout) => layout.id === layoutId);
    const elements = getSectionElements(board, { sectionId: currentSection.id, layoutId, itemIds });
    const containerLayout =
      currentSection.kind === "container"
        ? currentSection.layouts.find((layout) => layout.layoutId === layoutId)
        : undefined;
    const lane = currentSection.kind === "empty" ? getRootSectionLane(currentSection.xOffset) : "main";
    if (currentSection.kind === "container" && !containerLayout) return [];
    const columnCount = containerLayout?.width ?? (boardLayout ? getBoardLaneColumnCount(boardLayout, lane) : 0);
    if (columnCount === 0) return [];
    const size = {
      width: Math.min(itemSize.width, columnCount),
      height: itemSize.height,
    };

    const requestedPosition =
      position?.layoutId === layoutId &&
      position.x + size.width <= columnCount &&
      !elements.some(
        (element) =>
          element.yOffset < position.y + size.height &&
          element.yOffset + element.height > position.y &&
          element.xOffset < position.x + size.width &&
          element.xOffset + element.width > position.x,
      )
        ? { xOffset: position.x, yOffset: position.y }
        : undefined;

    const emptyPosition =
      requestedPosition ??
      (boardLayout ? getFirstEmptyPosition(elements, columnCount, undefined, size) : { xOffset: 0, yOffset: 0 });

    if (!emptyPosition) {
      throw new NoItemPlacementSpaceError();
    }

    return [
      {
        width: size.width,
        height: size.height,
        ...emptyPosition,
        sectionId: currentSection.id,
        layoutId,
      },
    ];
  });
};
