"use client";

import { useCallback, useMemo } from "react";
import { MutationObserver, replaceEqualDeep, useQueryClient } from "@tanstack/react-query";
import { getMutationKey, getQueryKey } from "@trpc/react-query";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";

import { getBoardRevision, getReconciledDraft, inheritBoardRevision, matchesWidgetSaves } from "./board-revision";
import { useRequiredBoard } from "./context";
import { pruneContainerDecks } from "./deck";

export { getReconciledDraft } from "./board-revision";

type Board = RouterOutputs["board"]["getHomeBoard"];
type BoardIdentity = Pick<Board, "id" | "name">;
type UpdateCallback = (previous: Board) => Board | null;

export class BoardSaveConflictError extends Error {}

export const useBoardSaveOptions = (id: string) => {
  const utils = clientApi.useUtils();
  return useMemo(
    () => ({
      mutationKey: getMutationKey(clientApi.board.saveBoard),
      scope: { id: `board-save:${id}` },
      mutationFn: async (draft: Board) => {
        const revision = getBoardRevision(draft);
        const board = getReconciledDraft(draft);
        let expectedRevision = revision.saved.current;
        if (revision.updates) {
          const current = await utils.client.board.getBoardByName.query({ name: board.name });
          if (!matchesWidgetSaves(revision, current)) throw new BoardSaveConflictError();
          expectedRevision = current.contentRevision;
        }
        const saved = await utils.client.board.saveBoard.mutate({
          id: board.id,
          items: board.items,
          sections: board.sections,
          expectedRevision,
        });
        if (saved) {
          revision.saved.current = saved.contentRevision;
          revision.saved.board = board;
          delete revision.updates;
        }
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
    (updater: UpdateCallback, source?: Board) => {
      if (!isTargetAvailable()) return undefined;
      if (source && query?.state.data && getBoardRevision(source).saved !== getBoardRevision(query.state.data).saved) {
        return undefined;
      }

      if (query && query.state.fetchStatus !== "idle") {
        void queryClient.cancelQueries({ queryKey: query.queryKey, exact: true });
      }
      let draft: Board | undefined;
      utils.board.getBoardByName.setData({ name }, (previous) => {
        if (!previous || previous.id !== id || previous.name !== name) return undefined;
        const current = getReconciledDraft(previous);
        const updated = updater(current);
        if (!updated) return undefined;
        const updatedBoard = pruneContainerDecks(updated);
        if (updatedBoard.id !== id || updatedBoard.name !== name) return undefined;
        draft = replaceEqualDeep(current, updatedBoard);
        if (source && draft === current) return undefined;
        inheritBoardRevision(previous, draft);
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
      const rollbackBoard = options?.keepDraftOnError ? undefined : query?.state.data;
      const persistedBoard = updateBoard(updater);
      if (!persistedBoard) return undefined;
      const { saved } = getBoardRevision(persistedBoard);
      const edits = saved.edits;

      // Freeze each save's scope rather than retaining a hook observer whose
      // options could switch to another Board before a delayed action runs.
      const mutation = new MutationObserver(queryClient, {
        ...saveOptions,
        meta: { rollbackBoard },
        mutationFn: (snapshot: Board) => (isTargetAvailable() ? saveOptions.mutationFn(snapshot) : Promise.resolve()),
      });

      void mutation
        .mutate(persistedBoard)
        .catch((error: unknown) => {
          if (
            rollbackBoard &&
            isTargetAvailable() &&
            query?.state.data === getReconciledDraft(persistedBoard) &&
            saved.edits === edits
          ) {
            utils.board.getBoardByName.setData({ name }, getReconciledDraft(rollbackBoard));
            void utils.board.getBoardByName.invalidate({ name });
          }
          options?.onError?.(error);
        })
        .finally(() => mutation.reset());

      return persistedBoard;
    },
    [isTargetAvailable, name, query, queryClient, saveOptions, updateBoard, utils],
  );

  const getCurrentDraft = (source: Board) => {
    const board = query?.state.data;
    if (!board || !isTargetAvailable()) return;
    const current = getReconciledDraft(board);
    if (getReconciledDraft(source) === current) return current;
  };

  const captureItemsForUndo = (board: Board, ids: ReadonlySet<string>) => {
    const items = board.items.filter((item) => ids.has(item.id));
    const { pending } = getBoardRevision(board).saved;
    for (const mutation of queryClient.getMutationCache().findAll({ status: "pending" })) {
      const save = pending.get(mutation);
      if (save && ids.has(save.itemId)) save.undoItems = items;
    }
    return items;
  };

  return { updateAndPersistBoard, getCurrentDraft, captureItemsForUndo };
};
