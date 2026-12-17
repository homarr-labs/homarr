"use client";

import { useLayoutEffect } from "react";
import { matchMutation, replaceEqualDeep, useQueryClient } from "@tanstack/react-query";
import { getMutationKey } from "@trpc/react-query";

import { clientApi } from "@homarr/api/client";
import { isRecord } from "@homarr/common";

import type { Board } from "./layout-data";

interface BoardRevision {
  saved: { current: string; board: Board };
  updates?: Map<string, Record<string, unknown>>;
}

const revisionByDraft = new WeakMap<Board, BoardRevision>();

export const getBoardRevision = (board: Board): BoardRevision => {
  const revision = revisionByDraft.get(board);
  if (revision) return revision;
  const initial = { saved: { current: board.contentRevision, board } };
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
    const options = getMutationKey(clientApi.widget.options.saveItemOptions);
    const notebook = getMutationKey(clientApi.widget.notebook.updateContent);
    const started = new WeakMap<object, BoardRevision["saved"]>();
    return client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || (event.action.type !== "pending" && event.action.type !== "success")) return;
      const { mutation } = event;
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
      if (event.action.type === "pending") {
        started.set(mutation, revision.saved);
        return;
      }
      if (started.get(mutation) !== revision.saved) return;
      const updates = new Map(revision.updates);
      updates.set(input.itemId, { ...updates.get(input.itemId), ...patch });
      revisionByDraft.set(board, { saved: revision.saved, updates });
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
