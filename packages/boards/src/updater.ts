"use client";

import { useCallback, useMemo } from "react";
import type { MutationCache } from "@tanstack/react-query";
import { MutationObserver, replaceEqualDeep, useQueryClient } from "@tanstack/react-query";
import { getMutationKey, getQueryKey } from "@trpc/react-query";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";
import { createId, isRecord } from "@homarr/common";

import {
  getBoardRevision,
  getPendingWidgetSave,
  getReconciledDraft,
  inheritBoardRevision,
  matchesWidgetSaves,
  reconcileCreatedItems,
} from "./board-revision";
import { useRequiredBoard } from "./context";
import { pruneContainerDecks } from "./deck";

export { getReconciledDraft } from "./board-revision";

export const getBoardSaveBaseline = (board: Board) => getBoardRevision(board).saved.board;

export const getBoardSaveScope = (id: string) => `board-save:${id}`;

// A widget save can finish while the item is absent from the draft. Only replay
// confirmed fields that the editor had not changed before removing the item.
export const getItemsForLayoutRestore = (snapshot: Board, current: Board) => {
  const { saved, updates } = getBoardRevision(current);
  if (!updates?.size) return snapshot.items;
  const previous = getBoardRevision(snapshot).updates;
  const present = new Set(current.items.map(({ id }) => id));
  return snapshot.items.map((item) => {
    const patch = updates.get(item.id);
    if (!patch || present.has(item.id)) return item;
    const original = saved.board.items.find(({ id }) => id === item.id);
    if (!original || original.instanceId !== item.instanceId) return item;
    const earlier = previous?.get(item.id);
    const fields = Object.entries(patch).filter(([key]) => {
      const expected = earlier && Object.hasOwn(earlier, key) ? earlier[key] : original.options[key];
      return replaceEqualDeep(item.options[key], expected) === item.options[key];
    });
    return { ...item, options: { ...item.options, ...Object.fromEntries(fields) } };
  });
};

type Board = RouterOutputs["board"]["getHomeBoard"];
type BoardIdentity = Pick<Board, "id" | "name">;
type UpdateCallback = (previous: Board) => Board | null;

export class BoardSaveConflictError extends Error {}

const isBoardRevision = (value: unknown) => typeof value === "string" && value.length === 64;

export const isSaveConflict = (error: unknown) =>
  error instanceof BoardSaveConflictError ||
  (isRecord(error) && isRecord(error.data) && error.data.code === "CONFLICT");

export const isRefusedSave = (error: unknown) =>
  isSaveConflict(error) ||
  (isRecord(error) && isRecord(error.data) && typeof error.data.httpStatus === "number" && error.data.httpStatus < 500);

const waitForWidgetSaveAsync = (cache: MutationCache, draft: Board) => {
  const { saved } = getBoardRevision(draft);
  const active = new Set(
    cache.findAll({
      status: "pending",
      predicate: (mutation) => !mutation.state.isPaused && !!getPendingWidgetSave(mutation, saved),
    }),
  );
  if (!active.size) return;

  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timeout);
      unsubscribe();
      resolve();
    };
    const timeout = setTimeout(finish, 3000);
    const unsubscribe = cache.subscribe(({ type, mutation }) => {
      if (!mutation || (type !== "removed" && mutation.state.status === "pending" && !mutation.state.isPaused)) return;
      if (active.delete(mutation) && (mutation.state.status === "success" || !active.size)) finish();
    });
  });
};

export const useBoardSaveOptions = (id: string) => {
  const utils = clientApi.useUtils();
  const client = useQueryClient();
  return useMemo(() => {
    const saveAsync = async (draft: Board) => {
      const revision = getBoardRevision(draft);
      const board = getReconciledDraft(draft);
      if (!isBoardRevision(revision.saved.current)) throw new BoardSaveConflictError();
      if (revision.updates) {
        const current = await utils.client.board.getBoardByName.query({ name: board.name });
        if (
          getBoardRevision(draft) !== revision ||
          !isBoardRevision(current.contentRevision) ||
          current.lastEditorRevision !== revision.saved.lastEditorRevision ||
          !matchesWidgetSaves(revision, current)
        ) {
          throw new BoardSaveConflictError();
        }
        revision.saved.current = current.contentRevision;
        revision.saved.board = current;
        delete revision.updates;
      }
      const input = {
        id: board.id,
        items: board.items,
        sections: board.sections,
        expectedRevision: revision.saved.current,
        includeCreatedItems: true,
        saveId: createId(),
      };
      const acknowledge = (saved: RouterOutputs["board"]["saveEditorBoard"]) => {
        delete revision.saved.recover;
        revision.saved.current = saved.contentRevision;
        revision.saved.lastEditorRevision = saved.contentRevision;
        revision.saved.board = board;
        if (!saved.createdItems) return;
        const latest = utils.board.getBoardByName.getData({ name: board.name });
        const next = reconcileCreatedItems(client.getMutationCache(), board, latest, saved.createdItems);
        if (next && next !== latest) utils.board.getBoardByName.setData({ name: board.name }, next);
      };
      let saved: RouterOutputs["board"]["saveEditorBoard"];
      try {
        saved = await utils.client.board.saveEditorBoard.mutate(input);
        if (!isBoardRevision(saved?.contentRevision)) throw new Error("Missing board save revision");
      } catch (error) {
        if (isRefusedSave(error)) throw error;
        revision.saved.recover = async (retryingDraft) => {
          const result = await utils.client.board.recoverBoardSave.mutate(input).catch((failure: unknown) => {
            if (!isRefusedSave(failure)) throw failure;
            delete revision.saved.recover;
            return null;
          });
          if (!result || !isBoardRevision(result.contentRevision)) return false;
          if ("changed" in result) {
            const confirmed = getBoardRevision(retryingDraft);
            if (confirmed.saved !== revision.saved || !confirmed.updates) throw new BoardSaveConflictError();
            const current = await utils.client.board.getBoardByName.query({ name: board.name });
            if (
              !isBoardRevision(current.contentRevision) ||
              current.lastEditorRevision !== result.contentRevision ||
              !matchesWidgetSaves(getBoardRevision(retryingDraft), current, board, result.createdItems)
            ) {
              throw new BoardSaveConflictError();
            }
          }
          acknowledge(result);
          return true;
        };
        if (await revision.saved.recover(draft).catch(() => false)) return;
        throw error;
      }
      acknowledge(saved);
    };

    return {
      mutationKey: getMutationKey(clientApi.board.saveEditorBoard),
      scope: { id: getBoardSaveScope(id) },
      mutationFn: async (draft: Board) => {
        const revision = getBoardRevision(draft);
        if (revision.saved.recover) await revision.saved.recover(draft);
        try {
          await saveAsync(draft);
        } catch (error) {
          if (!isSaveConflict(error)) throw error;
          if (revision.saved.recover && (await revision.saved.recover(draft))) return saveAsync(draft);
          if (getBoardRevision(draft) === revision) await waitForWidgetSaveAsync(client.getMutationCache(), draft);
          const confirmed = getBoardRevision(draft);
          const current = utils.board.getBoardByName.getData({ name: draft.name });
          if (
            confirmed === revision ||
            !confirmed.updates ||
            !current ||
            getBoardRevision(current).saved !== revision.saved
          ) {
            throw error;
          }
          await saveAsync(draft);
        }
      },
    };
  }, [client, id, utils]);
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
            delete saved.recover;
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
    const { saved } = getBoardRevision(board);
    for (const mutation of queryClient.getMutationCache().findAll({ status: "pending" })) {
      const save = getPendingWidgetSave(mutation, saved, query);
      if (save && ids.has(save.itemId)) save.undoItems = items;
    }
    return items;
  };

  return { updateAndPersistBoard, getCurrentDraft, captureItemsForUndo };
};
