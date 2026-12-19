import { getBoardLayouts } from "@homarr/boards/context";
import type { ItemDestination } from "@homarr/boards/deck";
import { resolveDeckPlacement, updateContainerDeck } from "@homarr/boards/deck";
import type { GridCoordinates } from "@homarr/boards/grid";
import { doGridPlacementsOverlap, findFreeGridSlot } from "@homarr/boards/grid";
import { getBoardTabs } from "@homarr/boards/tabs";
import { createId } from "@homarr/common";
import type { Modify } from "@homarr/common/types";
import { getRootSectionLane } from "@homarr/definitions";
import type { WidgetKind } from "@homarr/definitions";
import { widgetDefaultSizes } from "@homarr/definitions";
import type { BoardItemAdvancedOptions } from "@homarr/validation/shared";

import type { Board, ContainerSection, EmptySection, Item, ItemLayout } from "~/app/[locale]/boards/_types";
import { getBoardLaneColumnCount } from "~/components/board/layout";
import { getDeckCardPlacementArea } from "~/components/board/sections/grid/section-grid-placements";
import { getFirstEmptyPosition } from "./empty-position";
import { getSectionElements } from "./section-elements";

export interface CreateItemInput {
  id?: string;
  kind: WidgetKind;
  options?: Record<string, unknown>;
  integrationIds?: string[];
  destination?: ItemDestination;
  advancedOptions?: BoardItemAdvancedOptions;
  size?: { width: number; height: number };
  position?: { layoutId: string; x: number; y: number };
}

export const createItemCallback =
  ({ id, kind, options = {}, integrationIds = [], destination, advancedOptions, size, position }: CreateItemInput) =>
  (previous: Board): Board => {
    const firstCanvasSection = getBoardTabs(previous).at(0);
    const requestedSection = destination
      ? previous.sections.find(
          (section): section is EmptySection | ContainerSection =>
            section.id === destination.sectionId && (section.kind === "empty" || section.kind === "container"),
        )
      : undefined;
    if (destination?.cardId && !requestedSection) return previous;
    let targetSection = requestedSection ?? firstCanvasSection;

    if (!targetSection) return previous;
    const placement = resolveDeckPlacement(previous, { ...destination, sectionId: targetSection.id });
    if (placement.status === "rejected") return previous;
    if (placement.status === "card") {
      if (targetSection.kind !== "container") return previous;
      if (destination?.layoutId && position && position.layoutId !== destination.layoutId) return previous;
      const activeLayoutId = destination?.layoutId ?? position?.layoutId;
      const itemSize = size ?? getWidgetItemSize(kind);
      const cardLayouts = createCardItemLayouts(
        previous,
        targetSection,
        placement.cardId,
        itemSize,
        activeLayoutId,
        position,
      );
      if (!cardLayouts) return previous;
      if (activeLayoutId && !cardLayouts.some(({ layoutId }) => layoutId === activeLayoutId)) {
        return previous;
      }
      const widget = createWidget({ id, kind, options, integrationIds, advancedOptions }, cardLayouts);
      const next = { ...previous, items: previous.items.concat(widget) };
      const assigned = updateContainerDeck(next, targetSection.id, {
        type: "assign",
        cardId: placement.cardId,
        itemIds: [widget.id],
      });
      return assigned === next ? previous : assigned;
    }

    let itemLayouts = createItemLayouts(previous, targetSection, kind, size, position);
    if (itemLayouts.length === 0 && firstCanvasSection && targetSection.id !== firstCanvasSection.id) {
      targetSection = firstCanvasSection;
      itemLayouts = createItemLayouts(previous, targetSection, kind, size, position);
    }
    if (itemLayouts.length === 0) return previous;

    return {
      ...previous,
      items: previous.items.concat(createWidget({ id, kind, options, integrationIds, advancedOptions }, itemLayouts)),
    };
  };

const createWidget = (
  { id, kind, options = {}, integrationIds = [], advancedOptions }: Omit<CreateItemInput, "destination">,
  layouts: ItemLayout[],
) =>
  ({
    id: id ?? createId(),
    kind,
    options,
    layouts,
    integrationIds,
    advancedOptions: advancedOptions ?? { title: null, customCssClasses: [], borderColor: "" },
  }) satisfies Modify<Item, { kind: WidgetKind }>;

const createCardItemLayouts = (
  board: Board,
  container: ContainerSection,
  cardId: string,
  itemSize: { width: number; height: number },
  activeLayoutId?: string,
  position?: CreateItemInput["position"],
): ItemLayout[] | null => {
  const layouts: ItemLayout[] = [];
  for (const containerLayout of container.layouts) {
    const { layoutId } = containerLayout;
    const area = getDeckCardPlacementArea(board, container, containerLayout, cardId, activeLayoutId);
    const size = { w: Math.min(itemSize.width, area.columns), h: itemSize.height };
    let spot: GridCoordinates | null;
    if (position?.layoutId === layoutId) {
      const requested = { id: "", x: position.x, y: position.y, ...size };
      if (
        !Number.isInteger(requested.x) ||
        !Number.isInteger(requested.y) ||
        requested.x < 0 ||
        requested.y < 0 ||
        requested.x + size.w > area.columns ||
        requested.y + size.h > area.rows ||
        area.occupied.some((entry) => doGridPlacementsOverlap(entry, requested))
      ) {
        return null;
      }
      spot = requested;
    } else {
      spot = findFreeGridSlot(area.occupied, area, size);
    }
    if (!spot) return null;
    layouts.push({
      width: spot.w,
      height: spot.h,
      xOffset: spot.x,
      yOffset: spot.y,
      sectionId: container.id,
      layoutId,
    });
  }
  return layouts;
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
): ItemLayout[] => {
  const layouts = getBoardLayouts(board);
  const itemSize = requestedSize ?? getWidgetItemSize(kind);

  return layouts.flatMap((layoutId) => {
    const boardLayout = board.layouts.find((layout) => layout.id === layoutId);
    const elements = getSectionElements(board, { sectionId: currentSection.id, layoutId });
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
      throw new Error("Your board is full");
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
