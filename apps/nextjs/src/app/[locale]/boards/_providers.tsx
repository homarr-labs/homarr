"use client";

import type { Dispatch, PropsWithChildren, SetStateAction } from "react";
import { createContext, useLayoutEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

import { BoardProvider } from "@homarr/boards/context";
import { EditModeProvider, useEditMode } from "@homarr/boards/edit-mode";
import { getRequestedLayoutId } from "@homarr/boards/layout-selection";
import { boardTabSearchParam, BoardTabsProvider } from "@homarr/boards/tabs";

import type { Board } from "./_types";

interface LayoutHistory {
  baseline: Board;
  current: Board;
  undo: Board[];
  redo: Board[];
}

// Both responsive headers are mounted. They must share one edit session.
export const LayoutHistoryContext = createContext<
  [LayoutHistory | null, Dispatch<SetStateAction<LayoutHistory | null>>] | null
>(null);

const LayoutHistoryProvider = ({ children }: PropsWithChildren) => {
  const [editing] = useEditMode();
  const [history, setHistory] = useState<LayoutHistory | null>(null);
  useLayoutEffect(() => {
    if (!editing) setHistory(null);
  }, [editing]);
  return <LayoutHistoryContext.Provider value={[history, setHistory]}>{children}</LayoutHistoryContext.Provider>;
};

interface Props {
  initialBoard: Board;
  initialLayoutId: string;
  initialViewportWidth: number;
  canModify: boolean;
}

export const BoardProviders = ({
  children,
  initialBoard,
  initialLayoutId,
  initialViewportWidth,
  canModify,
}: PropsWithChildren<Props>) => {
  const searchParams = useSearchParams();
  const layoutOverrideId = canModify
    ? getRequestedLayoutId(initialBoard.layouts, searchParams.get("layout"), searchParams.get("edit"))
    : null;

  return (
    <EditModeProvider initialOpen={layoutOverrideId !== null}>
      <BoardProvider
        initialBoard={initialBoard}
        initialLayoutId={initialLayoutId}
        initialViewportWidth={initialViewportWidth}
        layoutOverrideId={layoutOverrideId}
      >
        <LayoutHistoryProvider>
          <BoardTabsProvider initialTabKey={searchParams.get(boardTabSearchParam)}>{children}</BoardTabsProvider>
        </LayoutHistoryProvider>
      </BoardProvider>
    </EditModeProvider>
  );
};
