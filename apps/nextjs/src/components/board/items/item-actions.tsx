import { useCallback } from "react";

import { useCurrentLayout } from "@homarr/boards/context";
import { isContainerDeck } from "@homarr/boards/deck";
import { useActiveBoardTabId } from "@homarr/boards/tabs";
import { useUpdateBoard } from "@homarr/boards/updater";
import { showErrorNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";

import type { Board } from "~/app/[locale]/boards/_types";

import type { CreateItemInput } from "./actions/create-item";
import { createItemCallback } from "./actions/create-item";
import type { DuplicateItemInput } from "./actions/duplicate-item";
import { duplicateItemCallback } from "./actions/duplicate-item";
import type { MoveAndResizeItemInput } from "./actions/move-and-resize-item";
import { moveAndResizeItemCallback } from "./actions/move-and-resize-item";
import type { MoveItemToSectionInput } from "./actions/move-item-to-section";
import { moveItemToSectionCallback } from "./actions/move-item-to-section";
import type { RemoveItemInput } from "./actions/remove-item";
import { removeItemCallback } from "./actions/remove-item";

interface UpdateItemOptions {
  itemId: string;
  newOptions: Record<string, unknown>;
  patchFrom: Board;
}

const isItemOnDeck = (board: Board, itemId: string) =>
  board.items
    .find((item) => item.id === itemId)
    ?.layouts.some((layout) => {
      const section = board.sections.find((candidate) => candidate.id === layout.sectionId);
      return section !== undefined && isContainerDeck(section);
    }) ?? false;

export const useItemActions = () => {
  const tDeckError = useI18n("section.container.deck.error");
  const { updateBoard } = useUpdateBoard();
  const currentLayoutId = useCurrentLayout();
  const activeTabId = useActiveBoardTabId();

  const createItem = useCallback(
    (input: CreateItemInput) => {
      let destination = input.destination;
      if (!destination && activeTabId) destination = { sectionId: activeTabId };
      return updateBoard(createItemCallback({ ...input, destination }));
    },
    [activeTabId, updateBoard],
  );

  const duplicateItem = useCallback(
    ({ itemId }: DuplicateItemInput) => {
      let rejectedOnDeck = false;
      updateBoard((previous) => {
        const next = duplicateItemCallback({ itemId, fallbackSectionId: activeTabId })(previous);
        rejectedOnDeck = next === previous && isItemOnDeck(previous, itemId);
        return next;
      });
      if (rejectedOnDeck) showErrorNotification({ title: tDeckError("title"), message: tDeckError("duplicate") });
    },
    [activeTabId, tDeckError, updateBoard],
  );

  const updateItemOptions = useCallback(
    ({ itemId, newOptions, patchFrom }: UpdateItemOptions) => {
      updateBoard(
        (previous) => ({
          ...previous,
          items: previous.items.map((item) => {
            if (item.id !== itemId) return item;
            if (item.kind === "notebook" && "content" in newOptions) {
              const original = patchFrom.items.find((candidate) => candidate.id === item.id);
              if (original?.options.content !== item.options.content) return item;
            }
            return { ...item, options: { ...item.options, ...newOptions } };
          }),
        }),
        patchFrom,
      );
    },
    [updateBoard],
  );

  const moveAndResizeItem = useCallback(
    (input: Omit<MoveAndResizeItemInput, "layoutId">) => {
      updateBoard(moveAndResizeItemCallback({ ...input, layoutId: currentLayoutId }));
    },
    [currentLayoutId, updateBoard],
  );

  const moveItemToSection = useCallback(
    (input: Omit<MoveItemToSectionInput, "layoutId">) => {
      updateBoard(moveItemToSectionCallback({ ...input, layoutId: currentLayoutId }));
    },
    [currentLayoutId, updateBoard],
  );

  const removeItem = useCallback(
    ({ itemId }: RemoveItemInput) => {
      updateBoard(removeItemCallback({ itemId }));
    },
    [updateBoard],
  );

  return {
    moveAndResizeItem,
    moveItemToSection,
    removeItem,
    updateItemOptions,
    duplicateItem,
    createItem,
  };
};
