"use client";

import { useLayoutEffect } from "react";
import { matchMutation, replaceEqualDeep, useQueryClient } from "@tanstack/react-query";
import { getMutationKey } from "@trpc/react-query";

import { clientApi } from "@homarr/api/client";
import { isRecord } from "@homarr/common";

import type { Board } from "./layout-data";

interface PendingWidgetSave {
  itemId: string;
  options: Record<string, unknown>;
  undoItems?: Board["items"];
}

interface BoardRevision {
  saved: { current: string; board: Board; pending: WeakMap<object, PendingWidgetSave> };
  updates?: Map<string, Record<string, unknown>>;
}

const revisionByDraft = new WeakMap<Board, BoardRevision>();
const reconciledDrafts = new WeakMap<Board, Board>();

export const getReconciledDraft = (board: Board) => reconciledDrafts.get(board) ?? board;

export const getBoardRevision = (board: Board): BoardRevision => {
  const revision = revisionByDraft.get(board);
  if (revision) return revision;
  const initial: BoardRevision = { saved: { current: board.contentRevision, board, pending: new WeakMap() } };
  revisionByDraft.set(board, initial);
  return initial;
};

export const inheritBoardRevision = (previous: Board, draft: Board) => {
  revisionByDraft.set(draft, getBoardRevision(previous));
};

export const useTrackWidgetSaves = ({ id, name }: Board) => {
  const utils = clientApi.useUtils();
  const client = useQueryClient();
  useLayoutEffect(() => {
    const save = getMutationKey(clientApi.board.saveBoard);
    const options = getMutationKey(clientApi.widget.options.saveItemOptions);
    const notebook = getMutationKey(clientApi.widget.notebook.updateContent);
    return client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated") return;
      const { type } = event.action;
      if (type !== "pending" && type !== "success" && type !== "error") return;
      const { mutation } = event;
      if (type === "success" && matchMutation({ mutationKey: save, exact: true }, mutation)) {
        const current = utils.board.getBoardByName.getData({ name });
        if (current?.id !== id || current !== mutation.state.variables) return;
        const next = getReconciledDraft(current);
        if (next !== current) utils.board.getBoardByName.setData({ name }, next);
        return;
      }
      const input: unknown = mutation.state.variables;
      if (!isRecord(input) || input.boardId !== id || typeof input.itemId !== "string") return;
      let patch: Record<string, unknown>;
      if (matchMutation({ mutationKey: options, exact: true }, mutation) && isRecord(input.newOptions)) {
        patch = input.newOptions;
      } else if (matchMutation({ mutationKey: notebook, exact: true }, mutation) && typeof input.content === "string") {
        patch = { content: input.content };
      } else return;

      const board = utils.board.getBoardByName.getData({ name });
      if (board?.id !== id) return;
      const revision = getBoardRevision(board);
      const draft = getReconciledDraft(board);
      const { pending } = revision.saved;
      if (type === "pending") {
        const item = draft.items.find((candidate) => candidate.id === input.itemId);
        if (item) pending.set(mutation, { itemId: item.id, options: item.options });
        return;
      }
      const source = pending.get(mutation);
      pending.delete(mutation);
      if (!source || type === "error") return;
      const updates = new Map(revision.updates);
      updates.set(input.itemId, { ...updates.get(input.itemId), ...patch });
      revisionByDraft.set(board, { saved: revision.saved, updates });

      const index = draft.items.findIndex((item) => item.id === source.itemId);
      const removedIndex = source.undoItems?.findIndex((item) => item.id === source.itemId) ?? -1;
      const item = draft.items[index] ?? source.undoItems?.[removedIndex];
      if (!item) return;
      const before = source.options;
      const local = board.items[index]?.options;
      const missing = Object.entries(patch).filter(([key, value]) => {
        if (item.options[key] === value) return false;
        return before[key] === item.options[key] || (local && before[key] === local[key]);
      });
      if (!missing.length) return;
      const updated = { ...item, options: { ...item.options, ...Object.fromEntries(missing) } };
      if (index < 0 && source.undoItems) {
        source.undoItems[removedIndex] = updated;
        return;
      }
      const next = { ...board, items: draft.items.with(index, updated) };
      reconciledDrafts.set(board, next);
      inheritBoardRevision(board, next);
      void utils.board.getBoardByName.cancel({ name });
      const savingDraft = client.isMutating({
        mutationKey: save,
        exact: true,
        predicate: (active) => active.state.variables === board,
      });
      if (savingDraft) return;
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
