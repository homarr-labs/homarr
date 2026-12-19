"use client";

import { useLayoutEffect } from "react";
import type { MutationCache, Query } from "@tanstack/react-query";
import { matchMutation, replaceEqualDeep, useMutationState, useQueryClient } from "@tanstack/react-query";
import { getMutationKey, getQueryKey } from "@trpc/react-query";

import type { RouterInputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";
import { isRecord } from "@homarr/common";

import type { Board } from "./layout-data";

interface PendingWidgetSave {
  query: Query<Board>;
  saved: BoardRevision["saved"];
  confirming?: Board;
  preferenceUserId?: string;
  itemId: string;
  instanceId: string | null | undefined;
  options: Record<string, unknown>;
  earlierSaves: WeakSet<Board>;
  undoItems?: Board["items"];
}

interface BoardRevision {
  saved: {
    current: string;
    lastEditorRevision?: string;
    board: Board;
    edits: number;
    recover?: (draft: Board) => Promise<boolean>;
  };
  updates?: Map<string, Record<string, unknown>>;
}

const revisionByDraft = new WeakMap<object, BoardRevision>();
const reconciledDrafts = new WeakMap<Board, { current: Board }>();
const pendingWidgetSaves = new WeakMap<object, PendingWidgetSave>();

export const getPendingWidgetSave = (mutation: object, saved: BoardRevision["saved"], query?: object) => {
  const pending = pendingWidgetSaves.get(mutation);
  if (pending && (pending.saved === saved || pending.confirming === saved.board || pending.query === query))
    return pending;
};

const matchesOriginalOptions = (
  item: Board["items"][number],
  source: PendingWidgetSave,
  patch: Record<string, unknown>,
) => Object.keys(patch).every((key) => replaceEqualDeep(item.options[key], source.options[key]) === item.options[key]);

export const usePendingWidgetPreferences = (board: Board | null, itemId?: string, userId?: string) => {
  const client = useQueryClient();
  const pending = useMutationState({
    filters: { mutationKey: getMutationKey(clientApi.widget.options.saveGuardedItemOptions), status: "pending" },
    select: (mutation) => mutation,
  });
  if (!board || !itemId || !userId || !pending.length) return;
  const item = board.items.find((candidate) => candidate.id === itemId);
  if (!item) return;
  for (const mutation of pending) {
    const source = pendingWidgetSaves.get(mutation);
    if (source?.preferenceUserId !== userId || source.itemId !== itemId || source.instanceId !== item.instanceId)
      continue;
    if (source.query.state.data !== board || client.getQueryCache().get(source.query.queryHash) !== source.query)
      continue;
    const input = mutation.state.variables;
    if (!isRecord(input) || !isRecord(input.newOptions)) continue;
    if (!matchesOriginalOptions(item, source, input.newOptions)) return {};
    return input.newOptions;
  }
};

export const getReconciledDraft = (board: Board) => reconciledDrafts.get(board)?.current ?? board;

export const getBoardRevision = (board: Board): BoardRevision => {
  const revision = revisionByDraft.get(board);
  if (revision) return revision;
  const initial: BoardRevision = {
    saved: { current: board.contentRevision, lastEditorRevision: board.lastEditorRevision, board, edits: 0 },
  };
  revisionByDraft.set(board, initial);
  return initial;
};

export const inheritBoardRevision = (previous: Board, draft: Board) => {
  const revision = getBoardRevision(previous);
  revision.saved.edits += 1;
  revisionByDraft.set(draft, revision);
};

const setReconciledDraft = (board: Board, next: Board) => {
  const snapshot = reconciledDrafts.get(board) ?? { current: board };
  snapshot.current = next;
  reconciledDrafts.set(board, snapshot);
  reconciledDrafts.set(next, snapshot);
  revisionByDraft.set(next, getBoardRevision(board));
};

const getSavingDrafts = (cache: MutationCache, saved: BoardRevision["saved"]) =>
  cache
    .findAll({ mutationKey: getMutationKey(clientApi.board.saveEditorBoard), exact: true, status: "pending" })
    .flatMap((active) => [active.state.variables, active.meta?.rollbackBoard])
    .filter((value): value is Board => isRecord(value) && revisionByDraft.get(value)?.saved === saved);

const withCreatedItems = (draft: Board, instances: Map<string, string>) => {
  const items = draft.items.map((item) => {
    const instanceId = instances.get(item.id);
    if (!instanceId || instanceId === item.instanceId) return item;
    return { ...item, instanceId };
  });
  if (items.every((item, index) => item === draft.items[index])) return draft;
  return { ...draft, items };
};

export const reconcileCreatedItems = (
  cache: MutationCache,
  submitted: Board,
  latest: Board | undefined,
  created: { id: string; instanceId: string }[],
) => {
  const { saved } = getBoardRevision(submitted);
  const instances = new Map(created.map(({ id, instanceId }) => [id, instanceId]));
  const drafts = new Set([submitted, ...getSavingDrafts(cache, saved)]);
  if (latest && getBoardRevision(latest).saved === saved) drafts.add(latest);
  for (const board of drafts) {
    const draft = getReconciledDraft(board);
    const next = withCreatedItems(draft, instances);
    if (next !== draft) setReconciledDraft(board, next);
  }
  saved.board = getReconciledDraft(submitted);
  if (latest && drafts.has(latest)) return getReconciledDraft(latest);
};

const reconcileWidgetSave = (board: Board, source: PendingWidgetSave, patch: Record<string, unknown>) => {
  const draft = getReconciledDraft(board);
  const index = draft.items.findIndex((item) => item.id === source.itemId);
  const removedIndex = source.undoItems?.findIndex((item) => item.id === source.itemId) ?? -1;
  const item = draft.items[index] ?? source.undoItems?.[removedIndex];
  if (!item || item.instanceId !== source.instanceId) return;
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
  setReconciledDraft(board, { ...draft, items: draft.items.with(index, updated) });
};

const confirmWidgetSave = (
  cache: MutationCache,
  board: Board,
  source: PendingWidgetSave,
  patch: Record<string, unknown>,
) => {
  const { saved, updates: previous } = getBoardRevision(board);
  const updates = new Map(previous);
  updates.set(source.itemId, { ...updates.get(source.itemId), ...patch });
  const confirmed = { saved, updates };
  const before = getReconciledDraft(board);
  for (const snapshot of new Set([...getSavingDrafts(cache, saved), board])) {
    reconcileWidgetSave(snapshot, source, patch);
    revisionByDraft.set(snapshot, confirmed);
    revisionByDraft.set(getReconciledDraft(snapshot), confirmed);
  }
  const next = getReconciledDraft(board);
  if (next !== before) return next;
};

export const useVerifyNotebookSave = () => {
  const utils = clientApi.useUtils();
  const client = useQueryClient();
  return async (input: RouterInputs["widget"]["options"]["saveGuardedItemOptions"]) => {
    const mutation = client.getMutationCache().find({
      status: "pending",
      predicate: (candidate) => candidate.state.variables === input,
    });
    const source = mutation && pendingWidgetSaves.get(mutation);
    if (!source) return;
    const { query } = source;
    const board = query.state.data;
    if (board?.id !== input.boardId || client.getQueryCache().get(query.queryHash) !== query) return;
    if (query.state.fetchStatus !== "idle") void client.cancelQueries({ queryKey: query.queryKey, exact: true });
    const { saved } = getBoardRevision(board);
    if (source.saved === saved) return;
    const item = saved.board.items.find((candidate) => candidate.id === source.itemId);
    if (
      item?.kind !== "notebook" ||
      item.instanceId !== source.instanceId ||
      item.options.content === input.newOptions.content
    )
      return;

    const baseline = saved.board;
    source.confirming = baseline;
    const readBoard = () => utils.client.board.getBoardByName.query({ name: board.name });
    const current = await readBoard().catch((error: unknown) => {
      if (isRecord(error) && isRecord(error.data) && error.data.code !== "INTERNAL_SERVER_ERROR") return;
      if (
        client.getQueryCache().get(query.queryHash) !== query ||
        query.state.data !== board ||
        saved.board !== baseline
      )
        return;
      return readBoard().catch(() => undefined);
    });
    if (!current) {
      delete source.confirming;
      if (
        source.saved.lastEditorRevision === saved.lastEditorRevision &&
        (item.options.content ?? null) === input.expectedContent &&
        typeof input.newOptions.content === "string"
      ) {
        return { baseline, previous: input.expectedContent, content: input.newOptions.content };
      }
      return;
    }
    const note = current.items.find((candidate) => candidate.id === source.itemId);
    if (
      current.id !== board.id ||
      note?.kind !== "notebook" ||
      note.instanceId !== item.instanceId ||
      note.options.content !== input.newOptions.content
    ) {
      delete source.confirming;
      if (
        current.id === board.id &&
        current.name === board.name &&
        client.getQueryCache().get(query.queryHash) === query &&
        query.state.data === baseline &&
        saved.board === baseline &&
        !getBoardRevision(baseline).updates
      ) {
        utils.board.getBoardByName.setData({ name: board.name }, current);
      }
    }
  };
};

export const useTrackWidgetSaves = ({ id, name }: Board) => {
  const utils = clientApi.useUtils();
  const client = useQueryClient();
  useLayoutEffect(() => {
    const queryKey = getQueryKey(clientApi.board.getBoardByName, { name }, "query");
    const options = getMutationKey(clientApi.widget.options.saveItemOptions);
    const guardedOptions = getMutationKey(clientApi.widget.options.saveGuardedItemOptions);
    return client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated") return;
      const { type } = event.action;
      if (type !== "pending" && type !== "success" && type !== "error") return;
      const { mutation } = event;
      const input: unknown = mutation.state.variables;
      if (!isRecord(input) || input.boardId !== id || typeof input.itemId !== "string") return;
      const patch = input.newOptions;
      if (!isRecord(patch)) return;
      if (
        !matchMutation({ mutationKey: options, exact: true }, mutation) &&
        !matchMutation({ mutationKey: guardedOptions, exact: true }, mutation)
      )
        return;

      const query = client.getQueryCache().find<Board>({ queryKey, exact: true });
      const board = query?.state.data;
      if (!query || board?.id !== id) return;
      const revision = getBoardRevision(board);
      const draft = getReconciledDraft(board);
      if (type === "pending") {
        void utils.board.getBoardByName.cancel({ name });
        const item =
          draft.items.find((candidate) => candidate.id === input.itemId) ??
          revision.saved.board.items.find((candidate) => candidate.id === input.itemId);
        if (!item || (input.expectedInstanceId !== undefined && input.expectedInstanceId !== item.instanceId)) return;
        if (isRecord(input.expectedLayout) && input.expectedLayout.instanceId !== item.instanceId) return;
        pendingWidgetSaves.set(mutation, {
          query,
          saved: revision.saved,
          preferenceUserId:
            typeof mutation.meta?.preferenceUserId === "string" ? mutation.meta.preferenceUserId : undefined,
          itemId: item.id,
          instanceId: item.instanceId,
          options: item.options,
          earlierSaves: new WeakSet(getSavingDrafts(client.getMutationCache(), revision.saved)),
        });
        return;
      }
      const source = pendingWidgetSaves.get(mutation);
      pendingWidgetSaves.delete(mutation);
      if (type === "error" || source?.query !== query) return;
      const item = revision.saved.board.items.find((candidate) => candidate.id === source.itemId);
      if (!item || item.instanceId !== source.instanceId) return;
      if (source.saved !== revision.saved) {
        if (item.kind === "notebook" && Object.hasOwn(patch, "content")) {
          if (source.confirming !== revision.saved.board) return;
        } else if (!matchesOriginalOptions(item, source, patch)) return;
        source.options = item.options;
      }
      const next = confirmWidgetSave(client.getMutationCache(), board, source, patch);
      if (!next) return;
      if (!source.confirming) void utils.board.getBoardByName.cancel({ name });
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

export const matchesWidgetSaves = (
  revision: BoardRevision,
  current: Board,
  submitted = revision.saved.board,
  created?: { id: string; instanceId: string }[],
) => {
  let base = submitted;
  if (created) base = withCreatedItems(submitted, new Map(created.map(({ id, instanceId }) => [id, instanceId])));
  if (base.id !== current.id || base.name !== current.name) return false;
  const expected = sharedContent(base, revision.updates);
  return replaceEqualDeep(expected, sharedContent(current)) === expected;
};
