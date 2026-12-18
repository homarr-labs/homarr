"use client";

import { useEffect, useRef } from "react";
import { Button, Stack } from "@mantine/core";
import type { z } from "zod/v4";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";
import { useUpdateBoard } from "@homarr/boards/updater";
import { objectEntries } from "@homarr/common";
import { revalidatePathActionAsync } from "@homarr/common/client";
import { env } from "@homarr/common/env-client";
import { useZodForm } from "@homarr/form";
import { showErrorNotification, showSuccessNotification } from "@homarr/notifications";
import { useSettings } from "@homarr/settings";
import { useI18n } from "@homarr/translation/client";
import { boardSaveLayoutsSchema, boardSavePartialSettingsSchema } from "@homarr/validation/board";

import { homarrLogoPath } from "~/components/layout/logo/constants";
import { SectionCard } from "@homarr/ui";
import { UnsavedChangesBar } from "~/components/manage/unsaved-changes-bar";
import { useUnsavedChangesGuard } from "~/components/manage/use-unsaved-changes-guard";
import { AdvancedSettings } from "~/components/manage/advanced-settings";

import type { Board } from "../../_types";
import { ColorSettingsContent } from "./_appereance";
import { BackgroundSettingsContent } from "./_background";
import { BehaviorSettingsContent } from "./_behavior";
import { BoardAccessSettings } from "./_board-access";
import { CustomCssSettingsContent } from "./_customCss";
import { DangerZoneSettingsContent } from "./_danger";
import { GeneralSettingsContent } from "./_general";
import { LayoutSettingsContent } from "./_layout";
import { getLayoutsToSave } from "./_layouts-to-save";
import { useSaveLayoutsMutation, useSavePartialSettingsMutation } from "./_shared";

const boardSettingsFormSchema = boardSavePartialSettingsSchema
  .extend({
    layouts: boardSaveLayoutsSchema.shape.layouts,
  })
  .required();

export type FormValues = z.infer<typeof boardSettingsFormSchema>;

const normalizeMobileLayoutGutters = (layouts: readonly FormValues["layouts"][number][]) =>
  layouts.map((layout) =>
    layout.role === "mobile" ? { ...layout, leftGutterColumnCount: 0, rightGutterColumnCount: 0 } : layout,
  );

const buildInitialValues = (board: Board): FormValues => ({
  pageTitle: board.pageTitle ?? "",
  metaTitle: board.metaTitle ?? "",
  logoImageUrl: board.logoImageUrl ?? "",
  faviconImageUrl: board.faviconImageUrl ?? "",
  backgroundImageUrl: board.backgroundImageUrl ?? "",
  backgroundImageAttachment: board.backgroundImageAttachment,
  backgroundImageRepeat: board.backgroundImageRepeat,
  backgroundImageSize: board.backgroundImageSize,
  primaryColor: board.primaryColor,
  secondaryColor: board.secondaryColor,
  opacity: board.opacity,
  containerOpacity: board.containerOpacity,
  iconColor: board.iconColor ?? "",
  itemRadius: board.itemRadius,
  customCss: board.customCss ?? "",
  disableStatus: board.disableStatus,
  layouts: normalizeMobileLayoutGutters(board.layouts),
});

interface BoardSettingsFormProps {
  board: Board;
  permissions: RouterOutputs["board"]["getBoardPermissions"];
  hasFullAccess: boolean;
  isInstanceHomeBoard: boolean;
}

export const BoardSettingsForm = ({
  board,
  permissions,
  hasFullAccess,
  isInstanceHomeBoard,
}: BoardSettingsFormProps) => {
  const t = useI18n("common");
  const tSection = useI18n("board.setting.section");
  const { branding } = useSettings();
  const { updateBoard } = useUpdateBoard();
  const utils = clientApi.useUtils();
  const savePartialSettings = useSavePartialSettingsMutation(board);
  const saveLayouts = useSaveLayoutsMutation(board);

  const form = useZodForm(boardSettingsFormSchema, {
    initialValues: buildInitialValues(board),
    onValuesChange({ pageTitle }) {
      updateBoard((previous) => ({
        ...previous,
        pageTitle,
      }));
    },
  });

  const initialValuesRef = useRef(buildInitialValues(board));
  const lastSavedRef = useRef({ pageTitle: board.pageTitle, logoImageUrl: board.logoImageUrl });

  useUnsavedChangesGuard(form.isDirty(), { guardBeforeUnload: env.NODE_ENV !== "development" });

  useEffect(() => {
    return () => {
      updateBoard((previous) => ({
        ...previous,
        pageTitle: lastSavedRef.current.pageTitle,
        logoImageUrl: lastSavedRef.current.logoImageUrl,
      }));
    };
  }, [updateBoard]);

  const saveSettingsAsync = async (values: FormValues): Promise<FormValues | null> => {
    const defaults = initialValuesRef.current;
    const { layouts: submittedLayouts, ...partialSettings } = values;
    const layouts = normalizeMobileLayoutGutters(submittedLayouts);
    const changedSettings = objectEntries(partialSettings).filter(([field, value]) => value !== defaults[field]);
    const layoutsChanged = submittedLayouts !== defaults.layouts;
    if (changedSettings.length === 0 && !layoutsChanged) return values;

    try {
      const [, canonicalLayouts] = await Promise.all([
        changedSettings.length > 0
          ? savePartialSettings.mutateAsync({ id: board.id, ...Object.fromEntries(changedSettings) }).then(() => {
              updateFavicon(
                values.faviconImageUrl ?? branding.faviconImageUrl ?? branding.logoImageUrl ?? homarrLogoPath,
              );
            })
          : Promise.resolve(),
        layoutsChanged
          ? utils.client.board.getBoardByName.query({ name: board.name }).then((storedBoard) =>
              saveLayouts.mutateAsync({
                id: board.id,
                layouts: getLayoutsToSave(layouts, defaults.layouts, storedBoard.layouts),
              }),
            )
          : Promise.resolve(null),
      ]);
      const canonicalValues = canonicalLayouts ? { ...values, layouts: canonicalLayouts } : values;

      lastSavedRef.current = { pageTitle: canonicalValues.pageTitle, logoImageUrl: canonicalValues.logoImageUrl };
      initialValuesRef.current = canonicalValues;
      form.setValues(canonicalValues);
      form.setInitialValues(canonicalValues);
      form.resetDirty(canonicalValues);
      await revalidatePathActionAsync(`/boards/${board.name}/settings`);
      showSuccessNotification({
        title: t("notification.update.success"),
        message: t("notification.update.success"),
      });
      return canonicalValues;
    } catch {
      showErrorNotification({
        title: t("notification.update.error"),
        message: t("notification.update.error"),
      });
      return null;
    }
  };

  const handleDiscard = () => {
    form.setValues(initialValuesRef.current);
    form.resetDirty();
    updateBoard((previous) => ({
      ...previous,
      pageTitle: lastSavedRef.current.pageTitle,
      logoImageUrl: lastSavedRef.current.logoImageUrl,
    }));
  };

  const isPending = savePartialSettings.isPending || saveLayouts.isPending;

  return (
    <Stack gap="xl">
      <form onSubmit={form.onSubmit((values) => void saveSettingsAsync(values))}>
        <Stack gap="xl">
          <GeneralSettingsContent board={board} form={form} />
          <LayoutSettingsContent
            board={board}
            form={form}
            isSaving={isPending}
            saveSettingsAsync={() => saveSettingsAsync(form.values)}
          />
          <BackgroundSettingsContent form={form} />
          <ColorSettingsContent form={form} />
          <BehaviorSettingsContent form={form} />
          <AdvancedSettings>
            <CustomCssSettingsContent form={form} />
          </AdvancedSettings>

          {form.isDirty() && (
            <UnsavedChangesBar>
              <Button type="button" disabled={isPending} variant="default" onClick={handleDiscard}>
                {t("action.discard")}
              </Button>
              <Button loading={isPending} type="submit" disabled={!form.isValid()}>
                {t("action.saveChanges")}
              </Button>
            </UnsavedChangesBar>
          )}
        </Stack>
      </form>

      {hasFullAccess && (
        <SectionCard title={tSection("access.title")}>
          <BoardAccessSettings board={board} initialPermissions={permissions} />
        </SectionCard>
      )}

      {hasFullAccess && <DangerZoneSettingsContent isInstanceHomeBoard={isInstanceHomeBoard} />}
    </Stack>
  );
};

// Previously part of the general settings section; applied on the unified save
// https://github.com/homarr-labs/homarr/issues/4905
const updateFavicon = (url: string) => {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) return;
  link.href = url;
};
