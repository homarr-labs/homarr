"use client";

import type { CSSProperties, KeyboardEvent, RefObject } from "react";
import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Box, Center, Text } from "@mantine/core";
import combineClasses from "clsx";

import { useCurrentLayout, useRequiredBoard } from "@homarr/boards/context";
import { useEditMode } from "@homarr/boards/edit-mode";
import { isContainerDeck } from "@homarr/boards/deck";
import type { DeckCard } from "@homarr/boards/deck";
import { getContainerMinimumSizes } from "@homarr/boards/layout-data";
import { useI18n } from "@homarr/translation/client";

import type { ContainerSectionItem, Section } from "~/app/[locale]/boards/_types";
import {
  getCollapsedDisplayLayout,
  CONTAINER_HEADER_HEIGHT,
  getEditableCanvasAttributes,
  getGridRowCountForVisualHeight,
  getLayoutRowCount,
  getLogicalGridSize,
  getReadonlyCanvasAttributes,
  LOGICAL_GRID_PITCH,
} from "~/components/board/layout";
import { calculateBoardUiScale, useBoardCanvasScale } from "~/components/board/layout/scaled-board-canvas";
import { useGridEditorRuntimeStatus } from "./grid-editor-runtime";
import { createGridEntryElementStore, useGridEditorRegistry } from "./grid-editor-registry";
import type { SectionGridPlacement } from "./use-grid-layout-actions";
import { FitContentReportContext, getFitRowCount } from "../auto-expand/fit-to-content";
import { SectionContent } from "../content";
import {
  useAutoExpandedSectionIds,
  useAutoExpandTargetSectionIds,
  useCollapsedSectionIds,
  useExpandSectionsForEditing,
} from "../section-collapse";
import { SectionProvider } from "../section-context";
import { useSectionItems } from "../use-section-items";
import { useBoardGridPortalHost } from "./grid-portal-host";
import { CONTAINER_CARD_INSET, getContainerGridMetrics, getContainerGridMinimumHeights } from "./container-grid-sizing";
import { createGridRowProjection } from "./grid-row-projection";
import classes from "./section-grid.module.css";

const GridContentScaleContext = createContext(1);
const GridRowScaleContext = createContext(1);
const GridInsideCollapsedContainerContext = createContext(false);
const EMPTY_SECTION_ID_SET: ReadonlySet<string> = new Set();

const rendersContainerHeader = (container: ContainerSectionItem, autoExpandTargetSectionIds: ReadonlySet<string>) =>
  container.options.collapsible &&
  container.options.showLabel &&
  !(autoExpandTargetSectionIds.has(container.id) && container.options.autoExpand.inactiveDisplay === "hidden");

/** Rows a collapsed container takes: its header, the card inset above it and the gap below it. */
const getCollapsedHeaderRowCount = (canvasScale: number, topInset: number, rowsPerPixel: number) =>
  (CONTAINER_HEADER_HEIGHT * calculateBoardUiScale(canvasScale) * canvasScale + topInset + 10) * rowsPerPixel;

interface SectionGridProps {
  section: Exclude<Section, { kind: "container" }> | ContainerSectionItem;
  columnCount: number;
  requestedRowCount?: number;
  viewportRowCountOverride?: number;
  fittedViewportRowCount?: number;
  deckCard?: DeckCard;
  containerInlineInsetCount?: number;
  containerBlockInsetCount?: number;
  label: string;
  railPlacement?: "main" | "left" | "right";
  className?: string;
}

export const SectionGrid = ({
  section,
  columnCount,
  requestedRowCount = 0,
  viewportRowCountOverride,
  fittedViewportRowCount,
  deckCard,
  containerInlineInsetCount = 2,
  containerBlockInsetCount = 2,
  label,
  railPlacement = "main",
  className,
}: SectionGridProps) => {
  const [isEditMode] = useEditMode();
  const canvasScale = useBoardCanvasScale();
  const parentContentScale = useContext(GridContentScaleContext);
  const parentRowScale = useContext(GridRowScaleContext);
  const isInsideCollapsedContainer = useContext(GridInsideCollapsedContainerContext);
  const [collapsedRowsPerPixel, setCollapsedRowsPerPixel] = useState<number>();
  const editorRuntimeStatus = useGridEditorRuntimeStatus();
  const editorRegistry = useGridEditorRegistry();
  const editorHostRef = useRef<HTMLDivElement>(null);
  const [entryElementStore] = useState(createGridEntryElementStore);
  const board = useRequiredBoard();
  const currentLayoutId = useCurrentLayout();
  const { items: sectionItems, innerSections: sectionInnerSections } = useSectionItems(section.id);
  const items = useMemo(() => {
    if (!deckCard) return sectionItems;
    return sectionItems.filter((item) => deckCard.itemIds.includes(item.id));
  }, [deckCard, sectionItems]);
  const innerSections = useMemo(() => {
    if (!deckCard || deckCard.holdsContainers) return sectionInnerSections;
    return [];
  }, [deckCard, sectionInnerSections]);
  const autoExpandTargetSectionIds = useAutoExpandTargetSectionIds();
  const hasLabeledCollapsibleChildren = innerSections.some((child) =>
    rendersContainerHeader(child, autoExpandTargetSectionIds),
  );
  const hasFitContentChildren = innerSections.some(
    (inner) => inner.options.autoExpand.enabled && inner.options.autoExpand.fitToContent,
  );
  const { announce, integrations } = useBoardGridPortalHost();
  const collapsedSectionIds = useCollapsedSectionIds();
  const autoExpandedSectionIds = useAutoExpandedSectionIds();
  const expandSectionsForEditing = useExpandSectionsForEditing();
  const minimumBySectionId = useMemo(() => getContainerMinimumSizes(board, currentLayoutId), [board, currentLayoutId]);
  const minimumDisplayHeights = useMemo(
    () => getContainerGridMinimumHeights(board, currentLayoutId, canvasScale, collapsedSectionIds),
    [board, currentLayoutId, canvasScale, collapsedSectionIds],
  );

  const placements = useMemo(
    () =>
      getCollapsedDisplayLayout(
        [...items, ...innerSections].map((item): SectionGridPlacement => {
          const minimum = item.type === "section" ? minimumBySectionId.get(item.id) : undefined;
          const isNonScrollableContainer = item.type === "section" && !item.options.scrollable;
          const height = isNonScrollableContainer && minimum ? Math.max(item.height, minimum.height) : item.height;
          return {
            id: item.id,
            type: item.type,
            x: item.xOffset,
            y: item.yOffset,
            w: item.width,
            h: height,
            minW: minimum?.width,
            minH: minimum?.height,
          };
        }),
        { columnCount, collapsedItemIds: new Set() },
      ),
    [columnCount, innerSections, items, minimumBySectionId],
  );
  const collapsibleSectionIds = useMemo(
    () =>
      new Set(
        innerSections.filter((innerSection) => innerSection.options.collapsible).map((innerSection) => innerSection.id),
      ),
    [innerSections],
  );

  const directCollapsedIds = useMemo(
    () =>
      new Set(
        placements
          .filter(
            (placement) =>
              placement.type === "section" &&
              collapsedSectionIds.has(placement.id) &&
              collapsibleSectionIds.has(placement.id),
          )
          .map((placement) => placement.id),
      ),
    [collapsedSectionIds, collapsibleSectionIds, placements],
  );
  const hiddenInactiveIds = useMemo(() => {
    if (isEditMode) return EMPTY_SECTION_ID_SET;
    return new Set(
      innerSections
        .filter(
          (inner) =>
            autoExpandTargetSectionIds.has(inner.id) &&
            inner.options.autoExpand.inactiveDisplay === "hidden" &&
            !autoExpandedSectionIds.has(inner.id),
        )
        .map((inner) => inner.id),
    );
  }, [autoExpandTargetSectionIds, autoExpandedSectionIds, innerSections, isEditMode]);
  const fitSectionIds = useMemo(() => {
    if (isEditMode) return EMPTY_SECTION_ID_SET;
    return new Set(
      innerSections
        .filter(
          (inner) =>
            inner.options.autoExpand.enabled &&
            inner.options.autoExpand.fitToContent &&
            !isContainerDeck(inner) &&
            autoExpandedSectionIds.has(inner.id),
        )
        .map((inner) => inner.id),
    );
  }, [autoExpandedSectionIds, innerSections, isEditMode]);
  const [fitRowCountById, setFitRowCountById] = useState<ReadonlyMap<string, number>>(() => new Map());
  const fittedRowCountById = useMemo(
    () =>
      new Map(
        placements
          .filter(({ id }) => fitSectionIds.has(id) && fitRowCountById.has(id))
          .map(({ id, h }) => [id, Math.min(fitRowCountById.get(id) ?? h, h)]),
      ),
    [fitRowCountById, fitSectionIds, placements],
  );
  const reportFitContentSlack = useCallback(
    (sectionId: string, slackPx: number) => {
      const savedRowCount = placements.find((placement) => placement.id === sectionId)?.h;
      if (collapsedRowsPerPixel === undefined || savedRowCount === undefined || !fitSectionIds.has(sectionId)) return;
      setFitRowCountById((previous) => {
        const current = previous.get(sectionId) ?? savedRowCount;
        const next = getFitRowCount({ current, savedRowCount, slackPx, rowsPerPixel: collapsedRowsPerPixel });
        if (next === current) return previous;
        return new Map(previous).set(sectionId, next);
      });
    },
    [collapsedRowsPerPixel, fitSectionIds, placements],
  );
  const collapsedLayout = useMemo(() => {
    if (directCollapsedIds.size === 0 && hiddenInactiveIds.size === 0 && fittedRowCountById.size === 0) {
      return null;
    }

    const collapsedRowCountById = new Map<string, number>();
    if (collapsedRowsPerPixel !== undefined) {
      for (const child of innerSections) {
        if (!rendersContainerHeader(child, autoExpandTargetSectionIds)) continue;
        let topInset = CONTAINER_CARD_INSET;
        if (railPlacement !== "main" && child.yOffset === 0) topInset = 0;
        collapsedRowCountById.set(child.id, getCollapsedHeaderRowCount(canvasScale, topInset, collapsedRowsPerPixel));
      }
    }
    for (const id of hiddenInactiveIds) collapsedRowCountById.set(id, 0);
    for (const [id, rowCount] of fittedRowCountById) collapsedRowCountById.set(id, rowCount);
    return {
      columnCount,
      collapsedItemIds: new Set([...directCollapsedIds, ...hiddenInactiveIds, ...fittedRowCountById.keys()]),
      collapsedRowCountById,
    };
  }, [
    autoExpandTargetSectionIds,
    canvasScale,
    columnCount,
    directCollapsedIds,
    fittedRowCountById,
    hiddenInactiveIds,
    innerSections,
    collapsedRowsPerPixel,
    railPlacement,
  ]);
  const collapsedPlacements = useMemo(
    () => (collapsedLayout ? getCollapsedDisplayLayout(placements, collapsedLayout) : placements),
    [collapsedLayout, placements],
  );

  const displayHeights = useMemo(
    () =>
      new Map(
        innerSections
          .filter(
            (child) =>
              !directCollapsedIds.has(child.id) &&
              !hiddenInactiveIds.has(child.id) &&
              !fittedRowCountById.has(child.id),
          )
          .map((child) => [child.id, minimumDisplayHeights.get(child.id) ?? child.height]),
      ),
    [innerSections, minimumDisplayHeights, directCollapsedIds, hiddenInactiveIds, fittedRowCountById],
  );
  const rowProjection = useMemo(
    () => createGridRowProjection(collapsedPlacements, displayHeights),
    [collapsedPlacements, displayHeights],
  );
  const displayPlacements = rowProjection.placements;
  const displayPlacementById = useMemo(
    () => new Map(displayPlacements.map((placement) => [placement.id, placement])),
    [displayPlacements],
  );

  const placementById = useMemo(() => new Map(placements.map((placement) => [placement.id, placement])), [placements]);
  const displayedItems = useMemo(
    () => items.map((item) => withPlacement(item, placementById.get(item.id))),
    [items, placementById],
  );
  const displayedInnerSections = useMemo(
    () => innerSections.map((item) => withPlacement(item, placementById.get(item.id))),
    [innerSections, placementById],
  );
  const viewportRef = useRef<HTMLDivElement>(null);
  const isRail = railPlacement !== "main";
  const railLogicalHeight = useRailLogicalHeight(viewportRef, isRail, canvasScale);
  const minimumViewportRowCount = useMinimumViewportRowCount(section.kind === "empty" && isEditMode, canvasScale);
  const contentRowCount = Math.max(1, getLayoutRowCount(collapsedPlacements));
  const railViewportRowCount = getGridRowCountForVisualHeight(railLogicalHeight, 1);
  let rowCount = Math.max(contentRowCount, requestedRowCount, minimumViewportRowCount);
  if (isRail) {
    rowCount = Math.max(railViewportRowCount, contentRowCount);
  }
  if (isEditMode && section.kind !== "container") {
    rowCount = Math.max(rowCount, contentRowCount + 1);
  }
  // A scrollable container isn't forced to grow with its content - it scrolls internally instead
  // of expanding to fit every widget, so its viewport height is capped independently of rowCount.
  const isScrollableContainer = section.kind === "container" && section.options.scrollable;
  const parentScale = canvasScale * parentContentScale;
  const effectiveCanvasScale = Number.isFinite(parentScale) && parentScale > 0 ? parentScale : 1;
  const fullGridWidth = getLogicalGridSize(columnCount);
  let logicalWidth = fullGridWidth;
  let nestedHeaderInset = 0;
  let containerContentScale = 1;
  let rowScale = 1;
  let viewportHeight = getLogicalGridSize(rowProjection.getDisplayRow(rowCount));
  if (section.kind === "container") {
    const metrics = getContainerGridMetrics({
      section,
      innerSections: sectionInnerSections,
      canvasScale,
      parentContentScale,
      inlineInsetCount: containerInlineInsetCount,
      blockInsetCount: containerBlockInsetCount,
      collapsed: collapsedSectionIds.has(section.id),
      hasHeader: rendersContainerHeader(section, autoExpandTargetSectionIds),
    });
    logicalWidth = metrics.logicalWidth;
    containerContentScale = metrics.contentScale;
    nestedHeaderInset = metrics.nestedHeaderInset;
    const allocatedHeight =
      getLogicalGridSize(fittedViewportRowCount ?? viewportRowCountOverride ?? Math.max(requestedRowCount, 1)) *
      parentRowScale;
    viewportHeight = Math.max(1, allocatedHeight - metrics.overhead);
    if (fittedViewportRowCount === undefined && parentRowScale === 1 && !isScrollableContainer) {
      viewportHeight = Math.max(
        viewportHeight,
        getLogicalGridSize(rowProjection.getDisplayRow(rowCount)) * containerContentScale,
      );
    }
  } else if (isRail && railLogicalHeight > 0) {
    viewportHeight = railLogicalHeight;
    if (rowCount <= railViewportRowCount && innerSections.length === 0) {
      rowScale = viewportHeight / getLogicalGridSize(rowCount);
    }
  }
  const fullGridHeight = getLogicalGridSize(rowProjection.getDisplayRow(rowCount));
  if (section.kind === "container" && (fittedViewportRowCount !== undefined || parentRowScale !== 1)) {
    rowScale = Math.max(0.01, viewportHeight / (fullGridHeight * containerContentScale));
  }
  // The row limit applies to saved rows. Collapsed children make the displayed extent shorter than
  // their saved footprint and can end it on a fraction of a row, which a transaction rejects.
  const savedRowCount = Math.max(getLayoutRowCount(placements), requestedRowCount, 1);
  const maxRowCount = section.kind === "container" ? Math.max(Math.ceil(rowCount), savedRowCount) : null;
  const placementMaxRowCount = maxRowCount;
  const contentScale = parentContentScale * containerContentScale;
  const effectiveContentScale = effectiveCanvasScale * containerContentScale;
  // Compute the combined value in JS rather than a CSS calc() referencing the existing
  // --board-canvas-ui-scale: custom properties declared on the *same* element don't have a
  // sequential/temporal order the way normal variables do, so any calc() on this element that
  // both reads and writes --board-canvas-ui-scale (even indirectly, through another property)
  // is a circular reference - CSS invalidates the whole group rather than using "the old value",
  // silently breaking every icon/text/custom-CSS size that compensates off it for descendants.
  const combinedUiScale = calculateBoardUiScale(canvasScale) / contentScale;
  // Convert the fixed header and visual insets into this grid's row units.
  const rowsPerPixel = 1 / (effectiveContentScale * LOGICAL_GRID_PITCH * rowScale);
  useLayoutEffect(() => {
    if (!hasLabeledCollapsibleChildren && !hasFitContentChildren) return;
    setCollapsedRowsPerPixel(rowsPerPixel);
  }, [hasFitContentChildren, hasLabeledCollapsibleChildren, rowsPerPixel]);
  const collapsedRowCount = getCollapsedHeaderRowCount(canvasScale, CONTAINER_CARD_INSET, rowsPerPixel);
  // A collapsed container's compact coordinates are display-only. Its own
  // nested grid, and every grid below it, stays inactive until it is expanded.
  const isCollapsedContainer = section.kind === "container" && collapsedSectionIds.has(section.id);
  const isInteractionDisabled = isCollapsedContainer || isInsideCollapsedContainer;
  const canvasAttributes =
    isEditMode && !isInteractionDisabled
      ? getEditableCanvasAttributes({ label, columnCount, rowCount })
      : getReadonlyCanvasAttributes({ label });
  const editorClassName = combineClasses("board-grid-editor", classes.editorGrid);
  const expandCollapsedSectionsForKeyboardEdit = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isEditMode || directCollapsedIds.size === 0 || !EDIT_ACTIVATION_KEYS.has(event.key)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof Element) || !target.matches('[data-editor-grid-entry="true"]')) return;
    expandSectionsForEditing(directCollapsedIds);
  };

  useLayoutEffect(() => {
    const host = editorHostRef.current;
    if (!host) return;

    return editorRegistry.register({
      host,
      disabled: isInteractionDisabled,
      acceptsCollapsedDrops: isCollapsedContainer && !isInsideCollapsedContainer,
      sectionId: section.id,
      cardId: deckCard?.id,
      section,
      items: displayedItems,
      innerSections: displayedInnerSections,
      columnCount,
      rowCount,
      maxRowCount,
      placementMaxRowCount,
      placements: collapsedPlacements,
      collapsedLayout,
      collapsedRowCount,
      minimumDisplayHeights: displayHeights,
      canvasScale,
      transactionPlacements: placements,
      className: editorClassName,
      entryElementStore,
    });
  }, [
    canvasScale,
    columnCount,
    deckCard?.id,
    displayPlacements,
    displayHeights,
    collapsedLayout,
    collapsedPlacements,
    collapsedRowCount,
    displayedInnerSections,
    displayedItems,
    editorClassName,
    editorRegistry,
    entryElementStore,
    isCollapsedContainer,
    isInsideCollapsedContainer,
    isInteractionDisabled,
    maxRowCount,
    placementMaxRowCount,
    placements,
    rowCount,
    section,
  ]);

  const previousItemIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    const currentIds = new Set([...items, ...innerSections].map((item) => item.id));
    const previousIds = previousItemIdsRef.current;
    previousItemIdsRef.current = currentIds;
    const viewport = viewportRef.current;
    if (!previousIds || !isScrollableContainer || !viewport) return;
    const addedId = [...currentIds].find((id) => !previousIds.has(id));
    if (!addedId) return;
    const added = displayPlacementById.get(addedId);
    let top = viewport.scrollHeight;
    if (deckCard && added) {
      const center = (added.y + added.h / 2) * LOGICAL_GRID_PITCH * containerContentScale * rowScale;
      top = center - viewport.clientHeight / 2;
    }
    viewport.scrollTo({ top, behavior: "smooth" });
  }, [containerContentScale, deckCard, displayPlacementById, innerSections, isScrollableContainer, items, rowScale]);

  return (
    <SectionProvider
      value={{
        section,
        cardId: deckCard?.id,
        items: displayedItems,
        innerSections: displayedInnerSections,
        integrations,
        columnCount,
        maxRowCount,
        placements,
        displayPlacementById,
        interactionDisabled: isInteractionDisabled,
        announce,
        entryElementStore,
      }}
    >
      <Box
        ref={viewportRef}
        {...canvasAttributes}
        className={combineClasses(classes.viewport, isScrollableContainer && classes.scrollableViewport, className)}
        style={
          {
            width: logicalWidth,
            marginTop: nestedHeaderInset,
            height: `var(--board-grid-drag-height, ${viewportHeight}px)`,
            "--board-item-radius": `var(--mantine-radius-${board.itemRadius ?? "default"})`,
            "--board-grid-content-scale": containerContentScale,
            "--board-grid-row-scale": rowScale,
            "--board-container-inset": `${CONTAINER_CARD_INSET / effectiveContentScale}px`,
          } as CSSProperties
        }
        data-section-id={section.id}
        suppressHydrationWarning
        data-section-kind={section.kind}
        data-rail-placement={railPlacement}
        data-scrollable={isScrollableContainer ? "true" : undefined}
        data-grid-interaction-disabled={isEditMode && isInteractionDisabled ? "true" : undefined}
        onKeyDownCapture={expandCollapsedSectionsForKeyboardEdit}
      >
        {deckCard && !isEditMode && items.length === 0 && innerSections.length === 0 && <EmptyDeckCard />}
        <Box
          className={classes.staticGrid}
          style={
            {
              width: fullGridWidth,
              height: `calc(${fullGridHeight}px * var(--board-grid-row-scale, 1))`,
              zoom: containerContentScale,
              "--board-canvas-inverse-scale": 1 / effectiveContentScale,
              "--board-canvas-ui-scale": combinedUiScale,
            } as CSSProperties
          }
          data-grid-section-id={section.id}
          suppressHydrationWarning
          data-kind={section.kind}
          data-grid-editor-error={isEditMode && editorRuntimeStatus === "error" ? "true" : undefined}
        >
          <GridContentScaleContext.Provider value={contentScale}>
            <GridRowScaleContext.Provider value={rowScale}>
              <FitContentReportContext value={reportFitContentSlack}>
                <GridInsideCollapsedContainerContext.Provider value={isInteractionDisabled}>
                  <SectionContent />
                </GridInsideCollapsedContainerContext.Provider>
              </FitContentReportContext>
            </GridRowScaleContext.Provider>
          </GridContentScaleContext.Provider>
        </Box>
        <div ref={editorHostRef} className={classes.editorPortalHost} />
      </Box>
    </SectionProvider>
  );
};

const EmptyDeckCard = () => {
  const t = useI18n("section.container.deck");
  return (
    <Center pos="absolute" inset={0} px="xs" style={{ overflow: "hidden" }}>
      <Text size="xs" ta="center" style={{ overflowWrap: "anywhere" }}>
        {t("empty")}
      </Text>
    </Center>
  );
};

const EDIT_ACTIVATION_KEYS = new Set(["Enter", " ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

const useRailLogicalHeight = (viewportRef: RefObject<HTMLDivElement | null>, enabled: boolean, canvasScale: number) => {
  const [visualHeight, setVisualHeight] = useState(0);

  useLayoutEffect(() => {
    if (!enabled) return;
    const rail = viewportRef.current?.closest<HTMLElement>("[data-board-gutter]");
    if (!rail) return;

    const update = () => setVisualHeight(rail.getBoundingClientRect().height);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [enabled, viewportRef, canvasScale]);

  if (!enabled || canvasScale <= 0) return 0;
  return visualHeight / canvasScale;
};

const useMinimumViewportRowCount = (enabled: boolean, canvasScale: number) => {
  const [visualHeight, setVisualHeight] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const update = () => {
      startTransition(() => {
        setVisualHeight(window.visualViewport?.height ?? window.innerHeight);
      });
    };
    update();
    window.addEventListener("resize", update, { passive: true });
    window.visualViewport?.addEventListener("resize", update, { passive: true });
    return () => {
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, [enabled]);

  return enabled ? getGridRowCountForVisualHeight(visualHeight, canvasScale) : 0;
};

const withPlacement = <
  TItem extends {
    id: string;
    xOffset: number;
    yOffset: number;
    width: number;
    height: number;
  },
>(
  item: TItem,
  placement: SectionGridPlacement | undefined,
): TItem => {
  if (!placement) return item;
  if (
    item.xOffset === placement.x &&
    item.yOffset === placement.y &&
    item.width === placement.w &&
    item.height === placement.h
  ) {
    return item;
  }
  return {
    ...item,
    xOffset: placement.x,
    yOffset: placement.y,
    width: placement.w,
    height: placement.h,
  };
};
