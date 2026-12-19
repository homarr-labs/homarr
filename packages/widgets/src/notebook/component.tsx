"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";

import { clientApi } from "@homarr/api/client";
import { useSession } from "@homarr/auth/client";
import { constructBoardPermissions } from "@homarr/auth/shared";
import { useRequiredBoard, useVerifyNotebookSave } from "@homarr/boards/context";
import { getBoardSaveBaseline, isSaveConflict } from "@homarr/boards/updater";
import { createId } from "@homarr/common";
import { showErrorNotification } from "@homarr/notifications";

import type { WidgetComponentProps } from "../definition";
import { reapplyNotebookTaskChecked } from "./canonical-task";
import type { NotebookTaskChange } from "./canonical-task";
import type { Notebook as NotebookEditorComponent } from "./notebook";

const loadReadMode = () => import("./read-mode").then((module) => module.NotebookReadMode);
// Visible widget preloading should also start the read view's browser chunk.
if (typeof window !== "undefined") void loadReadMode().catch(() => undefined);
const NotebookReadMode = dynamic(loadReadMode, { ssr: false });

type NotebookProps = WidgetComponentProps<"notebook">;

interface NotebookEdit {
  Editor: typeof NotebookEditorComponent;
  status: "editing" | "saving" | "failed";
  content: string;
  expectedContent: string | null;
}

type NotebookChange = NotebookEdit | { status: "checking"; content: string } | { status: "checkFailed" };

const scopeIds = new WeakMap<object, string>();
const getScopeId = (source: object) => {
  const existing = scopeIds.get(source);
  if (existing) return existing;
  const id = createId();
  scopeIds.set(source, id);
  return id;
};

class NotebookDraft {
  private readonly listeners = new Set<() => void>();
  private edit: NotebookChange | null = null;
  unrefreshed?: { baselineId: string; previous: string | null; content: string };

  constructor(readonly scope: string) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.edit;

  set(edit: NotebookChange | null) {
    this.edit = edit;
    for (const listener of this.listeners) listener();
  }
}

export default function NotebookWidget(props: NotebookProps) {
  const board = useRequiredBoard();
  const { data: session } = useSession();
  const client = useQueryClient();
  const { hasChangeAccess } = constructBoardPermissions(board, session);
  if (props.isEditMode || !hasChangeAccess) return <NotebookReadMode {...props} />;

  const queryKey = getQueryKey(clientApi.board.getBoardByName, { name: board.name }, "query");
  const { queryHash } = client.defaultQueryOptions({ queryKey });
  const query = client.getQueryCache().get<typeof board>(queryHash);
  const { boardId, itemId } = props;
  const item = board.items.find((candidate) => candidate.id === itemId && candidate.kind === "notebook");
  const instanceId = item?.instanceId;
  if (boardId && (board.id !== boardId || query?.state.data?.id !== boardId || instanceId === undefined)) {
    return <NotebookReadMode {...props} />;
  }

  const scope = JSON.stringify({
    client: getScopeId(client),
    query: boardId && query && getScopeId(query),
    boardId,
    itemId,
    instanceId,
    userId: session?.user.id,
  });
  const isCurrent = () => client.getQueryCache().get(queryHash) === query;
  return (
    <NotebookSession
      {...props}
      key={scope}
      scope={scope}
      instanceId={instanceId}
      baselineId={getScopeId(getBoardSaveBaseline(board))}
      storedContent={typeof item?.options.content === "string" ? item.options.content : null}
      storedAllowReadOnlyCheck={item?.options.allowReadOnlyCheck}
      isCurrent={isCurrent}
    />
  );
}

interface NotebookSessionProps extends NotebookProps {
  scope: string;
  instanceId: string | null | undefined;
  baselineId: string;
  storedContent: string | null;
  storedAllowReadOnlyCheck: unknown;
  isCurrent: () => boolean;
}

function NotebookSession({
  scope,
  instanceId,
  baselineId,
  storedContent,
  storedAllowReadOnlyCheck,
  isCurrent,
  ...props
}: NotebookSessionProps) {
  const { widgetStateRef, boardId, itemId, setOptions } = props;
  const [draft] = useState(() => {
    const stored = widgetStateRef?.current?.notebookDraft;
    if (stored instanceof NotebookDraft && stored.scope === scope) return stored;
    return new NotebookDraft(scope);
  });
  const edit = useSyncExternalStore(draft.subscribe, draft.getSnapshot, draft.getSnapshot);
  let saved = draft.unrefreshed;
  if (saved?.baselineId !== baselineId || saved.previous !== storedContent) saved = undefined;
  const expectedContent = saved?.content ?? storedContent;
  const displayedContent = saved?.content ?? props.options.content;
  const verifyNotebookSave = useVerifyNotebookSave();
  const utils = clientApi.useUtils();
  const { mutateAsync, reset } = clientApi.widget.options.saveGuardedItemOptions.useMutation({
    scope: { id: `notebook-content:${boardId ?? "preview"}:${itemId ?? "preview"}` },
    gcTime: 0,
    networkMode: "always",
    onSuccess: async (_, input) => {
      const fallback = await verifyNotebookSave(input);
      draft.unrefreshed = fallback && {
        baselineId: getScopeId(fallback.baseline),
        previous: fallback.previous ?? null,
        content: fallback.content,
      };
    },
  });
  const [isLoadingEditor, setIsLoadingEditor] = useState(false);
  const pendingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const handleRequestEdit = useCallback(() => {
    if (pendingRef.current || draft.getSnapshot()?.status === "checking") return;
    pendingRef.current = true;
    setIsLoadingEditor(true);
    void (async () => {
      try {
        const module = await import("./notebook");
        if (!isMountedRef.current) return;
        draft.set({
          Editor: module.Notebook,
          status: "editing",
          content: displayedContent,
          expectedContent,
        });
      } catch (error) {
        if (!isMountedRef.current) return;
        showErrorNotification({ message: error instanceof Error ? error.message : String(error) });
      } finally {
        pendingRef.current = false;
        if (isMountedRef.current) setIsLoadingEditor(false);
      }
    })();
  }, [draft, displayedContent, expectedContent]);

  const retain = (next: NotebookChange) => {
    if (widgetStateRef && boardId && itemId) {
      widgetStateRef.current ??= {};
      widgetStateRef.current.notebookDraft = draft;
    }
    draft.set(next);
  };

  const close = () => {
    if (!draft.unrefreshed && widgetStateRef?.current?.notebookDraft === draft)
      delete widgetStateRef.current.notebookDraft;
    draft.set(null);
  };

  const saveContent = async (input: Parameters<typeof mutateAsync>[0], task?: NotebookTaskChange) => {
    try {
      await mutateAsync(input);
    } catch (error) {
      if (!task || !isSaveConflict(error) || !isCurrent()) throw error;
      const {
        items: [latest],
      } = await utils.client.board.getItems.query({ boardId: input.boardId, itemId: input.itemId });
      if (
        !isCurrent() ||
        !isMountedRef.current ||
        latest?.kind !== "notebook" ||
        latest.instanceId !== input.expectedInstanceId ||
        latest.options.allowReadOnlyCheck === false ||
        typeof latest.options.content !== "string"
      )
        throw error;

      const content = reapplyNotebookTaskChecked(displayedContent, latest.options.content, task);
      if (content === undefined) throw error;
      await mutateAsync({
        ...input,
        expectedContent: latest.options.content,
        expectedPreferences: {
          content: latest.options.content,
          allowReadOnlyCheck: latest.options.allowReadOnlyCheck,
        },
        newOptions: { content },
      });
    }
  };

  const save = async (content: string, task?: NotebookTaskChange) => {
    if (!isMountedRef.current || pendingRef.current || draft.getSnapshot() !== edit) return;
    if (edit?.status === "saving" || edit?.status === "checking") return;
    let failed: NotebookChange = { status: "checkFailed" };
    if (edit && "Editor" in edit) failed = { ...edit, status: "failed", content };
    if (boardId && !isCurrent()) {
      retain(failed);
      return;
    }
    if (edit && "Editor" in edit) retain({ ...edit, status: "saving", content });
    else retain({ status: "checking", content });
    try {
      if (boardId && itemId && instanceId !== undefined) {
        await saveContent(
          {
            boardId,
            itemId,
            expectedInstanceId: instanceId,
            expectedContent: edit && "Editor" in edit ? edit.expectedContent : expectedContent,
            expectedPreferences: task && {
              content: expectedContent ?? undefined,
              allowReadOnlyCheck: storedAllowReadOnlyCheck,
            },
            newOptions: { content },
          },
          task,
        );
      } else {
        setOptions({ newOptions: { content } });
      }
      close();
    } catch {
      draft.set(failed);
    } finally {
      reset();
    }
  };

  if (!edit || !("Editor" in edit)) {
    let options = props.options;
    if (saved) options = { ...options, content: saved.content };
    if (edit?.status === "checking") options = { ...options, content: edit.content };
    return (
      <NotebookReadMode
        {...props}
        options={options}
        isLoadingEditor={isLoadingEditor}
        isSaving={edit?.status === "checking"}
        saveFailed={edit?.status === "checkFailed"}
        refreshFailed={!!saved && !edit}
        onRequestEdit={handleRequestEdit}
        onTaskChange={save}
      />
    );
  }

  const change = (content: string) => {
    const current = draft.getSnapshot();
    if (!isMountedRef.current || !current || !("Editor" in current) || current.status === "saving") return;
    retain({ ...current, content });
  };

  return (
    <edit.Editor
      {...props}
      content={edit.content}
      isSaving={edit.status === "saving"}
      saveFailed={edit.status === "failed"}
      onChange={change}
      onSave={save}
      onCancel={close}
    />
  );
}
