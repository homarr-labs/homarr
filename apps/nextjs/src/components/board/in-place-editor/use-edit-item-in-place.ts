"use client";

import { useCallback } from "react";

import { useCurrentLayout, useRequiredBoard } from "@homarr/boards/context";
import { getDeckCardOfEntry } from "@homarr/boards/deck";

import type { SectionItem } from "~/app/[locale]/boards/_types";
import { useItemActions } from "~/components/board/items/item-actions";
import { useAddInPlaceEntry } from "./use-add-in-place-entry";

export const useEditItemInPlace = (item: SectionItem, onEdited?: () => void) => {
  const board = useRequiredBoard();
  const layoutId = useCurrentLayout();
  const { editInPlace } = useAddInPlaceEntry();
  const { updateItemOptions, updateItemAdvancedOptions, updateItemIntegrations, moveAndResizeItem } = useItemActions();

  return useCallback(
    () =>
      editInPlace({
        sectionId: item.sectionId,
        cardId: getDeckCardOfEntry(board, item.sectionId, { id: item.id, type: "item" })?.id,
        layoutId,
        area: { x: item.xOffset, y: item.yOffset, w: item.width, h: item.height },
        itemId: item.id,
        kind: item.kind,
        appId: item.kind === "app" ? (item.options.appId as string | undefined) : undefined,
        value: {
          options: item.options,
          integrationIds: item.integrationIds,
          advancedOptions: item.advancedOptions,
        },
        onCommit: ({ options, integrationIds, advancedOptions }, area) => {
          updateItemOptions({ itemId: item.id, newOptions: options });
          updateItemAdvancedOptions({ itemId: item.id, newAdvancedOptions: advancedOptions });
          updateItemIntegrations({ itemId: item.id, newIntegrations: integrationIds });
          if (area) {
            moveAndResizeItem({
              itemId: item.id,
              xOffset: area.x,
              yOffset: area.y,
              width: area.w,
              height: area.h,
            });
          }
          onEdited?.();
        },
      }),
    [
      board,
      editInPlace,
      item,
      layoutId,
      moveAndResizeItem,
      onEdited,
      updateItemAdvancedOptions,
      updateItemIntegrations,
      updateItemOptions,
    ],
  );
};
