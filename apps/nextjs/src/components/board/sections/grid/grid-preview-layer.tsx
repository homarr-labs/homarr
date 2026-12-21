"use client";

import type { RefObject } from "react";
import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";

import {
  getCollapsedDisplayLayout,
  getLayoutRowCount,
  getLogicalItemStyle,
  getLogicalGridSize,
} from "~/components/board/layout";
import type { TransactionalGridState } from "./dnd";
import type { CollapsedDisplayLayoutOptions } from "./grid-editor-registry";
import type { GridInteractionStore } from "./grid-interaction-store";
import { clearGridPreviewGeometry, createGridPreviewDomState, syncGridPreviewGeometry } from "./grid-preview-geometry";
import type { SectionGridPlacement } from "./use-grid-layout-actions";
import { createGridRowProjection, omitMinimumHeights } from "./grid-row-projection";

export interface GridInteraction {
  activeId: string;
  sourceGridId: string;
  targetGridId: string | null;
  targetPlacement: SectionGridPlacement | null;
  state: TransactionalGridState<SectionGridPlacement>;
  mode: "drag" | "resize";
  valid: boolean;
  previewRevision: number;
  minimumDisplayHeights?: ReadonlyMap<string, number>;
  affectedGridIds?: ReadonlySet<string>;
  /** The dragged entry is a collapsed container, so it stays compact in every grid it enters. */
  isActiveCollapsed?: boolean;
}

export const useGridInteraction = (interactionStore: GridInteractionStore<GridInteraction>, sectionId: string) => {
  const subscribe = useCallback(
    (listener: () => void) => interactionStore.subscribeGrid(sectionId, listener),
    [interactionStore, sectionId],
  );
  const getSnapshot = useCallback(() => interactionStore.getGridSnapshot(sectionId), [interactionStore, sectionId]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
};

interface DragCollapsedLayoutGrid {
  columnCount: number;
  collapsedLayout?: CollapsedDisplayLayoutOptions | null;
  /** Rows a collapsed container takes in this grid, for one that is dragged in. */
  collapsedRowCount?: number;
}

/**
 * The display-only layout a drag preview keeps: the grid's collapsed children,
 * plus a collapsed container that is dragged in from another grid.
 */
export const getDragCollapsedLayout = (
  { columnCount, collapsedLayout, collapsedRowCount }: DragCollapsedLayoutGrid,
  activeId: string,
  isActiveCollapsed = false,
): CollapsedDisplayLayoutOptions | null => {
  if (!isActiveCollapsed || collapsedLayout?.collapsedItemIds.has(activeId)) return collapsedLayout ?? null;
  const collapsedRowCountById = new Map(collapsedLayout?.collapsedRowCountById);
  if (collapsedRowCount !== undefined) collapsedRowCountById.set(activeId, collapsedRowCount);
  return {
    ...collapsedLayout,
    columnCount,
    collapsedItemIds: new Set([...(collapsedLayout?.collapsedItemIds ?? []), activeId]),
    collapsedRowCountById,
  };
};

interface GridPreviewLayerProps {
  sectionId: string;
  rowCount: number;
  maxRowCount: number | null;
  placements: readonly SectionGridPlacement[];
  logicalPlacements: readonly SectionGridPlacement[];
  collapsedLayout?: CollapsedDisplayLayoutOptions | null;
  collapsedRowCount?: number;
  minimumDisplayHeights?: ReadonlyMap<string, number>;
  gridRef: RefObject<HTMLDivElement | null>;
  entryElements: ReadonlyMap<string, HTMLElement>;
  interactionStore: GridInteractionStore<GridInteraction>;
}

export const GridPreviewLayer = ({
  sectionId,
  rowCount,
  maxRowCount,
  placements,
  logicalPlacements,
  collapsedLayout,
  collapsedRowCount,
  minimumDisplayHeights,
  gridRef,
  entryElements,
  interactionStore,
}: GridPreviewLayerProps) => {
  const interaction = useGridInteraction(interactionStore, sectionId);
  const previewGrid = interaction?.state.grids.find((grid) => grid.id === sectionId);
  const controlledProjection = useMemo(
    () => createGridRowProjection(placements, minimumDisplayHeights),
    [placements, minimumDisplayHeights],
  );
  // A drag preview keeps collapsed children compact, like the idle display it replaces.
  const previewColumnCount = interaction?.mode === "drag" ? previewGrid?.columnCount : undefined;
  const activeId = interaction?.activeId;
  const isActiveCollapsed = interaction?.isActiveCollapsed;
  const compactLayout = useMemo(
    () =>
      previewColumnCount !== undefined && activeId !== undefined
        ? getDragCollapsedLayout(
            { columnCount: previewColumnCount, collapsedLayout, collapsedRowCount },
            activeId,
            isActiveCollapsed,
          )
        : null,
    [activeId, collapsedLayout, collapsedRowCount, isActiveCollapsed, previewColumnCount],
  );
  const previewDisplayPlacements = useMemo(() => {
    if (!previewGrid) return placements;
    if (!compactLayout) return previewGrid.placements;
    return getCollapsedDisplayLayout(previewGrid.placements, compactLayout);
  }, [compactLayout, placements, previewGrid]);
  const previewProjection = useMemo(() => {
    let minimumHeights = interaction?.minimumDisplayHeights ?? minimumDisplayHeights;
    if (compactLayout) minimumHeights = omitMinimumHeights(minimumHeights, compactLayout.collapsedItemIds);
    return createGridRowProjection(previewDisplayPlacements, minimumHeights);
  }, [compactLayout, previewDisplayPlacements, minimumDisplayHeights, interaction?.minimumDisplayHeights]);
  const previewStateRef = useRef(createGridPreviewDomState());
  const logicalPlacementsRef = useRef(logicalPlacements);

  const isDragging = interaction?.mode === "drag";
  const isTargetGrid = isDragging && interaction.targetGridId === sectionId;
  let targetPlacement: SectionGridPlacement | null = null;
  if (interaction?.valid && interaction.targetGridId === sectionId) {
    targetPlacement = interaction.targetPlacement;
  }

  const growsDuringDrag =
    isDragging && (isTargetGrid || (interaction.targetGridId === null && interaction.sourceGridId === sectionId));
  const previewRowCount = getLayoutRowCount(previewDisplayPlacements);
  let renderedRowCount = rowCount;
  if (maxRowCount === null && interaction) {
    renderedRowCount = Math.max(rowCount, previewRowCount);
    if (growsDuringDrag) renderedRowCount += 1;
  }

  useLayoutEffect(() => {
    logicalPlacementsRef.current = logicalPlacements;
    previewStateRef.current = syncGridPreviewGeometry({
      elements: entryElements,
      placements: logicalPlacements,
      previewPlacements: previewGrid?.placements ?? null,
      activeId: interaction?.activeId ?? null,
      mode: interaction?.mode ?? null,
      previous: previewStateRef.current,
      displayedPlacements: controlledProjection.placements,
      displayedPreviewPlacements: previewProjection.placements,
    });

    const grid = gridRef.current;
    if (!grid) return;
    grid.dataset.dndDropTarget = String(isTargetGrid);
    if (isTargetGrid) grid.dataset.dndDropValid = String(targetPlacement !== null);
    else delete grid.dataset.dndDropValid;

    if (interaction?.targetGridId === sectionId) {
      grid.dataset.dndPreviewRevision = String(interaction.previewRevision);
    } else {
      delete grid.dataset.dndPreviewRevision;
    }
    grid.dataset.gridRowCount = String(renderedRowCount);
    grid.style.height = `calc(${getLogicalGridSize(previewProjection.getDisplayRow(renderedRowCount))}px * var(--board-grid-row-scale, 1))`;

    const viewport = grid.parentElement;
    if (viewport?.hasAttribute("data-section-id")) {
      // This grows the viewport to match the inner grid while a drag needs extra room to show a
      // drop target (maxRowCount === null - a "main"/rail section without a fixed cap). A capped
      // section (e.g. a scrollable container, maxRowCount !== null) must never have this set: it
      // isn't just a temporary default here, this effect reruns on every board mutation - so a
      // stray value would silently blow the cap open for the rest of the session, well after any
      // drag ended, since nothing else would ever clear it back out.
      if (maxRowCount === null) {
        viewport.style.setProperty(
          "--board-grid-drag-height",
          `calc(${getLogicalGridSize(previewProjection.getDisplayRow(renderedRowCount))}px * var(--board-grid-row-scale, 1) * var(--board-grid-content-scale, 1))`,
        );
      } else {
        viewport.style.removeProperty("--board-grid-drag-height");
      }
    }
  }, [
    entryElements,
    gridRef,
    interaction,
    isTargetGrid,
    maxRowCount,
    placements,
    logicalPlacements,
    previewGrid?.placements,
    renderedRowCount,
    sectionId,
    targetPlacement,
    controlledProjection,
    previewProjection,
  ]);

  useLayoutEffect(
    () => () => {
      clearGridPreviewGeometry(entryElements, logicalPlacementsRef.current, previewStateRef.current);
      const grid = gridRef.current;
      if (!grid) return;
      grid.removeAttribute("data-dnd-drop-target");
      grid.removeAttribute("data-dnd-drop-valid");
      grid.removeAttribute("data-dnd-preview-revision");
      grid.parentElement?.style.removeProperty("--board-grid-drag-height");
    },
    [entryElements, gridRef],
  );

  if (!targetPlacement) return null;

  return (
    <div
      className="board-grid-placeholder"
      style={getLogicalItemStyle(
        previewProjection.placements.find((placement) => placement.id === targetPlacement.id) ?? targetPlacement,
        "var(--board-grid-row-scale, 1)",
      )}
      data-grid-placeholder-for={interaction?.activeId}
      data-grid-placeholder-mode={interaction?.mode}
      data-grid-placeholder-type={targetPlacement.type}
      data-grid-x={targetPlacement.x}
      data-grid-y={targetPlacement.y}
      data-grid-w={targetPlacement.w}
      data-grid-h={targetPlacement.h}
      aria-hidden="true"
    />
  );
};
