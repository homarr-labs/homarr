"use client";

import { useRef } from "react";

import { clientApi } from "@homarr/api/client";
import { useSession } from "@homarr/auth/client";
import { constructBoardPermissions } from "@homarr/auth/shared";
import { useOptionalBoard, usePendingWidgetPreferences } from "@homarr/boards/context";
import { showErrorNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";

interface WidgetPreferences<T extends Record<string, unknown>> {
  boardId: string | undefined;
  itemId: string | undefined;
  options: T;
  guardKeys?: (keyof T & string)[];
  setOptions: (input: { newOptions: Partial<T> }) => void;
  saveError: { title: string; message: string };
}

export const useWidgetPreferences = <T extends Record<string, unknown>>({
  boardId,
  itemId,
  options,
  guardKeys = [],
  setOptions,
  saveError,
}: WidgetPreferences<T>) => {
  const board = useOptionalBoard();
  const { data: session } = useSession();
  const t = useI18n("common");
  const item = board?.items.find((candidate) => candidate.id === itemId);
  const canSave = board && board.id === boardId && constructBoardPermissions(board, session).hasChangeAccess;
  const pending = usePendingWidgetPreferences(board, itemId, session?.user.id);
  const submitting = useRef(false);
  const { mutate } = clientApi.widget.options.saveGuardedItemOptions.useMutation({
    meta: { preferenceUserId: session?.user.id },
    networkMode: "always",
    onError: (error) => {
      let message = saveError.message;
      if (error.data?.code === "CONFLICT") message = t("notification.update.boardConflict");
      showErrorNotification({ title: saveError.title, message });
    },
    onSettled: () => {
      submitting.current = false;
    },
  });

  const save = (newOptions: Partial<T>) => {
    if (pending || submitting.current) return;
    if (!canSave || !boardId || !itemId || item?.instanceId === undefined) {
      setOptions({ newOptions });
      return;
    }
    submitting.current = true;
    const keys = [...Object.keys(newOptions), ...guardKeys];
    const expectedPreferences = Object.fromEntries(keys.map((key) => [key, item.options[key]]));
    mutate({ boardId, itemId, expectedInstanceId: item.instanceId, expectedPreferences, newOptions });
  };

  return { options: { ...options, ...pending }, isPending: !!pending, save };
};
