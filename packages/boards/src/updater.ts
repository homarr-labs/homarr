"use client";

import { useCallback, useMemo } from "react";
import { MutationObserver, useQueryClient } from "@tanstack/react-query";
import { getMutationKey, getQueryKey } from "@trpc/react-query";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";

import { useRequiredBoard } from "./context";
import { pruneContainerDecks } from "./deck";

type Board = RouterOutputs["board"]["getHomeBoard"];
type BoardIdentity = Pick<Board, "id" | "name">;
type UpdateCallback = (previous: Board) => Board;

const getBoardIds = (board: Board) => ({
  items: board.items.map(({ id }) => id),
  sections: board.sections.map(({ id }) => id),
});

const savedIdsByDraft = new WeakMap<Board, { current: ReturnType<typeof getBoardIds> }>();

const getSavedIds = (board: Board) => {
  const saved = savedIdsByDraft.get(board);
  if (saved) return saved;
  const initial = { current: getBoardIds(board) };
  savedIdsByDraft.set(board, initial);
  return initial;
};

export const useBoardSaveOptions = (id: string) => {
  const utils = clientApi.useUtils();
  return useMemo(
    () => ({
      mutationKey: getMutationKey(clientApi.board.saveBoard),
      scope: { id: `board-save:${id}` },
      mutationFn: async (board: Board) => {
        const savedIds = getSavedIds(board);
        await utils.client.board.saveBoard.mutate({
          id: board.id,
          items: board.items,
          sections: board.sections,
          expectedIds: savedIds.current,
        });
        savedIds.current = getBoardIds(board);
      },
    }),
    [id, utils],
  );
};

const useBoardUpdater = ({ id, name }: BoardIdentity) => {
  const utils = clientApi.useUtils();
  const queryClient = useQueryClient();
  const { queryHash } = queryClient.defaultQueryOptions({
    queryKey: getQueryKey(clientApi.board.getBoardByName, { name }, "query"),
  });
  const query = queryClient.getQueryCache().get<Board>(queryHash);

  // Retained actions belong to this query instance, even after leaving its Board.
  // Removing it on rename/delete expires those actions without following a new name.
  const isTargetAvailable = useCallback(
    () =>
      query !== undefined &&
      queryClient.getQueryCache().get(query.queryHash) === query &&
      query.state.data?.id === id &&
      query.state.data.name === name,
    [id, name, query, queryClient],
  );

  const updateBoard = useCallback(
    (updater: UpdateCallback) => {
      if (!isTargetAvailable()) return undefined;

      if (query && query.state.fetchStatus !== "idle") {
        void queryClient.cancelQueries({ queryKey: query.queryKey, exact: true });
      }
      let original: Board | undefined;
      utils.board.getBoardByName.setData({ name }, (previous) => {
        if (!previous || previous.id !== id || previous.name !== name) return undefined;
        const updatedBoard = pruneContainerDecks(updater(previous));
        if (updatedBoard.id !== id || updatedBoard.name !== name) return undefined;
        original = previous;
        return updatedBoard;
      });

      // Read the stored snapshot: structural sharing can replace the updater's object.
      if (!original) return undefined;
      const stored = utils.board.getBoardByName.getData({ name });
      if (stored) savedIdsByDraft.set(stored, getSavedIds(original));
      return stored;
    },
    [id, isTargetAvailable, name, query, queryClient, utils],
  );

  return { updateBoard, isTargetAvailable, query };
};

export const useUpdateBoard = () => {
  const board = useRequiredBoard();
  const { updateBoard } = useBoardUpdater(board);

  return {
    updateBoard,
  };
};

export const useExpireBoardActions = () => {
  const queryClient = useQueryClient();

  return useCallback(
    (boardId: string) => {
      const cachedBoards = queryClient.getQueriesData<Board>({
        queryKey: getQueryKey(clientApi.board.getBoardByName),
      });
      for (const [queryKey, board] of cachedBoards) {
        if (board?.id === boardId) queryClient.removeQueries({ queryKey, exact: true });
      }
    },
    [queryClient],
  );
};

interface PersistBoardOptions {
  onError?: (error: unknown) => void;
  keepDraftOnError?: boolean;
}

export const usePersistBoard = ({ id, name }: BoardIdentity) => {
  const utils = clientApi.useUtils();
  const queryClient = useQueryClient();
  const { updateBoard, isTargetAvailable, query } = useBoardUpdater({ id, name });
  const saveOptions = useBoardSaveOptions(id);

  const updateAndPersistBoard = useCallback(
    (updater: UpdateCallback, options?: PersistBoardOptions) => {
      const persistedBoard = updateBoard(updater);
      if (!persistedBoard) return undefined;
      // Equivalent newer writes can keep the same object, so also track its revision.
      const dataUpdateCount = query?.state.dataUpdateCount;

      // Freeze each save's scope rather than retaining a hook observer whose
      // options could switch to another Board before a delayed action runs.
      const mutation = new MutationObserver(queryClient, {
        ...saveOptions,
        mutationFn: (snapshot: Board) => (isTargetAvailable() ? saveOptions.mutationFn(snapshot) : Promise.resolve()),
      });

      void mutation
        .mutate(persistedBoard)
        .catch((error: unknown) => {
          if (
            !options?.keepDraftOnError &&
            isTargetAvailable() &&
            query?.state.data === persistedBoard &&
            query.state.dataUpdateCount === dataUpdateCount
          ) {
            void utils.board.getBoardByName.invalidate({ name });
          }
          options?.onError?.(error);
        })
        .finally(() => mutation.reset());

      return persistedBoard;
    },
    [isTargetAvailable, name, query, queryClient, saveOptions, updateBoard, utils],
  );

  return { updateAndPersistBoard };
};
