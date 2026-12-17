"use client";

import type { PropsWithChildren } from "react";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";

import { useTrackWidgetSaves } from "./board-revision";
import { useEditMode } from "./edit-mode";
import { boardViewportWidthCookieName, getLayoutIdForViewportWidth } from "./layout-selection";

export { usePendingWidgetPreferences, useVerifyNotebookSave } from "./board-revision";

type Board = RouterOutputs["board"]["getBoardByName"];

interface BoardContextValue {
  setEditingLayoutId?: (id: string | null) => void;
  board: Board;
  layoutOverrideId: string | null;
  currentLayout: string;
  initialViewportWidth: number;
}

const BoardContext = createContext<BoardContextValue | null>(null);

const subscribeToViewport = (onStoreChange: () => void) => {
  if (typeof window === "undefined") return () => undefined;

  let animationFrame = 0;
  const handleResize = () => {
    if (animationFrame !== 0) return;
    animationFrame = window.requestAnimationFrame(() => {
      animationFrame = 0;
      persistViewportWidth(getViewportWidth());
      onStoreChange();
    });
  };
  window.addEventListener("resize", handleResize);

  return () => {
    window.removeEventListener("resize", handleResize);
    window.cancelAnimationFrame(animationFrame);
  };
};

export const BoardPreviewProvider = ({ children, board }: PropsWithChildren<{ board: Board }>) => {
  const currentLayout = board.layouts[0]?.id ?? "";

  return (
    <BoardContext.Provider
      value={{
        board,
        layoutOverrideId: null,
        currentLayout,
        initialViewportWidth: 0,
      }}
    >
      {children}
    </BoardContext.Provider>
  );
};

export const BoardProvider = ({
  children,
  initialBoard,
  initialLayoutId,
  initialViewportWidth,
  layoutOverrideId = null,
}: PropsWithChildren<{
  initialBoard: RouterOutputs["board"]["getBoardByName"];
  initialLayoutId: string;
  initialViewportWidth: number;
  layoutOverrideId?: string | null;
}>) => {
  const [isEditMode] = useEditMode();
  useTrackWidgetSaves(initialBoard);
  const { data } = clientApi.board.getBoardByName.useQuery(
    { name: initialBoard.name },
    {
      initialData: initialBoard,
      structuralSharing: false,
      // The route already fetched this board, so keep it fresh long enough to
      // avoid an immediate duplicate request while still surfacing remote edits
      // when a user later returns to the board.
      staleTime: 30_000,
      // A refetch would replace the unsaved changes of edit mode with the saved board.
      refetchOnWindowFocus: !isEditMode,
      refetchOnReconnect: !isEditMode,
    },
  );
  const [editingLayoutId, setEditingLayoutId] = useState<string | null>(null);
  const currentLayout = useSyncExternalStore(
    subscribeToViewport,
    () => getCurrentLayout(data, layoutOverrideId ?? editingLayoutId),
    () => layoutOverrideId ?? initialLayoutId,
  );

  const pathname = usePathname();
  const utils = clientApi.useUtils();

  // A refetch started just before edit mode turned on (e.g. from window focus) is not
  // covered by the refetchOnWindowFocus/refetchOnReconnect guard below, since that guard
  // only stops new refetches. Cancelling here stops that in-flight one from resolving
  // later and overwriting unsaved edit mode changes.
  useEffect(() => {
    if (isEditMode) void utils.board.getBoardByName.cancel({ name: initialBoard.name });
  }, [isEditMode, utils, initialBoard.name]);

  // Invalidate the board when the pathname changes
  // This allows to refetch the board when it might have changed - e.g. if someone else added an item
  useEffect(() => {
    return () => {
      void utils.board.getBoardByName.invalidate({ name: initialBoard.name });
    };
  }, [pathname, utils, initialBoard.name]);

  useEffect(() => {
    persistViewportWidth(getViewportWidth());
  }, []);
  const value = useMemo(
    () => ({ board: data, layoutOverrideId, currentLayout, initialViewportWidth, setEditingLayoutId }),
    [currentLayout, data, initialViewportWidth, layoutOverrideId],
  );

  return <BoardContext.Provider value={value}>{children}</BoardContext.Provider>;
};

export const useRequiredBoard = () => {
  const optionalBoard = useOptionalBoard();

  if (!optionalBoard) {
    throw new Error("Board is required");
  }

  return optionalBoard;
};

export const useOptionalBoard = () => {
  const context = useContext(BoardContext);

  return context?.board ?? null;
};

/** Keep an open configuration form attached to the grid whose coordinates it edits. */
export const usePreserveEditingLayout = (active: boolean) => {
  const context = useContext(BoardContext);
  const setEditingLayoutId = context?.setEditingLayoutId;
  const layout = context?.currentLayout;
  useLayoutEffect(() => {
    if (!active || !layout || !setEditingLayoutId) return;
    setEditingLayoutId(layout);
    return () => setEditingLayoutId(null);
  }, [active, layout, setEditingLayoutId]);
};

export const useLayoutOverride = () => useContext(BoardContext)?.layoutOverrideId ?? null;

export const getCurrentLayout = (
  board: RouterOutputs["board"]["getBoardByName"],
  layoutOverrideId: string | null = null,
) => {
  const layouts = board.layouts;
  if (layoutOverrideId && layouts.some((layout) => layout.id === layoutOverrideId)) return layoutOverrideId;

  const viewportWidth = typeof window === "undefined" ? 0 : getViewportWidth();
  return getLayoutIdForViewportWidth(layouts, viewportWidth);
};

export const useCurrentLayout = () => {
  const context = useContext(BoardContext);

  if (!context) {
    throw new Error("Board is required");
  }

  return context.currentLayout;
};

export const useInitialViewportWidth = () => {
  const context = useContext(BoardContext);

  if (!context) {
    throw new Error("Board is required");
  }

  return context.initialViewportWidth;
};

export const getBoardLayouts = (board: RouterOutputs["board"]["getBoardByName"]) =>
  board.layouts.map((layout) => layout.id);

export const useLayouts = () => {
  const board = useRequiredBoard();

  return getBoardLayouts(board);
};

const persistViewportWidth = (viewportWidth: number) => {
  document.cookie = `${boardViewportWidthCookieName}=${Math.round(viewportWidth)}; Path=/; Max-Age=31536000; SameSite=Lax`;
};

// Match viewport breakpoints even when the board starts or stops scrolling.
const getViewportWidth = () => window.innerWidth;
