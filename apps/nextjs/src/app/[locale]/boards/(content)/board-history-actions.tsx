import { useContext, useLayoutEffect } from "react";
import { Menu, Tooltip } from "@mantine/core";
import { useHotkeys } from "@mantine/hooks";
import { IconArrowBackUp, IconArrowForwardUp } from "@tabler/icons-react";

import { useRequiredBoard } from "@homarr/boards/context";
import { getBoardSaveBaseline, useUpdateBoard } from "@homarr/boards/updater";
import { hotkeys } from "@homarr/definitions";
import { useIsModalOpen } from "@homarr/modals";
import { useI18n } from "@homarr/translation/client";

import { useAddInPlaceSession } from "~/components/board/in-place-editor/store";
import { HeaderButton } from "~/components/layout/header/button";
import { LayoutHistoryContext } from "../_providers";
import { hasLayoutChange, restoreLayout } from "./board-history";

export const useBoardHistory = () => {
  const board = useRequiredBoard();
  const { updateBoard } = useUpdateBoard();
  const isModalOpen = useIsModalOpen();
  const session = useAddInPlaceSession();
  const context = useContext(LayoutHistoryContext);
  if (!context) throw new Error("LayoutHistoryProvider is required");
  const [history, setHistory] = context;

  useLayoutEffect(() => {
    setHistory((state) => {
      if (!state) return { current: board, undo: [], redo: [] };
      const previous = state.current;
      if (previous === board) return state;
      // Never replay a placement into a deleted tab or container, or across a refetch.
      if (
        getBoardSaveBaseline(previous) !== getBoardSaveBaseline(board) ||
        (previous.sections !== board.sections &&
          previous.sections.some(({ id }) => !board.sections.some((section) => section.id === id)))
      ) {
        return { current: board, undo: [], redo: [] };
      }
      if (hasLayoutChange(previous, board)) {
        return { current: board, undo: [...state.undo, previous], redo: [] };
      }
      return { ...state, current: board };
    });
  }, [board, setHistory]);

  const step = (direction: "undo" | "redo") => {
    if (!history || session) return;
    const snapshot = history[direction].at(-1);
    if (!snapshot) return;
    const inverse = direction === "undo" ? "redo" : "undo";
    const current = updateBoard((draft) => restoreLayout(draft, snapshot));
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

  return { history, step, disabled: !!session };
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
