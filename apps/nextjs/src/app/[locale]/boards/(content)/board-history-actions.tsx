import { useContext, useLayoutEffect } from "react";
import { Menu, Tooltip } from "@mantine/core";
import { useHotkeys } from "@mantine/hooks";
import { IconArrowBackUp, IconArrowForwardUp } from "@tabler/icons-react";
import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import type { MutationFilters } from "@tanstack/react-query";

import { useRequiredBoard } from "@homarr/boards/context";
import {
  getBoardSaveBaseline,
  getBoardSaveScope,
  getItemsForLayoutRestore,
  getReconciledDraft,
  useUpdateBoard,
} from "@homarr/boards/updater";
import { hotkeys } from "@homarr/definitions";
import { useIsModalOpen } from "@homarr/modals";
import { useI18n } from "@homarr/translation/client";

import { useAddInPlaceSession } from "~/components/board/in-place-editor/store";
import { HeaderButton } from "~/components/layout/header/button";
import { LayoutHistoryContext } from "../_providers";
import { hasLayoutChange, lostLayoutDestination, restoreLayout } from "./board-history";

export const useBoardHistory = () => {
  const board = useRequiredBoard();
  const client = useQueryClient();
  const saves: MutationFilters = {
    predicate: (mutation) => mutation.options.scope?.id === getBoardSaveScope(board.id),
  };
  const saving = useIsMutating(saves) > 0;
  const baseline = getBoardSaveBaseline(board);
  const { updateBoard } = useUpdateBoard();
  const isModalOpen = useIsModalOpen();
  const session = useAddInPlaceSession();
  const context = useContext(LayoutHistoryContext);
  if (!context) throw new Error("LayoutHistoryProvider is required");
  const [history, setHistory] = context;

  useLayoutEffect(() => {
    setHistory((state) => {
      // Saving a removal can delete the item's dependent rows. History cannot
      // recreate those rows, even if another edit keeps the editor open.
      if (saving) return null;
      if (!state || state.baseline !== baseline || lostLayoutDestination(state.current, board)) {
        return { baseline, current: board, undo: [], redo: [] };
      }
      const previous = state.current;
      if (previous === board) return state;
      if (hasLayoutChange(previous, board)) {
        return { baseline, current: board, undo: [...state.undo, previous], redo: [] };
      }
      return { ...state, current: board };
    });
  }, [baseline, board, saving, setHistory]);

  const step = (direction: "undo" | "redo") => {
    if (!history || session || saving || client.isMutating(saves)) return;
    const snapshot = history[direction].at(-1);
    if (!snapshot) return;
    const inverse = direction === "undo" ? "redo" : "undo";
    const current = updateBoard((draft) => {
      // Redo may recreate a card that Undo removed. Reject stale actions against
      // a changed draft instead of requiring the target cards to exist already.
      if (getBoardSaveBaseline(draft) !== history.baseline || getReconciledDraft(history.current) !== draft)
        return null;
      return restoreLayout(draft, { ...snapshot, items: getItemsForLayoutRestore(snapshot, draft) });
    });
    if (!current) return;
    setHistory({
      ...history,
      current,
      [direction]: history[direction].slice(0, -1),
      [inverse]: [...history[inverse], history.current],
    });
  };

  const shortcut = (direction: "undo" | "redo") => (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      saving ||
      session ||
      isModalOpen ||
      document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')
    )
      return;
    event.preventDefault();
    step(direction);
  };
  useHotkeys([
    [hotkeys.undoBoardEdit, shortcut("undo"), { preventDefault: false }],
    [hotkeys.redoBoardEdit, shortcut("redo"), { preventDefault: false }],
    [hotkeys.redoBoardEditAlternate, shortcut("redo"), { preventDefault: false }],
  ]);

  return { history, step, disabled: !!session || saving };
};

export const BoardHistoryActions = ({
  actions,
  menu = false,
}: {
  actions: ReturnType<typeof useBoardHistory>;
  menu?: boolean;
}) => {
  const t = useI18n("board.action");
  const { history, step, disabled } = actions;
  return (
    <>
      {(["undo", "redo"] as const).map((direction) => {
        const Icon = direction === "undo" ? IconArrowBackUp : IconArrowForwardUp;
        const unavailable = disabled || !history?.[direction].length;
        if (menu)
          return (
            <Menu.Item
              key={direction}
              hiddenFrom="md"
              leftSection={<Icon size={20} />}
              disabled={unavailable}
              onClick={() => step(direction)}
            >
              {t(direction)}
            </Menu.Item>
          );
        return (
          <Tooltip key={direction} label={t(direction)} events={{ hover: true, focus: true, touch: false }}>
            <HeaderButton
              aria-label={t(direction)}
              visibleFrom="md"
              disabled={unavailable}
              onClick={() => step(direction)}
            >
              <Icon stroke={1.5} />
            </HeaderButton>
          </Tooltip>
        );
      })}
    </>
  );
};
