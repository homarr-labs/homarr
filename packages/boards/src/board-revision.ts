"use client";

import { useLayoutEffect } from "react";
import { matchMutation, replaceEqualDeep, useQueryClient } from "@tanstack/react-query";
import { getMutationKey, getQueryKey } from "@trpc/react-query";

import { clientApi } from "@homarr/api/client";
import { isRecord } from "@homarr/common";

import type { Board } from "./layout-data";

interface PendingWidgetSave {
  query: object;
  saved: BoardRevision["saved"];
  itemId: string;
  options: Record<string, unknown>;
  earlierSaves: WeakSet<Board>;
  undoItems?: Board["items"];
}

interface BoardRevision {
  saved: { current: string; board: Board; edits: number };
  updates?: Map<string, Record<string, unknown>>;
}

const revisionByDraft = new WeakMap<object, BoardRevision>();
const reconciledDrafts = new WeakMap<Board, { current: Board }>();
const pendingWidgetSaves = new WeakMap<object, PendingWidgetSave>();

export const getPendingWidgetSave = (mutation: object, saved: BoardRevision["saved"]) => {
  const pending = pendingWidgetSaves.get(mutation);
  if (pending?.saved === saved) return pending;
};

export const getReconciledDraft = (board: Board) => reconciledDrafts.get(board)?.current ?? board;

export const getBoardRevision = (board: Board): BoardRevision => {
  const revision = revisionByDraft.get(board);
  if (revision) return revision;
  const initial: BoardRevision = { saved: { current: board.contentRevision, board, edits: 0 } };
  revisionByDraft.set(board, initial);
  return initial;
};

export const inheritBoardRevision = (previous: Board, draft: Board) => {
  const revision = getBoardRevision(previous);
  revision.saved.edits += 1;
  revisionByDraft.set(draft, revision);
};

const reconcileWidgetSave = (board: Board, source: PendingWidgetSave, patch: Record<string, unknown>) => {
  const draft = getReconciledDraft(board);
  const index = draft.items.findIndex((item) => item.id === source.itemId);
  const removedIndex = source.undoItems?.findIndex((item) => item.id === source.itemId) ?? -1;
  const item = draft.items[index] ?? source.undoItems?.[removedIndex];
  if (!item) return;
  const previous = getBoardRevision(board).updates?.get(item.id);
  const missing = Object.entries(patch).filter(([key, value]) => {
    if (item.options[key] === value) return false;
    if (source.earlierSaves.has(board) || source.options[key] === item.options[key]) return true;
    return (
      source.options[key] !== value && previous && Object.hasOwn(previous, key) && previous[key] === item.options[key]
    );
  });
  if (!missing.length) return;
  const updated = { ...item, options: { ...item.options, ...Object.fromEntries(missing) } };
  if (index < 0 && source.undoItems) {
    source.undoItems[removedIndex] = updated;
    return;
  }
  const next = { ...draft, items: draft.items.with(index, updated) };
  const snapshot = reconciledDrafts.get(board) ?? { current: board };
  snapshot.current = next;
  reconciledDrafts.set(board, snapshot);
  reconciledDrafts.set(next, snapshot);
};

export const useTrackWidgetSaves = ({ id, name }: Board) => {
  const utils = clientApi.useUtils();
  const client = useQueryClient();
  useLayoutEffect(() => {
    const save = getMutationKey(clientApi.board.saveBoard);
    const queryKey = getQueryKey(clientApi.board.getBoardByName, { name }, "query");
    const options = getMutationKey(clientApi.widget.options.saveItemOptions);
    const notebook = getMutationKey(clientApi.widget.notebook.updateContent);
    return client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated") return;
      const { type } = event.action;
      if (type !== "pending" && type !== "success" && type !== "error") return;
      const { mutation } = event;
      const input: unknown = mutation.state.variables;
      if (!isRecord(input) || input.boardId !== id || typeof input.itemId !== "string") return;
      let patch: Record<string, unknown>;
      if (matchMutation({ mutationKey: options, exact: true }, mutation) && isRecord(input.newOptions)) {
        patch = input.newOptions;
      } else if (matchMutation({ mutationKey: notebook, exact: true }, mutation) && typeof input.content === "string") {
        patch = { content: input.content };
      } else return;

      const query = client.getQueryCache().find<Board>({ queryKey, exact: true });
      const board = query?.state.data;
      if (!query || board?.id !== id) return;
      const revision = getBoardRevision(board);
      const draft = getReconciledDraft(board);
      const saving = client
        .getMutationCache()
        .findAll({ mutationKey: save, exact: true, status: "pending" })
        .flatMap((active) => [active.state.variables, active.meta?.rollbackBoard])
        .filter((value): value is Board => isRecord(value) && revisionByDraft.get(value)?.saved === revision.saved);
      if (type === "pending") {
        void utils.board.getBoardByName.cancel({ name });
        const item =
          draft.items.find((candidate) => candidate.id === input.itemId) ??
          revision.saved.board.items.find((candidate) => candidate.id === input.itemId);
        if (item) {
          pendingWidgetSaves.set(mutation, {
            query,
            saved: revision.saved,
            itemId: item.id,
            options: item.options,
            earlierSaves: new WeakSet(saving),
          });
        }
        return;
      }
      const source = pendingWidgetSaves.get(mutation);
      pendingWidgetSaves.delete(mutation);
      if (type === "error" || source?.query !== query) return;
      if (source.saved !== revision.saved) {
        if (!isRecord(input.newOptions)) return;
        const item = revision.saved.board.items.find((candidate) => candidate.id === source.itemId);
        if (!item || Object.keys(patch).some((key) => item.options[key] !== source.options[key])) return;
      }
      const updates = new Map(revision.updates);
      updates.set(input.itemId, { ...updates.get(input.itemId), ...patch });
      const confirmed = { saved: revision.saved, updates };
      for (const snapshot of new Set([...saving, board])) {
        reconcileWidgetSave(snapshot, source, patch);
        revisionByDraft.set(snapshot, confirmed);
        revisionByDraft.set(getReconciledDraft(snapshot), confirmed);
      }
      const next = getReconciledDraft(board);
      if (next === draft) return;
      void utils.board.getBoardByName.cancel({ name });
      utils.board.getBoardByName.setData({ name }, next);
    });
  }, [client, id, name, utils]);
};

const byId = (left: { id: string }, right: { id: string }) => left.id.localeCompare(right.id);
const byLayoutId = (left: { layoutId: string }, right: { layoutId: string }) =>
  left.layoutId.localeCompare(right.layoutId);

const sharedContent = (board: Board, updates?: BoardRevision["updates"]) => ({
  layouts: board.layouts,
  sections: board.sections.toSorted(byId).map((section) => {
    if (section.kind === "empty") return section;
    const { collapsed: _, layouts, ...shared } = section;
    return { ...shared, layouts: layouts.toSorted(byLayoutId) };
  }),
  items: board.items.toSorted(byId).map((item) => ({
    ...item,
    integrationIds: item.integrationIds.toSorted(),
    layouts: item.layouts.toSorted(byLayoutId),
    options: { ...item.options, ...updates?.get(item.id) },
  })),
});

export const matchesWidgetSaves = (revision: BoardRevision, current: Board) => {
  const base = revision.saved.board;
  if (base.id !== current.id || base.name !== current.name) return false;
  const expected = sharedContent(base, revision.updates);
  return replaceEqualDeep(expected, sharedContent(current)) === expected;
};
