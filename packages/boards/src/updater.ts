"use client";

import { useCallback, useMemo } from "react";
import { MutationObserver, replaceEqualDeep, useQueryClient } from "@tanstack/react-query";
import { getMutationKey, getQueryKey } from "@trpc/react-query";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";

import { useRequiredBoard } from "./context";
import { pruneContainerDecks } from "./deck";

type Board = RouterOutputs["board"]["getHomeBoard"];
type BoardIdentity = Pick<Board, "id" | "name">;
type UpdateCallback = (previous: Board) => Board;

const revisionByDraft = new WeakMap<Board, { current: string }>();

const getSavedRevision = (board: Board) => {
  const saved = revisionByDraft.get(board);
  if (saved) return saved;
  const initial = { current: board.contentRevision };
  revisionByDraft.set(board, initial);
  return initial;
};

export const useBoardSaveOptions = (id: string) => {
  const utils = clientApi.useUtils();
  return useMemo(
    () => ({
      mutationKey: getMutationKey(clientApi.board.saveBoard),
      scope: { id: `board-save:${id}` },
      mutationFn: async (board: Board) => {
        const revision = getSavedRevision(board);
        const saved = await utils.client.board.saveBoard.mutate({
          id: board.id,
          items: board.items,
          sections: board.sections,
          expectedRevision: revision.current,
        });
        if (saved) revision.current = saved.contentRevision;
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
      let draft: Board | undefined;
      utils.board.getBoardByName.setData({ name }, (previous) => {
        if (!previous || previous.id !== id || previous.name !== name) return undefined;
        const updatedBoard = pruneContainerDecks(updater(previous));
        if (updatedBoard.id !== id || updatedBoard.name !== name) return undefined;
        draft = replaceEqualDeep(previous, updatedBoard);
        revisionByDraft.set(draft, getSavedRevision(previous));
        return draft;
      });
      return draft;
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
      const previous = query?.state.data;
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
            utils.board.getBoardByName.setData({ name }, previous);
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
