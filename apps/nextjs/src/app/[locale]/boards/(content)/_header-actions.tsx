"use client";

import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { Tooltip } from "@mantine/core";
import { useHotkeys } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { IconDeviceFloppy, IconPencil, IconPencilOff, IconSettings, IconX } from "@tabler/icons-react";
import { useMutation } from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";

import { clientApi } from "@homarr/api/client";
import { useRequiredBoard } from "@homarr/boards/context";
import { hasUnsavedBoardDrafts } from "@homarr/boards/draft-changes";
import { useEditMode } from "@homarr/boards/edit-mode";
import {
  BoardSaveConflictError,
  getReconciledDraft,
  useBoardSaveOptions,
  useUpdateBoard,
} from "@homarr/boards/updater";
import { revalidatePathActionAsync } from "@homarr/common/client";
import { env } from "@homarr/common/env-client";
import { hotkeys } from "@homarr/definitions";
import { useConfirmModal } from "@homarr/modals";
import { showErrorNotification, showSuccessNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";
import { loadBoardEditorToolsAsync } from "~/components/board/editor-tools";
import { getAddInPlaceState } from "~/components/board/in-place-editor/store";
import { normalizeBoardLayoutBounds } from "~/components/board/layout/normalize-board-layout-bounds";
import { useBoardPermissions } from "~/components/board/permissions/client";
import { loadGridEditorAsync } from "~/components/board/sections/grid/grid-editor-loader";
import { HeaderButton } from "~/components/layout/header/button";
import { TourTarget } from "~/components/layout/header/tour-target";
import type { Board } from "../_types";
import { registerBoardDirtyLeaveGuard } from "./board-dirty-leave-guard";
import { loadBoardSetupPanelsAsync } from "./board-setup-panels-loader";
import type * as EditActionsModule from "./_edit-actions";

let editActionsModulePromise: Promise<typeof EditActionsModule> | undefined;
const loadEditActionsAsync = () => {
  editActionsModulePromise ??= import("./_edit-actions").catch((error: unknown) => {
    editActionsModulePromise = undefined;
    throw error;
  });
  return editActionsModulePromise;
};
const loadBoardEditorAsync = async () =>
  await Promise.all([
    loadGridEditorAsync(),
    loadEditActionsAsync(),
    loadBoardEditorToolsAsync(),
    import("~/components/board/sections/container/container-menu"),
  ]);
const BoardEditActions = dynamic(loadEditActionsAsync, { ssr: false });

export const BoardContentEditAction = ({ demoReadOnly }: { demoReadOnly: boolean }) => {
  const [isEditMode] = useEditMode();
  const board = useRequiredBoard();
  const { hasChangeAccess } = useBoardPermissions(board);

  if (!hasChangeAccess) return null;

  return (
    <>
      {isEditMode && <BoardEditActions />}
      <EditModeMenu demoReadOnly={demoReadOnly} />
    </>
  );
};

export const BoardContentSettingsAction = ({ demoReadOnly }: { demoReadOnly: boolean }) => {
  const board = useRequiredBoard();
  const t = useI18n("board");
  const { hasChangeAccess } = useBoardPermissions(board);

  if (!hasChangeAccess || demoReadOnly) return null;

  return (
    <TourTarget id="board-settings">
      <Tooltip label={t("action.settings")} events={{ hover: true, focus: true, touch: false }}>
        <HeaderButton href={`/boards/${board.name}/settings`} aria-label={t("action.settings")}>
          <IconSettings stroke={1.5} />
        </HeaderButton>
      </Tooltip>
    </TourTarget>
  );
};

const EditModeMenu = ({ demoReadOnly }: { demoReadOnly: boolean }) => {
  const [isEditMode, { open, close }] = useEditMode();
  const [editorLoadState, setEditorLoadState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [isEnteringEditMode, setIsEnteringEditMode] = useState(false);
  const board = useRequiredBoard();
  const { updateBoard } = useUpdateBoard();
  const utils = clientApi.useUtils();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { openConfirmModal } = useConfirmModal();
  const tCommon = useI18n("common");
  const tBoardSetting = useI18n("board.setting");
  const t = useI18n("board.action.edit");
  const returnToLayoutSettings =
    isEditMode &&
    searchParams.get("edit") === "true" &&
    searchParams.get("layout") !== null &&
    searchParams.get("returnTo") === "settings";
  useLayoutEffect(() => {
    if (isEditMode) updateBoard(normalizeBoardLayoutBounds);
  }, [isEditMode, updateBoard]);

  const saveOptions = useBoardSaveOptions(board.id);
  const { mutate: saveBoard, isPending } = useMutation({
    ...saveOptions,
    onMutate(boardToSave) {
      boardToSave.items.forEach(({ id }) => notifications.hide(`board-item-created:${id}`));
    },
    onSuccess(_, savedBoard) {
      if (utils.board.getBoardByName.getData({ name: board.name }) !== getReconciledDraft(savedBoard)) return;
      showSuccessNotification({
        title: tCommon("notification.update.success"),
        message: t("notification.success.message"),
      });
      void utils.board.getBoardByName.invalidate({ name: board.name });
      void utils.widget.customApi.getData.invalidate();
      void revalidatePathActionAsync(`/boards/${board.name}`);
      close();
      if (returnToLayoutSettings) router.push(`/boards/${board.name}/settings?tab=layout`);
    },
    onError(error) {
      let message = t("notification.error.message");
      if (error instanceof BoardSaveConflictError) message = tCommon("notification.update.boardConflict");
      if (
        error instanceof TRPCClientError &&
        (error.data?.isBoardLayoutBoundsError || error.data?.code === "CONFLICT")
      ) {
        message = error.message;
      }
      showErrorNotification({
        title: tCommon("notification.update.error"),
        message,
      });
    },
  });

  const saveCurrentBoard = useCallback(() => {
    const current = utils.board.getBoardByName.getData({ name: board.name });
    if (current?.id === board.id) saveBoard(current);
  }, [board.id, board.name, saveBoard, utils]);

  const discardDemoChanges = useCallback(() => {
    void utils.board.getBoardByName.invalidate({ name: board.name });
    close();
  }, [utils, board.name, close]);

  const prepareEditorAsync = useCallback(async () => {
    // Start optional panels alongside the editor and let their boundary handle failures.
    void loadBoardSetupPanelsAsync().catch(() => undefined);
    if (editorLoadState === "ready") return;

    setEditorLoadState("loading");
    try {
      await loadBoardEditorAsync();
      setEditorLoadState("ready");
    } catch {
      setEditorLoadState("error");
      throw new Error("Unable to load the board editor");
    }
  }, [editorLoadState]);

  const prewarmEditor = useCallback(() => {
    if (isEditMode) return;
    void prepareEditorAsync().catch(() => {
      // A click or hotkey retries and reports the error.
    });
  }, [isEditMode, prepareEditorAsync]);

  const toggle = useCallback(async () => {
    if (isEditMode) {
      if (demoReadOnly) return discardDemoChanges();
      return saveCurrentBoard();
    }
    setIsEnteringEditMode(true);
    try {
      await prepareEditorAsync();
      open();
    } catch {
      showErrorNotification({
        title: t("notification.loadError.title"),
        message: t("notification.loadError.message"),
      });
    } finally {
      setIsEnteringEditMode(false);
    }
  }, [demoReadOnly, discardDemoChanges, isEditMode, open, prepareEditorAsync, saveCurrentBoard, t]);

  const cancelLayoutEdit = useCallback(() => {
    openConfirmModal({
      title: tBoardSetting("section.layout.edit.cancel.title"),
      children: tBoardSetting("section.layout.edit.cancel.message"),
      confirmProps: { children: tCommon("action.discard"), color: "red" },
      onConfirm() {
        void (async () => {
          await utils.board.getBoardByName.invalidate({ name: board.name });
          close();
          router.push(`/boards/${board.name}/settings?tab=layout`);
        })();
      },
    });
  }, [board.name, close, openConfirmModal, router, tBoardSetting, tCommon, utils.board.getBoardByName]);

  useHotkeys([
    [
      hotkeys.toggleBoardEdit,
      (event) => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        if (!event.repeat && !isPending && !isEnteringEditMode) void toggle();
      },
      { preventDefault: false },
    ],
  ]);
  usePreventLeaveWithUnsavedChanges(isEditMode, board);

  if (returnToLayoutSettings) {
    return (
      <>
        <Tooltip label={tBoardSetting("section.layout.edit.save")} events={{ hover: true, focus: true, touch: false }}>
          <HeaderButton
            onClick={saveCurrentBoard}
            loading={isPending}
            aria-label={tBoardSetting("section.layout.edit.save")}
          >
            <IconDeviceFloppy stroke={1.5} />
          </HeaderButton>
        </Tooltip>
        <Tooltip
          label={tBoardSetting("section.layout.edit.cancel.action")}
          events={{ hover: true, focus: true, touch: false }}
        >
          <HeaderButton
            onClick={cancelLayoutEdit}
            disabled={isPending}
            aria-label={tBoardSetting("section.layout.edit.cancel.action")}
          >
            <IconX stroke={1.5} />
          </HeaderButton>
        </Tooltip>
      </>
    );
  }

  const editLabel = isEditMode ? (demoReadOnly ? t("exit") : t("save")) : t("enter");

  return (
    <TourTarget id="board-edit-mode">
      <Tooltip label={editLabel} events={{ hover: true, focus: true, touch: false }}>
        <HeaderButton
          onClick={() => void toggle()}
          onFocus={prewarmEditor}
          onPointerEnter={prewarmEditor}
          loading={isPending || isEnteringEditMode}
          data-testid="board-edit-mode-toggle"
          data-board-editor-preload-state={editorLoadState}
          aria-busy={isPending || isEnteringEditMode}
          aria-label={editLabel}
          aria-pressed={isEditMode}
        >
          {isEditMode ? <IconPencilOff stroke={1.5} /> : <IconPencil stroke={1.5} />}
        </HeaderButton>
      </Tooltip>
    </TourTarget>
  );
};

const usePreventLeaveWithUnsavedChanges = (isEditMode: boolean, board: Board) => {
  const contentSnapshot = useMemo(
    () => JSON.stringify({ items: board.items, sections: board.sections }),
    [board.items, board.sections],
  );
  const [editSession, setEditSession] = useState({
    boardId: board.id,
    isEditMode,
    initialContent: contentSnapshot,
  });

  // Capture only at session boundaries so cancelling a staged dialog cannot
  // clear changes made earlier in the same edit session.
  if (editSession.boardId !== board.id || editSession.isEditMode !== isEditMode) {
    setEditSession({ boardId: board.id, isEditMode, initialContent: contentSnapshot });
  }

  const utils = clientApi.useUtils();
  const tBoard = useI18n("board");
  const tCommon = useI18n("common");
  const { openConfirmModal } = useConfirmModal();
  const router = useRouter();

  useLayoutEffect(() => {
    if (!isEditMode) return;

    return registerBoardDirtyLeaveGuard({
      guardBeforeUnload: env.NODE_ENV !== "development",
      isDirty() {
        const currentBoard = utils.board.getBoardByName.getData({ name: board.name }) ?? board;
        const session = getAddInPlaceState().session;
        if (hasUnsavedBoardDrafts(board.id)) return true;
        if (session?.dirty && currentBoard.sections.some((section) => section.id === session.sectionId)) return true;
        return (
          JSON.stringify({ items: currentBoard.items, sections: currentBoard.sections }) !== editSession.initialContent
        );
      },
      confirmLeave(href) {
        openConfirmModal({
          title: tBoard("action.edit.confirmLeave.title"),
          children: tBoard("action.edit.confirmLeave.message"),
          onConfirm() {
            router.push(href);
          },
          confirmProps: {
            children: tCommon("action.discard"),
          },
        });
      },
    });
  }, [isEditMode, board, editSession.initialContent, utils, openConfirmModal, router, tBoard, tCommon]);
};
