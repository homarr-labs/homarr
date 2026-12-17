"use client";

import type { ComponentPropsWithoutRef, PropsWithChildren } from "react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { DataAttributes } from "@mantine/core";
import { Button, Group, Text } from "@mantine/core";
import { useCallbackRef, useIsomorphicEffect } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { TRPCClientError } from "@trpc/client";

import { useCurrentLayout, useRequiredBoard } from "@homarr/boards/context";
import type { ItemDestination, PlacedEntry } from "@homarr/boards/deck";
import {
  getContainerDeck,
  getDeckCardOfEntry,
  getDeckCardsForEdit,
  resolveDeckPlacement,
  updateContainerDeck,
} from "@homarr/boards/deck";
import { useEditMode } from "@homarr/boards/edit-mode";
import { getBoardLayoutData } from "@homarr/boards/layout-data";
import { getBoardTabs, useActiveBoardTabId } from "@homarr/boards/tabs";
import { BoardSaveConflictError, usePersistBoard } from "@homarr/boards/updater";
import { createId } from "@homarr/common";
import { getBoardLaneColumnCount, getRootSectionLane } from "@homarr/definitions";
import { useConfirmModal } from "@homarr/modals";
import { showErrorNotification, showSuccessNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";
import { LazyLoadFeedback } from "@homarr/ui/lazy-content";

import type { Board, ContainerSection, ItemLayout } from "~/app/[locale]/boards/_types";
import {
  assignDeckCard,
  getDeckRowLimit,
  getPlacementKey,
  packContainerItems,
} from "~/components/board/items/actions/assign-deck-card";
import { createItemCallback } from "~/components/board/items/actions/create-item";
import { getFirstEmptyPosition } from "~/components/board/items/actions/empty-position";
import { getCrossTabMoveSnapshots } from "~/components/board/items/actions/move-entry-across-tabs";
import { selectDeckCard } from "~/components/board/sections/deck/deck-card-selection";
import { useDeckCardTitle } from "~/components/board/sections/deck/use-deck-card-title";
import { useGridEditorRegistry } from "~/components/board/sections/grid/grid-editor-registry";
import { commitSectionGridsCallback } from "~/components/board/sections/grid/use-grid-layout-actions";
import { moveItemsToTabCallback } from "~/components/board/tabs/tab-actions";
import { playPopSound, playTrashSound } from "../audio/board-sounds";
import type { BoardItemClipboardPayload } from "./board-item-clipboard";
import {
  isBoardItemClipboardText,
  parseBoardItemClipboard,
  serializeBoardItemsForClipboard,
} from "./board-item-clipboard";

interface RemovedMembership {
  sectionId: string;
  cardId: string;
  itemIds: string[];
}

const restoreRemovedItems = (
  previous: Board,
  removedItems: Board["items"],
  removedMemberships: readonly RemovedMembership[],
): Board | null => {
  let next: Board = { ...previous, items: [...previous.items, ...removedItems] };
  for (const sectionId of new Set(removedMemberships.map((membership) => membership.sectionId))) {
    const cards = removedMemberships
      .filter((membership) => membership.sectionId === sectionId && membership.itemIds.length > 0)
      .map(({ cardId, itemIds }) => ({ cardId, itemIds }));
    if (cards.length === 0) continue;
    const restoredIds = new Set(cards.flatMap(({ itemIds }) => itemIds));
    if (getDeckCardsForEdit(next, sectionId).length) {
      const restored = updateContainerDeck(next, sectionId, { type: "restore", cards });
      if (restored === next) return null;
      next = restored;
    }
    if (!getContainerDeck(next, sectionId)) {
      const packed = packContainerItems(next, sectionId, [...restoredIds], { boundByContent: true });
      if (!packed) return null;
      next = packed;
      continue;
    }
    for (const card of getContainerDeck(next, sectionId)?.cards ?? []) {
      const itemIds = card.itemIds.filter((id) => restoredIds.has(id));
      if (itemIds.length === 0) continue;
      const packed = assignDeckCard(next, sectionId, card.id, itemIds, new Set(), { boundByContent: true });
      if (!packed) return null;
      next = packed;
    }
  }
  return next;
};

interface BoardSelectionContextValue {
  selectedItemIds: Set<string>;
  toggleSelectItem: (id: string) => void;
  clearSelection: () => void;
  isSelected: (id: string) => boolean;
  copySelectedItems: () => Promise<void>;
  pasteItems: () => Promise<void>;
  removeSelectedItems: () => void;
  moveSelectedItemsToSection: (destination: ItemDestination, maxRowCount?: number | null) => void;
  moveSelectedItemsToTab: (tabId: string) => void;
}

const BoardSelectionContext = createContext<BoardSelectionContextValue | null>(null);

const isEditableTarget = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest("input, textarea, select, [contenteditable='true'], [role='textbox'], [role='dialog']") !== null;

const hasTextSelection = () => {
  const selection = window.getSelection();
  return selection !== null && !selection.isCollapsed && selection.toString().trim().length > 0;
};

export const BoardSelectionProvider = ({ children }: PropsWithChildren) => {
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  const [isEditMode] = useEditMode();
  const board = useRequiredBoard();
  const currentLayoutId = useCurrentLayout();
  const activeTabId = useActiveBoardTabId();
  const { updateAndPersistBoard, getCurrentDraft, captureItemsForUndo } = usePersistBoard(board);
  const editorRegistry = useGridEditorRegistry();
  const { openConfirmModal } = useConfirmModal();
  const getCardTitle = useDeckCardTitle();
  const tContainer = useI18n("section.container");
  const tCommon = useI18n("common");
  const tSelection = useI18n("item.selection");
  const tDeckError = useI18n("section.container.deck.error");
  const editSession = useRef<{ boardId: string; boardName: string; signal: AbortSignal } | null>(null);
  const pendingRemoval = useRef<Board["items"] | null>(null);
  const [pasteFeedback, setPasteFeedback] = useState<{ onRetry?: () => void } | null>(null);

  useIsomorphicEffect(() => {
    setPasteFeedback(null);
    if (!isEditMode) return;

    const controller = new AbortController();
    editSession.current = { boardId: board.id, boardName: board.name, signal: controller.signal };
    return () => {
      controller.abort();
      editSession.current = null;
    };
  }, [board.id, board.name, isEditMode]);

  const persistBoard = useCallback(
    (updater: (previous: typeof board) => typeof board) => {
      const session = editSession.current;
      const keepDraftOnError = session?.boardId === board.id && session.boardName === board.name;
      return updateAndPersistBoard(updater, {
        keepDraftOnError,
        onError: (error) => {
          let message = tSelection("saveErrorMessage");
          if (keepDraftOnError) message = tSelection("draftSaveError");
          if (error instanceof BoardSaveConflictError) message = tCommon("notification.update.boardConflict");
          if (error instanceof TRPCClientError && error.data?.code === "CONFLICT") message = error.message;
          showErrorNotification({
            title: tSelection("saveErrorTitle"),
            message,
          });
        },
      });
    },
    [board.id, board.name, tCommon, tSelection, updateAndPersistBoard],
  );

  useIsomorphicEffect(() => {
    return () => {
      pendingRemoval.current = null;
    };
  }, [activeTabId, board.id, board.name, currentLayoutId, isEditMode, selectedItemIds]);

  useEffect(() => {
    setSelectedItemIds((previous) => {
      if (previous.size === 0) return previous;
      return new Set();
    });
  }, [isEditMode, activeTabId, currentLayoutId]);

  // Clear selection on Escape key
  useEffect(() => {
    if (selectedItemIds.size === 0) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || pendingRemoval.current) return;
      if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return;
      setSelectedItemIds(new Set());
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedItemIds.size]);

  const toggleSelectItem = useCallback((id: string) => {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    playPopSound();
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedItemIds(new Set());
  }, []);

  const isSelected = useCallback((id: string) => selectedItemIds.has(id), [selectedItemIds]);

  const copySelectedItems = useCallback(async () => {
    const selectedItems = board.items.filter((item) => selectedItemIds.has(item.id));
    if (selectedItems.length === 0) return;

    try {
      const value = serializeBoardItemsForClipboard(selectedItems, currentLayoutId);
      await navigator.clipboard.writeText(value);
      showSuccessNotification({
        title: tCommon("success"),
        message: tSelection("copied", { count: selectedItems.length }),
      });
    } catch {
      showErrorNotification({
        title: tCommon("error"),
        message: tSelection("copyError"),
      });
    }
  }, [board.items, currentLayoutId, selectedItemIds, tCommon, tSelection]);

  const applyPastedItems = useCallbackRef((payload: BoardItemClipboardPayload, targetTabId: string) => {
    const pastedIds = payload.items.map(() => createId());
    let didPasteAll = false;
    persistBoard((previous) => {
      if (!getBoardTabs(previous).some(({ id }) => id === targetTabId)) return previous;

      let next = previous;
      try {
        for (const [index, item] of payload.items.entries()) {
          const id = pastedIds[index];
          if (!id) throw new Error("Missing pasted item ID");
          next = createItemCallback({ ...item, id, destination: { sectionId: targetTabId } })(next);
          const createdItem = next.items.at(-1);
          if (createdItem?.id !== id || createdItem.layouts.some((layout) => layout.sectionId !== targetTabId)) {
            return previous;
          }
        }
      } catch {
        return previous;
      }

      didPasteAll = next.items.length === previous.items.length + payload.items.length;
      return didPasteAll ? next : previous;
    });

    if (!didPasteAll) {
      showErrorNotification({ title: tCommon("error"), message: tSelection("pasteUnavailable") });
      return;
    }

    if (activeTabId === targetTabId) setSelectedItemIds(new Set(pastedIds));
    playPopSound();
    showSuccessNotification({
      title: tCommon("success"),
      message: tSelection("pasted", { count: pastedIds.length }),
    });
  });

  const pasteItemsFromText = useCallback(
    async function validateAndPaste(value: string, targetTabId: string, signal: AbortSignal) {
      if (signal.aborted) return;

      const loading = {};
      setPasteFeedback(loading);
      let payload: BoardItemClipboardPayload | null;
      try {
        payload = await parseBoardItemClipboard(value);
      } catch {
        if (signal.aborted) return;
        setPasteFeedback((current) => {
          if (current !== loading) return current;
          return { onRetry: () => void validateAndPaste(value, targetTabId, signal) };
        });
        return;
      }
      if (signal.aborted) return;
      setPasteFeedback((current) => {
        if (current !== loading) return current;
        return null;
      });
      if (!payload) {
        showErrorNotification({ title: tCommon("error"), message: tSelection("pasteInvalid") });
        return;
      }

      applyPastedItems(payload, targetTabId);
    },
    [applyPastedItems, tCommon, tSelection],
  );

  const pasteItems = useCallback(async () => {
    const signal = editSession.current?.signal;
    if (!signal || !activeTabId) return;

    try {
      await pasteItemsFromText(await navigator.clipboard.readText(), activeTabId, signal);
    } catch {
      if (!signal.aborted) showErrorNotification({ title: tCommon("error"), message: tSelection("pasteError") });
    }
  }, [activeTabId, pasteItemsFromText, tCommon, tSelection]);

  useIsomorphicEffect(() => {
    if (!isEditMode || !activeTabId) return;

    const handlePaste = (event: ClipboardEvent) => {
      const signal = editSession.current?.signal;
      if (!signal || isEditableTarget(event.target)) return;

      const value = event.clipboardData?.getData("text/plain") ?? "";
      if (!isBoardItemClipboardText(value)) return;
      event.preventDefault();
      void pasteItemsFromText(value, activeTabId, signal);
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [activeTabId, isEditMode, pasteItemsFromText]);

  const commitRemoval = (current: Board) => {
    const removedItems = captureItemsForUndo(current, selectedItemIds);
    if (removedItems.length !== selectedItemIds.size) return;
    const count = removedItems.length;
    const removedMemberships = current.sections.flatMap((section) =>
      getDeckCardsForEdit(current, section.id).map((card) => ({
        sectionId: section.id,
        cardId: card.id,
        itemIds: card.itemIds.filter((itemId) => selectedItemIds.has(itemId)),
      })),
    );

    playTrashSound();
    clearSelection();

    persistBoard((previous) => ({
      ...previous,
      items: previous.items.filter((item) => !selectedItemIds.has(item.id)),
    }));

    const notificationId = `batch-remove-${Date.now()}`;
    showSuccessNotification({
      id: notificationId,
      title: tCommon("success"),
      message: (
        <Group justify="space-between" wrap="nowrap">
          <Text size="sm">{tSelection("removed", { count })}</Text>
          <Button
            variant="subtle"
            size="compact-xs"
            onClick={() => {
              let didRestore = false;
              persistBoard((previous) => {
                const next = restoreRemovedItems(previous, removedItems, removedMemberships);
                if (!next) return previous;
                didRestore = true;
                return next;
              });
              notifications.hide(notificationId);
              if (!didRestore) {
                showErrorNotification({ title: tCommon("error"), message: tDeckError("restore") });
              }
            }}
          >
            {tCommon("action.undo")}
          </Button>
        </Group>
      ),
      autoClose: 10_000,
    });
  };

  const getItemLocation = (sectionId: string, itemId: string) => {
    const { sectionsById } = getBoardLayoutData(board, currentLayoutId);
    const path: string[] = [];
    let section = sectionsById.get(sectionId);
    let entry: PlacedEntry = { type: "item", id: itemId };
    while (section?.kind === "container" && path.length < sectionsById.size) {
      const container = section.options.title.trim() || tContainer("untitled");
      const card = getDeckCardOfEntry(board, section.id, entry);
      if (card) {
        const index = getContainerDeck(board, section.id)?.cards.indexOf(card) ?? 0;
        path.unshift(tContainer("deck.target", { container, card: getCardTitle(card, index) }));
      } else {
        path.unshift(container);
      }
      entry = { type: "section", id: section.id };
      const parentId = section.layouts.find((candidate) => candidate.layoutId === currentLayoutId)?.parentSectionId;
      if (!parentId) break;
      section = sectionsById.get(parentId);
    }
    return path.join(" / ") || tContainer("untitled");
  };

  const requestRemoval = useCallbackRef((cut?: DataTransfer) => {
    if (!isEditMode || !selectedItemIds.size || pendingRemoval.current) return;
    const current = getCurrentDraft(board);
    if (!current) return;
    const items = current.items.filter((item) => selectedItemIds.has(item.id));
    if (items.length !== selectedItemIds.size) return;

    const { editors } = editorRegistry.getSnapshot();
    const hiddenLocations: string[] = [];
    for (const item of items) {
      const layout = item.layouts.find((candidate) => candidate.layoutId === currentLayoutId);
      if (!layout) return;
      const editor = editors.get(layout.sectionId);
      const element = editor?.entryElementStore.getSnapshot().elements.get(item.id);
      if (!editor?.disabled && element?.isConnected && !element.closest("[inert]")) continue;

      hiddenLocations.push(getItemLocation(layout.sectionId, item.id));
    }

    if (hiddenLocations.length === 0) {
      cut?.setData("text/plain", serializeBoardItemsForClipboard(items, currentLayoutId));
      commitRemoval(current);
      return;
    }

    pendingRemoval.current = items;
    openConfirmModal(
      {
        title: tSelection(cut ? "confirmCut" : "confirmDelete", { count: items.length }),
        children: (
          <>
            <Text>{tSelection("hiddenLocations", { count: hiddenLocations.length })}</Text>
            {[...new Set(hiddenLocations)].map((location) => (
              <Text key={location} fw={600} style={{ overflowWrap: "anywhere" }}>
                {location}
              </Text>
            ))}
          </>
        ),
        labels: { confirm: cut ? tSelection("cut") : tCommon("action.delete") },
        cancelProps: { "data-autofocus": true } as ComponentPropsWithoutRef<"button"> & DataAttributes,
        confirmProps: { "data-autofocus": undefined } as ComponentPropsWithoutRef<"button"> & DataAttributes,
        onConfirm: async () => {
          if (pendingRemoval.current !== items) return;
          const confirmed = getCurrentDraft(board);
          if (!confirmed) return;
          if (cut) {
            try {
              const selected = confirmed.items.filter((item) => selectedItemIds.has(item.id));
              await navigator.clipboard.writeText(serializeBoardItemsForClipboard(selected, currentLayoutId));
            } catch {
              showErrorNotification({ title: tCommon("error"), message: tSelection("copyError") });
              return;
            }
            if (getCurrentDraft(board) !== confirmed) return;
          }
          if (pendingRemoval.current === items) commitRemoval(confirmed);
        },
      },
      {
        onClose: () => {
          pendingRemoval.current = null;
        },
      },
    );
  });

  const moveSelectedItemsToSection = useCallback(
    (destination: ItemDestination, maxRowCount?: number | null) => {
      if (selectedItemIds.size === 0) return;

      const targetSectionId = destination.sectionId;
      const idsToMove = new Set(selectedItemIds);
      let didMoveAll = false;

      persistBoard((previous) => {
        const targetSection = previous.sections.find((section) => section.id === targetSectionId);
        const boardLayout = previous.layouts.find((layout) => layout.id === currentLayoutId);
        if (!targetSection || !boardLayout) return previous;
        const placement = resolveDeckPlacement(
          previous,
          destination,
          [...idsToMove].map((id) => ({ id, type: "item" as const })),
        );
        if (placement.status === "rejected") return previous;

        let columnCount: number;
        let rowCount = maxRowCount ?? 9999;
        if (targetSection.kind === "container") {
          const layout = targetSection.layouts.find((candidate) => candidate.layoutId === currentLayoutId);
          if (!layout) return previous;
          columnCount = layout.width;
          rowCount = placement.status === "card" ? getDeckRowLimit(targetSection, layout) : layout.height;
        } else {
          columnCount = getBoardLaneColumnCount(boardLayout, getRootSectionLane(targetSection.xOffset));
        }
        if (columnCount === 0 || rowCount === 0) return previous;

        const existingContainers = previous.sections
          .filter((section): section is ContainerSection => section.kind === "container")
          .filter(() => placement.status !== "card" || placement.holdsContainers)
          .flatMap((section) => {
            const layout = section.layouts.find(
              (candidate) => candidate.layoutId === currentLayoutId && candidate.parentSectionId === targetSection.id,
            );
            return layout
              ? [
                  {
                    id: section.id,
                    xOffset: layout.xOffset,
                    yOffset: layout.yOffset,
                    width: layout.width,
                    height: layout.height,
                  },
                ]
              : [];
          });
        const existingItems = previous.items.flatMap((item) => {
          const layout = item.layouts.find(
            (candidate) => candidate.layoutId === currentLayoutId && candidate.sectionId === targetSection.id,
          );
          if (placement.status === "card" && !placement.itemIds.includes(item.id)) return [];
          return layout
            ? [
                {
                  id: item.id,
                  xOffset: layout.xOffset,
                  yOffset: layout.yOffset,
                  width: layout.width,
                  height: layout.height,
                },
              ]
            : [];
        });
        const occupiedPositions = [...existingContainers, ...existingItems];
        const movedLayouts = new Map<string, ItemLayout>();

        for (const item of previous.items.filter((candidate) => idsToMove.has(candidate.id))) {
          const currentItemLayout = item.layouts.find((layout) => layout.layoutId === currentLayoutId);
          if (!currentItemLayout) continue;

          const previousPositionIndex = occupiedPositions.findIndex((position) => position.id === item.id);
          const previousPosition =
            previousPositionIndex >= 0 ? occupiedPositions.splice(previousPositionIndex, 1).at(0) : undefined;
          const { width, height } = currentItemLayout;
          const emptyPosition =
            width <= columnCount && height <= rowCount
              ? getFirstEmptyPosition(occupiedPositions, columnCount, rowCount, { width, height })
              : undefined;

          if (!emptyPosition) {
            if (previousPosition) occupiedPositions.push(previousPosition);
            continue;
          }

          const nextLayout: ItemLayout = {
            ...currentItemLayout,
            sectionId: targetSectionId,
            xOffset: emptyPosition.xOffset,
            yOffset: emptyPosition.yOffset,
          };
          movedLayouts.set(item.id, nextLayout);
          occupiedPositions.push({ id: item.id, ...emptyPosition, width, height });
        }

        if (movedLayouts.size !== idsToMove.size) return previous;
        let next = {
          ...previous,
          items: previous.items.map((item) => {
            const movedLayout = movedLayouts.get(item.id);
            if (!movedLayout) return item;
            return {
              ...item,
              layouts: item.layouts.map((layout) => (layout.layoutId === currentLayoutId ? movedLayout : layout)),
            };
          }),
        };
        for (const item of previous.items) {
          if (!idsToMove.has(item.id)) continue;
          const sourceLayout = item.layouts.find((layout) => layout.layoutId === currentLayoutId);
          if (!sourceLayout) return previous;
          const snapshots = getCrossTabMoveSnapshots({
            board: next,
            currentLayoutId,
            entry: { ...sourceLayout, id: item.id, type: "item" },
            sourceSectionId: sourceLayout.sectionId,
            targetSectionId,
            targetCardId: destination.cardId,
          });
          if (!snapshots) return previous;
          next = commitSectionGridsCallback(snapshots)(next);
        }
        if (placement.status === "card") {
          const assigned = assignDeckCard(
            next,
            targetSectionId,
            placement.cardId,
            [...idsToMove],
            new Set([...idsToMove].map((id) => getPlacementKey(currentLayoutId, id))),
          );
          if (!assigned) return previous;
          next = assigned;
        }
        didMoveAll = true;
        return next;
      });

      if (didMoveAll) {
        if (destination.cardId) selectDeckCard(targetSectionId, destination.cardId);
        clearSelection();
      } else {
        showErrorNotification({
          title: tSelection("moveUnavailableTitle"),
          message: tSelection("moveUnavailableMessage"),
        });
      }
    },
    [clearSelection, currentLayoutId, persistBoard, selectedItemIds, tSelection],
  );

  const moveSelectedItemsToTab = useCallback(
    (tabId: string) => {
      if (selectedItemIds.size === 0) return;

      const itemIds = new Set(selectedItemIds);
      let didMoveAll = false;
      persistBoard((previous) => {
        const next = moveItemsToTabCallback({ itemIds, tabId })(previous);
        didMoveAll = next !== previous;
        return next;
      });

      if (!didMoveAll) {
        showErrorNotification({
          title: tSelection("moveUnavailableTitle"),
          message: tSelection("moveUnavailableMessage"),
        });
        return;
      }

      clearSelection();
      showSuccessNotification({
        title: tCommon("success"),
        message: tSelection("movedToTab", { count: itemIds.size }),
      });
    },
    [clearSelection, persistBoard, selectedItemIds, tCommon, tSelection],
  );

  useEffect(() => {
    if (!isEditMode || selectedItemIds.size === 0) return;

    const handleClipboard = (event: ClipboardEvent) => {
      if (!event.clipboardData || isEditableTarget(event.target) || hasTextSelection()) return;
      if (event.type === "cut") {
        event.preventDefault();
        requestRemoval(event.clipboardData);
        return;
      }

      const selectedItems = board.items.filter((item) => selectedItemIds.has(item.id));
      let value: string;
      try {
        value = serializeBoardItemsForClipboard(selectedItems, currentLayoutId);
      } catch {
        return;
      }

      event.preventDefault();
      event.clipboardData.setData("text/plain", value);
      showSuccessNotification({
        title: tCommon("success"),
        message: tSelection("copied", { count: selectedItems.length }),
      });
    };

    window.addEventListener("copy", handleClipboard);
    window.addEventListener("cut", handleClipboard);
    return () => {
      window.removeEventListener("copy", handleClipboard);
      window.removeEventListener("cut", handleClipboard);
    };
  }, [board.items, currentLayoutId, isEditMode, requestRemoval, selectedItemIds, tCommon, tSelection]);

  const value = useMemo(
    () => ({
      selectedItemIds,
      toggleSelectItem,
      clearSelection,
      isSelected,
      copySelectedItems,
      pasteItems,
      removeSelectedItems: () => requestRemoval(),
      moveSelectedItemsToSection,
      moveSelectedItemsToTab,
    }),
    [
      clearSelection,
      copySelectedItems,
      isSelected,
      moveSelectedItemsToSection,
      moveSelectedItemsToTab,
      pasteItems,
      requestRemoval,
      selectedItemIds,
      toggleSelectItem,
    ],
  );

  return (
    <BoardSelectionContext.Provider value={value}>
      {isEditMode && pasteFeedback && <LazyLoadFeedback onRetry={pasteFeedback.onRetry} />}
      {children}
    </BoardSelectionContext.Provider>
  );
};

export const useBoardSelection = () => {
  const context = useContext(BoardSelectionContext);
  if (!context) {
    throw new Error("useBoardSelection must be used within a BoardSelectionProvider");
  }
  return context;
};
