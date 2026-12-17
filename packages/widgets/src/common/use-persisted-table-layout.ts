"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { notifyManager, useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import type { DataTableColumn } from "mantine-datatable";
import { useDataTableColumns } from "mantine-datatable";

import { clientApi } from "@homarr/api/client";
import { useSession } from "@homarr/auth/client";
import type { Board } from "@homarr/boards/layout-data";
import { getReconciledDraft } from "@homarr/boards/updater";
import { createId, isRecord } from "@homarr/common";
import { showErrorNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";

interface TableLayoutOptions extends Record<string, unknown> {
  columnOrder?: string;
  columnWidths?: string;
}

export type TableLayoutChange = "columnOrder" | "columnWidths";

type TableLayout = Required<TableLayoutOptions>;
type LayoutPatch = (base: TableLayout) => TableLayoutOptions;

interface TableLayoutSave {
  apply: LayoutPatch;
  result: Promise<TableLayout>;
}

interface PendingTableLayout {
  changes: Set<TableLayoutChange>;
  initial: TableLayout;
  previous?: Promise<TableLayout>;
  apply: LayoutPatch;
  saveKey: string;
  readLayout?: () => TableLayout | undefined;
  onLayoutChange: (layout: TableLayoutOptions, base?: TableLayout) => void | Promise<void>;
  gestureKey: string;
}

interface UseTableLayoutPersistenceProps {
  board: Board | null;
  boardId: string | undefined;
  hasChangeAccess: boolean;
  itemId: string | undefined;
  scope?: { id: string };
  saveError: { title: string; message: string };
  setOptions: (input: { newOptions: TableLayoutOptions }) => void;
}

interface UsePersistedTableLayoutProps<T> {
  columns: DataTableColumn<T>[];
  columnAccessors: readonly string[];
  columnOrder: string;
  columnWidths: string;
  itemId: string | undefined;
  storeKeyPrefix: string;
  saveKey?: string;
  confirmedLayout?: TableLayoutOptions;
  readLayout?: PendingTableLayout["readLayout"];
  onLayoutChange: PendingTableLayout["onLayoutChange"];
}

const layoutSaveDelay = 350;
const queryIds = new WeakMap<object, string>();
const confirmedLayouts = new WeakMap<object, { key: string; patch: TableLayoutOptions }>();
const tableSaves = new Map<string, TableLayoutSave[]>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const updateTableSaves = (key: string, saves: TableLayoutSave[]) => {
  if (saves.length) tableSaves.set(key, saves);
  else tableSaves.delete(key);
  for (const listener of listeners) listener();
};

const getQueryId = (query: object) => {
  const existing = queryIds.get(query);
  if (existing) return existing;
  const id = createId();
  queryIds.set(query, id);
  return id;
};

const getConfirmedLayout = (options: object, key?: string) => {
  const confirmed = confirmedLayouts.get(options);
  if (confirmed && confirmed.key === key) return confirmed.patch;
};

const getLayout = (options: Record<string, unknown>, key: string): TableLayout => ({
  columnOrder: typeof options.columnOrder === "string" ? options.columnOrder : "",
  columnWidths: typeof options.columnWidths === "string" ? options.columnWidths : "",
  ...getConfirmedLayout(options, key),
});

export const useTableLayoutPersistence = ({
  board,
  boardId,
  hasChangeAccess,
  itemId,
  scope,
  saveError,
  setOptions,
}: UseTableLayoutPersistenceProps) => {
  const client = useQueryClient();
  const { data: session } = useSession();
  const tCommon = useI18n("common");
  const { mutateAsync: saveItemOptions } = clientApi.widget.options.saveGuardedItemOptions.useMutation({
    scope,
    onError: (error) => {
      let message = saveError.message;
      if (error.data?.code === "CONFLICT") message = tCommon("notification.update.boardConflict");
      showErrorNotification({ title: saveError.title, message });
    },
  });
  const name = board?.name;
  const item = board?.items.find((candidate) => candidate.id === itemId);
  const instanceId = item?.instanceId;
  const queryKey = getQueryKey(clientApi.board.getBoardByName, { name }, "query");
  const { queryHash } = client.defaultQueryOptions({ queryKey });
  const query = client.getQueryCache().get<Board>(queryHash);
  let saveKey: string | undefined;
  if (hasChangeAccess && boardId && itemId && instanceId !== undefined) {
    saveKey = JSON.stringify([getQueryId(query ?? client), session?.user.id, boardId, itemId, instanceId]);
  }
  const readOptions = useCallback(() => {
    if (!query || client.getQueryCache().get(queryHash) !== query) return;
    const current = query.state.data;
    if (!current || current.id !== boardId || current.name !== name) return;
    const cached = current.items.find((candidate) => candidate.id === itemId);
    if (cached && cached.instanceId === instanceId) return cached.options;
  }, [boardId, client, instanceId, itemId, name, query, queryHash]);
  const readLayout = useCallback(() => {
    const options = readOptions();
    if (options && saveKey) return getLayout(options, saveKey);
  }, [readOptions, saveKey]);
  const onLayoutChange = useCallback(
    async (newOptions: TableLayoutOptions, base?: TableLayout) => {
      if (!saveKey || !boardId || !itemId || !base || instanceId === undefined) {
        setOptions({ newOptions });
        return;
      }
      const before = query?.state.data;
      const previous = readOptions();
      await saveItemOptions({ boardId, itemId, newOptions, expectedLayout: { ...base, instanceId } });
      const options = readOptions();
      if (!options) return;
      const current = getLayout(options, saveKey);
      const patch: TableLayoutOptions = {};
      const confirmed = previous && getConfirmedLayout(previous, saveKey);
      for (const field of ["columnOrder", "columnWidths"] as const) {
        if (newOptions[field] !== undefined) {
          if (current[field] === base[field]) patch[field] = newOptions[field];
        } else if (
          confirmed?.[field] !== undefined &&
          previous?.[field] === options[field] &&
          before &&
          getReconciledDraft(before) === query?.state.data
        ) {
          patch[field] = confirmed[field];
        }
      }
      if (Object.keys(patch).length) confirmedLayouts.set(options, { key: saveKey, patch });
    },
    [boardId, instanceId, itemId, query, readOptions, saveItemOptions, saveKey, setOptions],
  );
  const confirmedLayout = item && getConfirmedLayout(item.options, saveKey);
  return { onLayoutChange, saveKey, readLayout, confirmedLayout };
};

const toPixelWidth = (width: string | number | undefined): number | undefined => {
  if (typeof width === "number" && Number.isFinite(width) && width > 0) return width;
  if (typeof width !== "string" || !width.endsWith("px")) return undefined;

  const parsedWidth = Number.parseFloat(width);
  return Number.isFinite(parsedWidth) && parsedWidth > 0 ? parsedWidth : undefined;
};

const normalizeWidth = (width: string | number | undefined) => toPixelWidth(width) ?? width ?? "auto";

export const parseColumnOrder = (value: string, columnAccessors: readonly string[]): string[] => {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];

    const allowed = new Set(columnAccessors);
    return parsed.filter(
      (accessor, index): accessor is string =>
        typeof accessor === "string" && allowed.has(accessor) && parsed.indexOf(accessor) === index,
    );
  } catch {
    return [];
  }
};

export const parseColumnWidths = (value: string, columnAccessors: readonly string[]): Record<string, number> => {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed)) return {};

    const allowed = new Set(columnAccessors);
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, number] =>
          allowed.has(entry[0]) && typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] > 0,
      ),
    );
  } catch {
    return {};
  }
};

export const usePersistedTableLayout = <T>({
  columns,
  columnAccessors,
  columnOrder: persistedOrder,
  columnWidths: persistedWidths,
  itemId,
  storeKeyPrefix,
  saveKey = "",
  confirmedLayout,
  readLayout,
  onLayoutChange,
}: UsePersistedTableLayoutProps<T>) => {
  const saving = useSyncExternalStore(
    subscribe,
    () => tableSaves.get(saveKey),
    () => undefined,
  );
  const [editingKey, setEditingKey] = useState<string>();
  const visibleAccessors = useMemo(() => columns.map(({ accessor }) => String(accessor)), [columns]);
  const storeKey = `${storeKeyPrefix}-${itemId ?? "preview"}-${[...visibleAccessors].toSorted().join(",")}`;
  const gestureKey = JSON.stringify([storeKey, saveKey]);
  const editing = editingKey === gestureKey;
  let projected = { columnOrder: persistedOrder, columnWidths: persistedWidths, ...confirmedLayout };
  for (const save of saving ?? []) {
    projected = { ...projected, ...save.apply(projected) };
  }
  const { columnOrder, columnWidths } = projected;
  const savedOrder = useMemo(() => parseColumnOrder(columnOrder, columnAccessors), [columnAccessors, columnOrder]);
  const savedWidths = useMemo(() => parseColumnWidths(columnWidths, columnAccessors), [columnAccessors, columnWidths]);
  const visibleAccessorSet = useMemo(() => new Set(visibleAccessors), [visibleAccessors]);
  const restoredOrder = useMemo(
    () => [
      ...savedOrder.filter((accessor) => visibleAccessorSet.has(accessor)),
      ...visibleAccessors.filter((accessor) => !savedOrder.includes(accessor)),
    ],
    [savedOrder, visibleAccessors, visibleAccessorSet],
  );
  const savedColumns = useMemo(
    () =>
      restoredOrder.flatMap((accessor) => {
        const column = columns.find((candidate) => String(candidate.accessor) === accessor);
        if (!column) return [];
        const width = savedWidths[accessor];
        if (width === undefined) return [column];
        return [{ ...column, width }];
      }),
    [columns, restoredOrder, savedWidths],
  );
  const { effectiveColumns, columnsOrder, columnsWidth, setColumnsOrder, setMultipleColumnWidths } =
    useDataTableColumns<T>({ key: storeKey, columns: savedColumns });
  const currentWidths = useMemo<Record<string, string | number>>(
    () => Object.fromEntries(columnsWidth.flatMap((entry) => Object.entries(entry))),
    [columnsWidth],
  );
  const layoutKey = JSON.stringify([storeKey, restoredOrder, savedColumns.map((column) => column.width)]);
  const restoringLayoutKey = useRef<string | undefined>(undefined);
  const [syncedLayoutKey, setSyncedLayoutKey] = useState<string>();
  useEffect(() => {
    if (editing) return;
    const widths = savedColumns.map(({ accessor, width }) => ({ accessor: String(accessor), width: width ?? "auto" }));
    if (restoringLayoutKey.current !== layoutKey) {
      restoringLayoutKey.current = layoutKey;
      setSyncedLayoutKey(undefined);
      setColumnsOrder(restoredOrder);
      setMultipleColumnWidths(widths);
      return;
    }
    if (syncedLayoutKey === layoutKey) return;

    const orderMatches =
      columnsOrder.length === restoredOrder.length &&
      columnsOrder.every((accessor, index) => accessor === restoredOrder[index]);
    const widthsMatch = widths.every(
      ({ accessor, width }) => normalizeWidth(currentWidths[accessor]) === normalizeWidth(width),
    );

    if (orderMatches && widthsMatch) {
      setSyncedLayoutKey(layoutKey);
      return;
    }

    if (!orderMatches) setColumnsOrder(restoredOrder);
    if (!widthsMatch) setMultipleColumnWidths(widths);
  }, [
    columnsOrder,
    currentWidths,
    editing,
    layoutKey,
    restoredOrder,
    savedColumns,
    setColumnsOrder,
    setMultipleColumnWidths,
    syncedLayoutKey,
  ]);

  const pendingLayout = useRef<PendingTableLayout | undefined>(undefined);
  const saveTimeout = useRef<number | undefined>(undefined);
  const flushPendingLayout = useCallback(() => {
    const pending = pendingLayout.current;
    pendingLayout.current = undefined;
    window.clearTimeout(saveTimeout.current);
    saveTimeout.current = undefined;
    if (!pending) return;
    setEditingKey(undefined);
    const key = pending.saveKey;
    const active = tableSaves.get(key) ?? [];
    const previous = active.at(-1)?.result ?? pending.previous;
    const save = async () => {
      const settled = previous ? await previous : pending.initial;
      const base = pending.readLayout?.() ?? settled;
      const patch = pending.apply(base);
      if (Object.keys(patch).length === 0) return base;
      try {
        if (key) await pending.onLayoutChange(patch, base);
        else await pending.onLayoutChange(patch);
        return { ...base, ...patch };
      } catch {
        setSyncedLayoutKey(undefined);
        return base;
      }
    };
    const entry = { apply: pending.apply, result: save() };
    if (!key) return;
    updateTableSaves(key, [...active, entry]);
    void entry.result.then(
      notifyManager.batchCalls(() =>
        updateTableSaves(key, tableSaves.get(key)?.filter((other) => other !== entry) ?? []),
      ),
    );
  }, []);
  useEffect(() => {
    if (pendingLayout.current && pendingLayout.current.gestureKey !== gestureKey) flushPendingLayout();
  }, [flushPendingLayout, gestureKey]);
  useEffect(() => () => flushPendingLayout(), [flushPendingLayout]);
  const updatePendingLayout = useCallback(() => {
    const pending = pendingLayout.current;
    if (!pending || pending.gestureKey !== gestureKey) return;
    const widths: Record<string, number | undefined> = {};
    if (pending.changes.has("columnWidths")) {
      const initial = parseColumnWidths(pending.initial.columnWidths, columnAccessors);
      for (const column of columns) {
        const key = String(column.accessor);
        const width = toPixelWidth(currentWidths[key]);
        const fallback = toPixelWidth(column.width);
        if ((width ?? fallback) !== (initial[key] ?? fallback)) widths[key] = width;
      }
    }
    const reorder = pending.changes.has("columnOrder");
    pending.apply = (base) => {
      const patch: TableLayoutOptions = {};
      if (reorder) {
        const order = parseColumnOrder(base.columnOrder, columnAccessors);
        const full = [...order, ...columnAccessors.filter((accessor) => !order.includes(accessor))];
        const visible = [...columnsOrder];
        const merged = full.map((key) => (visibleAccessorSet.has(key) ? (visible.shift() ?? key) : key));
        if (merged.some((key, index) => key !== full[index])) patch.columnOrder = JSON.stringify(merged);
      }
      if (Object.keys(widths).length) {
        patch.columnWidths = JSON.stringify({ ...parseColumnWidths(base.columnWidths, columnAccessors), ...widths });
      }
      return patch;
    };
  }, [columnAccessors, columns, columnsOrder, currentWidths, gestureKey, visibleAccessorSet]);
  useEffect(updatePendingLayout, [updatePendingLayout]);
  const onColumnLayoutChange = useCallback(
    (change: TableLayoutChange) => {
      if (pendingLayout.current && pendingLayout.current.gestureKey !== gestureKey) flushPendingLayout();
      pendingLayout.current ??= {
        changes: new Set(),
        initial: { columnOrder, columnWidths },
        previous: saving?.at(-1)?.result,
        apply: () => ({}),
        saveKey,
        readLayout,
        onLayoutChange,
        gestureKey,
      };
      setEditingKey(gestureKey);
      pendingLayout.current.changes.add(change);
      updatePendingLayout();
      window.clearTimeout(saveTimeout.current);
      saveTimeout.current = window.setTimeout(flushPendingLayout, layoutSaveDelay);
    },
    [
      columnOrder,
      columnWidths,
      flushPendingLayout,
      onLayoutChange,
      readLayout,
      saveKey,
      saving,
      gestureKey,
      updatePendingLayout,
    ],
  );

  if (!editing)
    return { effectiveColumns: savedColumns, storeKey, onColumnLayoutChange, setColumnsOrder, setMultipleColumnWidths };
  return { effectiveColumns, storeKey, onColumnLayoutChange, setColumnsOrder, setMultipleColumnWidths };
};
