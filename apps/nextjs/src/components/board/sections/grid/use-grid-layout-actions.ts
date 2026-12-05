"use client";

import { useCallback } from "react";

import { getContainerDeck, resolveDeckPlacement } from "@homarr/boards/deck";
import { useUpdateBoard } from "@homarr/boards/updater";

import type { Board } from "~/app/[locale]/boards/_types";
import { assignDeckCard, getPlacementKey } from "~/components/board/items/actions/assign-deck-card";
import type { GridPlacement } from "~/components/board/layout";

export interface SectionGridPlacement extends GridPlacement {
  type: "item" | "section";
  minW?: number;
  minH?: number;
}

export interface CommitSectionGridInput {
  layoutId: string;
  sectionId: string;
  cardId?: string;
  placements: readonly SectionGridPlacement[];
}

/**
 * Commits complete section snapshots in one cache update. One drag or resize
 * can move several neighbours and can cross section boundaries, so the whole
 * transaction must remain atomic.
 */
export const commitSectionGridsCallback =
  (snapshots: readonly CommitSectionGridInput[]) =>
  (previous: Board): Board => {
    const byId = new Map(
      snapshots.flatMap(({ layoutId, sectionId, placements }) =>
        placements.map((placement) => [`${layoutId}:${placement.id}`, { layoutId, sectionId, placement }] as const),
      ),
    );
    let hasChanges = false;
    const items = previous.items.map((item) => {
      const layouts = item.layouts.map((layout) => {
        const resolved = byId.get(`${layout.layoutId}:${item.id}`);
        if (!resolved || resolved.placement.type !== "item") return layout;
        const { placement, sectionId } = resolved;
        if (
          layout.sectionId === sectionId &&
          layout.xOffset === placement.x &&
          layout.yOffset === placement.y &&
          layout.width === placement.w &&
          layout.height === placement.h
        ) {
          return layout;
        }

        return {
          ...layout,
          sectionId,
          xOffset: placement.x,
          yOffset: placement.y,
          width: placement.w,
          height: placement.h,
        };
      });

      if (!layouts.some((layout, index) => layout !== item.layouts[index])) return item;
      hasChanges = true;
      return { ...item, layouts };
    });
    const sections = previous.sections.map((innerSection) => {
      if (innerSection.kind !== "container") return innerSection;
      const layouts = innerSection.layouts.map((layout) => {
        const resolved = byId.get(`${layout.layoutId}:${innerSection.id}`);
        if (!resolved || resolved.placement.type !== "section") return layout;
        const { placement, sectionId } = resolved;
        if (
          layout.parentSectionId === sectionId &&
          layout.xOffset === placement.x &&
          layout.yOffset === placement.y &&
          layout.width === placement.w &&
          layout.height === placement.h
        ) {
          return layout;
        }

        return {
          ...layout,
          parentSectionId: sectionId,
          xOffset: placement.x,
          yOffset: placement.y,
          width: placement.w,
          height: placement.h,
        };
      });

      if (!layouts.some((layout, index) => layout !== innerSection.layouts[index])) return innerSection;
      hasChanges = true;
      return { ...innerSection, layouts };
    });

    const placed = hasChanges ? { ...previous, items, sections } : previous;
    return assignDeckCards(previous, placed, snapshots) ?? previous;
  };

const assignDeckCards = (previous: Board, next: Board, snapshots: readonly CommitSectionGridInput[]) => {
  let board = next;
  for (const { layoutId, sectionId, cardId, placements } of snapshots) {
    const deck = getContainerDeck(previous, sectionId);
    if (!deck) {
      if (cardId) return null;
      continue;
    }
    const container = previous.sections.find((section) => section.id === sectionId);
    if (container?.kind !== "container" || !container.layouts.some((layout) => layout.layoutId === layoutId)) {
      return null;
    }
    if (cardId && !deck.cards.some(({ id }) => id === cardId)) return null;
    const containerEnters = placements.some(
      ({ id, type }) =>
        type === "section" &&
        resolveDeckPlacement(previous, { sectionId, cardId, layoutId }, { id, type }).status === "rejected",
    );
    if (containerEnters) return null;
    const cardOfItem = new Map(deck.cards.flatMap((card) => card.itemIds.map((itemId) => [itemId, card.id] as const)));
    const entering = placements
      .filter(({ id, type }) => {
        if (type !== "item") return false;
        if (!cardId) return !cardOfItem.has(id);
        return cardOfItem.get(id) !== cardId;
      })
      .map(({ id }) => id);
    if (entering.length === 0) continue;
    if (!cardId) return null;
    const placed = new Set(
      snapshots
        .filter((snapshot) => snapshot.sectionId === sectionId && snapshot.cardId === cardId)
        .flatMap((snapshot) =>
          snapshot.placements
            .filter(({ type }) => type === "item")
            .map(({ id }) => getPlacementKey(snapshot.layoutId, id)),
        ),
    );
    const assigned = assignDeckCard(board, sectionId, cardId, entering, placed);
    if (!assigned) return null;
    board = assigned;
  }
  return board;
};

export const useGridLayoutActions = () => {
  const { updateBoard } = useUpdateBoard();

  const commitSectionGrids = useCallback(
    (snapshots: readonly CommitSectionGridInput[]) => {
      let hasChanges = false;
      updateBoard((previous) => {
        const next = commitSectionGridsCallback(snapshots)(previous);
        hasChanges = next !== previous;
        return next;
      });
      return hasChanges;
    },
    [updateBoard],
  );

  const commitSectionGrid = useCallback(
    (snapshot: CommitSectionGridInput) => {
      commitSectionGrids([snapshot]);
    },
    [commitSectionGrids],
  );

  return { commitSectionGrid, commitSectionGrids };
};
