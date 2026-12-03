"use client";

/* eslint-disable react/no-unstable-nested-components -- Widget modules and definition-bound fallbacks are loaded dynamically. */

import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { ComponentType, CSSProperties, FormEvent, PropsWithChildren } from "react";
import { Alert, Badge, Box, Button, Center, Group, NumberInput, Stack, Tabs, Text, Tooltip } from "@mantine/core";
import { useElementSize } from "@mantine/hooks";
import { IconArrowLeft, IconEye, IconPencil } from "@tabler/icons-react";

import { useSession } from "@homarr/auth/client";
import { useOptionalBoard } from "@homarr/boards/context";
import { useBoardDraftChanges } from "@homarr/boards/draft-changes";
import { calculateBoardUiScale } from "@homarr/boards/scale";
import type { WidgetKind } from "@homarr/definitions";
import { createModal, ModalFormFooter, modalSizeForm } from "@homarr/modals";
import type { SettingsContextProps } from "@homarr/settings/creator";
import { useI18n } from "@homarr/translation/client";
import { IntegrationAvatar } from "@homarr/ui";
import type { BoardItemAdvancedOptions } from "@homarr/validation/shared";

import { FormProvider, WidgetResourceEditingContext } from "../_inputs/form";
import type { WidgetComponentProps, WidgetDefinition } from "../definition";
import { reduceWidgetOptionsWithDefinition } from "../manifest";
import type { IntegrationSelectOption } from "../widget-integration-select";
import type { EmbeddedAppEditFormHandle } from "./embedded-app-edit-form";
import { EmbeddedAppEditForm } from "./embedded-app-edit-form";
import { WidgetPreviewSizeContext } from "./preview-size-context";
import type { WidgetContentSize } from "./preview-size-context";
import { widgetEditorModalStyles } from "./styles";
import {
  focusWidgetEditorError,
  normalizeWidgetEditorState,
  useWidgetEditorForm,
  WidgetEditorFields,
} from "./widget-editor-form";
import { WidgetLivePreview } from "./widget-live-preview";
import type { WidgetPreviewMode } from "./widget-live-preview";
import classes from "./widget-edit-modal.module.css";
import { WidgetEditFooter, WidgetEditWorkspace } from "./widget-edit-workspace";

export interface WidgetEditModalState {
  options: Record<string, unknown>;
  integrationIds: string[];
  advancedOptions: BoardItemAdvancedOptions;
}

export interface WidgetEditModalSize {
  width: number;
  height: number;
}

export interface WidgetPreviewDimensions extends WidgetEditModalSize {
  scale?: number;
}

interface WidgetEditPreviewResizeOptions {
  initialSize: WidgetEditModalSize;
  maximumSize: WidgetEditModalSize;
  getDimensions?: (size: WidgetEditModalSize) => WidgetPreviewDimensions;
}

export interface EmbeddedIntegrationEditFormHandle {
  isDirty: () => boolean;
  submitIfDirty: () => Promise<boolean>;
}

export interface EmbeddedIntegrationEditFormProps {
  integrationId: string;
  handleRef: React.Ref<EmbeddedIntegrationEditFormHandle>;
  onSuccess?: () => void;
}

export interface WidgetEditModalProps<TSort extends WidgetKind> {
  kind: TSort;
  definition: WidgetDefinition;
  value: WidgetEditModalState;
  onSuccessfulEdit: (value: WidgetEditModalState, size?: WidgetEditModalSize) => void | boolean;
  integrationData: IntegrationSelectOption[];
  integrationSupport: boolean;
  settings: SettingsContextProps;
  itemId?: string;
  boardId?: string;
  appId?: string;
  allowResourceEditing?: boolean;
  integrationEditForm?: ComponentType<EmbeddedIntegrationEditFormProps>;
  onIntegrationSaved?: () => void;
  onOpenNewIntegration?: (onCreated?: (id: string) => void) => void;
  previewComponent?: ComponentType<WidgetComponentProps<TSort>>;
  previewDimensions?: WidgetPreviewDimensions;
  previewSectionId?: string;
  previewResize?: WidgetEditPreviewResizeOptions;
  previewWrapper?: ComponentType<PropsWithChildren>;
  previewMode?: WidgetPreviewMode;
}

interface WidgetEditPreviewProps {
  kind: WidgetKind;
  Component: ComponentType<WidgetComponentProps<WidgetKind>>;
  definition: WidgetDefinition;
  state: WidgetEditModalState;
  itemId?: string;
  boardId?: string;
  dimensions?: WidgetPreviewDimensions;
  sectionId?: string;
  integrationData: IntegrationSelectOption[];
  onChangeOptions: (newOptions: Record<string, unknown>) => void;
  resize?: {
    size: WidgetEditModalSize;
    maximumSize: WidgetEditModalSize;
    onChange: (size: WidgetEditModalSize) => void;
  };
  PreviewWrapper?: ComponentType<PropsWithChildren>;
  previewMode?: WidgetPreviewMode;
}

const normalizePreviewSize = (size: WidgetEditModalSize, maximumSize: WidgetEditModalSize): WidgetEditModalSize => ({
  width: Math.max(1, Math.min(Math.round(size.width), maximumSize.width)),
  height: Math.max(1, Math.min(Math.round(size.height), maximumSize.height)),
});

const WidgetEditPreview = ({
  kind,
  Component,
  definition,
  state,
  itemId,
  boardId,
  dimensions = { width: 400, height: 240 },
  sectionId,
  integrationData,
  onChangeOptions,
  resize,
  PreviewWrapper,
  previewMode = "board",
}: WidgetEditPreviewProps) => {
  const t = useI18n();
  const tItem = useI18n("item.edit");
  const board = useOptionalBoard();
  const generatedPreviewId = useId().replaceAll(":", "");
  const { ref, width: availableWidth, height: availableHeight } = useElementSize<HTMLDivElement>();
  const [boardAppearance, setBoardAppearance] = useState<{
    scale: number;
    width?: number;
    height?: number;
    inset: number;
    style: CSSProperties;
  }>();

  useEffect(() => {
    if (previewMode === "standalone") return;

    let item: HTMLElement | null = null;
    if (itemId) {
      item = document.querySelector<HTMLElement>(
        `[data-grid-item-id="${CSS.escape(itemId)}"] [data-grid-item-content]`,
      );
    }
    const canvas = document.querySelector<HTMLElement>("[data-board-canvas-content]");
    let section: HTMLElement | null = null;
    if (sectionId) section = document.querySelector<HTMLElement>(`[data-grid-section-id="${CSS.escape(sectionId)}"]`);
    section ??= item?.closest<HTMLElement>("[data-grid-section-id]") ?? null;
    const source = item ?? section ?? canvas;
    if (!source) return;

    const updateAppearance = () => {
      const computed = getComputedStyle(source);
      // Inherit board sizing, not the existing item's custom CSS overrides.
      const inherited = getComputedStyle(section ?? canvas ?? source);
      const style = Object.fromEntries(
        Array.from(inherited)
          .filter((property) =>
            /^--(?:mantine-(?:scale$|spacing-|font-size-|radius-|h\d-font-size)|board-canvas-)/.test(property),
          )
          .map((property) => [property, inherited.getPropertyValue(property)]),
      ) as CSSProperties;
      setBoardAppearance({
        scale: source.getBoundingClientRect().width / Number.parseFloat(computed.width),
        width: item ? Number.parseFloat(computed.width) : undefined,
        height: item ? Number.parseFloat(computed.height) : undefined,
        // SectionGrid uses a fixed 10px visual inset on each side of new widgets.
        inset: item ? 0 : 10 * (Number.parseFloat(inherited.getPropertyValue("--board-canvas-inverse-scale")) || 1),
        style,
      });
    };
    updateAppearance();
    const observer = new ResizeObserver(updateAppearance);
    observer.observe(source);
    if (canvas && canvas !== source) observer.observe(canvas);
    const mutationObserver = new MutationObserver(updateAppearance);
    if (canvas) mutationObserver.observe(canvas, { attributes: true, attributeFilter: ["style", "class"] });
    if (section) mutationObserver.observe(section, { attributes: true, attributeFilter: ["style", "class"] });
    return () => {
      mutationObserver.disconnect();
      observer.disconnect();
    };
  }, [itemId, sectionId, board?.id, previewMode]);

  let previewAppearance = boardAppearance;
  let displayScale = boardAppearance?.scale ?? dimensions.scale ?? 1;
  if (previewMode === "standalone") {
    previewAppearance = undefined;
    displayScale = 1;
  }
  const sourceWidth = Math.max(previewAppearance?.width ?? dimensions.width - 2 * (previewAppearance?.inset ?? 0), 1);
  const sourceHeight = Math.max(
    previewAppearance?.height ?? dimensions.height - 2 * (previewAppearance?.inset ?? 0),
    1,
  );
  if (!Number.isFinite(displayScale) || displayScale <= 0) displayScale = 1;
  let previewScale = displayScale;
  if (availableWidth > 0 && availableHeight > 0) {
    previewScale = Math.min(availableWidth / sourceWidth, availableHeight / sourceHeight, displayScale);
  }
  const roundedWidth = Math.round(sourceWidth * displayScale);
  const roundedHeight = Math.round(sourceHeight * displayScale);
  const reportSize = useContext(WidgetPreviewSizeContext)?.setSize;
  useEffect(() => {
    reportSize?.({ width: roundedWidth, height: roundedHeight });
  }, [reportSize, roundedWidth, roundedHeight]);
  const previewWidth = sourceWidth * previewScale;
  const previewHeight = sourceHeight * previewScale;
  const hasIntegrationSupport = "supportedIntegrations" in definition;
  const integrationRequired = hasIntegrationSupport && definition.integrationsRequired !== false;
  const isMissingIntegration = integrationRequired && state.integrationIds.length === 0;
  let componentItemId = itemId;
  if (kind === "assistant" || kind === "timer") {
    componentItemId = `widget-preview-${generatedPreviewId}`;
  }
  const isPendingCustomWidget = kind === "customApi" && !itemId;
  const handleResizeValue = (dimension: keyof WidgetEditModalSize, value: string | number) => {
    if (typeof value !== "number" || !Number.isFinite(value) || !resize) return;
    resize.onChange(
      normalizePreviewSize(
        {
          ...resize.size,
          [dimension]: value,
        },
        resize.maximumSize,
      ),
    );
  };

  return (
    <Stack className={classes.previewPanel} gap={0}>
      <Center ref={ref} className={classes.previewCanvas}>
        {resize && (
          <Group className={classes.previewSizeControls} gap={6} wrap="nowrap">
            <Text size="xs" fw={600} c="dimmed">
              {tItem("preview.size")}
            </Text>
            <Tooltip label={t("item.moveResize.field.width.label")}>
              <NumberInput
                className={classes.previewSizeInput}
                aria-label={t("item.moveResize.field.width.label")}
                value={resize.size.width}
                onChange={(value) => handleResizeValue("width", value)}
                min={1}
                max={resize.maximumSize.width}
                step={1}
                allowDecimal={false}
                allowNegative={false}
                clampBehavior="strict"
                size="xs"
                leftSection={t("item.moveResize.field.width.shortLabel")}
                leftSectionPointerEvents="none"
              />
            </Tooltip>
            <Text size="xs" c="dimmed" aria-hidden>
              ×
            </Text>
            <Tooltip label={t("item.moveResize.field.height.label")}>
              <NumberInput
                className={classes.previewSizeInput}
                aria-label={t("item.moveResize.field.height.label")}
                value={resize.size.height}
                onChange={(value) => handleResizeValue("height", value)}
                min={1}
                max={resize.maximumSize.height}
                step={1}
                allowDecimal={false}
                allowNegative={false}
                clampBehavior="strict"
                size="xs"
                leftSection={t("item.moveResize.field.height.shortLabel")}
                leftSectionPointerEvents="none"
              />
            </Tooltip>
          </Group>
        )}
        <Badge className={classes.previewDimensions} size="xs" variant="light" color="gray">
          {Math.round(sourceWidth)} × {Math.round(sourceHeight)}
        </Badge>
        {isMissingIntegration ? (
          <Alert color="gray" variant="light" icon={<IconEye size={18} />} maw={320}>
            {tItem("preview.integrationRequired")}
          </Alert>
        ) : (
          <Box
            className={classes.previewViewport}
            style={{
              ...previewAppearance?.style,
              "--board-canvas-ui-scale": calculateBoardUiScale(displayScale),
              width: previewWidth,
              height: previewHeight,
            }}
          >
            <WidgetLivePreview
              kind={kind}
              Component={Component}
              definition={definition}
              options={state.options}
              integrationIds={state.integrationIds}
              advancedOptions={state.advancedOptions}
              integrationData={integrationData}
              fallbackWidth={dimensions.width}
              fallbackHeight={dimensions.height}
              displayScale={displayScale}
              itemId={componentItemId}
              boardId={boardId}
              isEditMode={isPendingCustomWidget}
              onChangeOptions={onChangeOptions}
              PreviewWrapper={PreviewWrapper}
              previewMode={previewMode}
              shellStyle={{
                width: sourceWidth,
                height: sourceHeight,
                transform: `scale(${previewScale})`,
              }}
            />
          </Box>
        )}
      </Center>
    </Stack>
  );
};

export const getSelectedWidgetIntegrations = (
  integrationData: readonly IntegrationSelectOption[],
  selectedIds: readonly string[],
) => integrationData.filter((integration) => selectedIds.includes(integration.id));

export const WidgetEditModal = createModal<WidgetEditModalProps<WidgetKind>>(({ actions, innerProps }) => {
  const tItem = useI18n("item.edit");
  const tCommon = useI18n("common");
  const board = useOptionalBoard();
  let boardId = innerProps.boardId;
  if (innerProps.previewMode !== "standalone") boardId ??= board?.id;
  const { data: session } = useSession();
  const appEditRef = useRef<EmbeddedAppEditFormHandle>(null);
  const integrationEditHandles = useRef(new Map<string, EmbeddedIntegrationEditFormHandle>());
  const integrationEditRefCallbacks = useRef(
    new Map<string, (handle: EmbeddedIntegrationEditFormHandle | null) => void>(),
  );
  const [mountedIntegrationIds, setMountedIntegrationIds] = useState<string[]>([]);
  const [activeIntegrationId, setActiveIntegrationId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [contentSize, setContentSize] = useState<WidgetContentSize | null>(null);
  const contentSizeContext = useMemo(() => ({ size: contentSize, setSize: setContentSize }), [contentSize]);
  const [previewSize, setPreviewSize] = useState<WidgetEditModalSize | null>(() => {
    const resize = innerProps.previewResize;
    if (!resize) return null;
    return normalizePreviewSize(resize.initialSize, resize.maximumSize);
  });
  const widgetFormId = useId();

  const { definition } = innerProps;
  const form = useWidgetEditorForm({
    definition,
    value: {
      ...innerProps.value,
      options: {
        ...reduceWidgetOptionsWithDefinition(definition, innerProps.settings, innerProps.value.options),
        ...innerProps.value.options,
      },
    },
    integrationSupport: innerProps.integrationSupport,
    settings: innerProps.settings,
  });
  useBoardDraftChanges(boardId, () => {
    if (form.isDirty() || appEditRef.current?.isDirty()) return true;
    if (Array.from(integrationEditHandles.current.values()).some((handle) => handle.isDirty())) return true;
    const resize = innerProps.previewResize;
    if (!resize || !previewSize) return false;
    const initialSize = normalizePreviewSize(resize.initialSize, resize.maximumSize);
    return initialSize.width !== previewSize.width || initialSize.height !== previewSize.height;
  });

  const allowResourceEditing = innerProps.allowResourceEditing !== false;
  const canModifyApps = session?.user.permissions.includes("app-modify-all") ?? false;
  const canConfigureWidget = innerProps.kind !== "customApi" || (session?.user.permissions.includes("admin") ?? false);
  const appId = innerProps.appId;
  const showAppTab = allowResourceEditing && innerProps.kind === "app" && canModifyApps && Boolean(appId);
  const canModifyAllIntegrations = session?.user.permissions.includes("integration-full-all") ?? false;
  const selectedIntegrations = getSelectedWidgetIntegrations(innerProps.integrationData, form.values.integrationIds);
  const editableIntegrationIds = selectedIntegrations
    .filter((integration) => canModifyAllIntegrations || integration.permissions?.hasFullAccess === true)
    .map((integration) => integration.id);
  let soleEditableIntegrationId: string | null = null;
  if (selectedIntegrations.length === 1) {
    soleEditableIntegrationId = editableIntegrationIds[0] ?? null;
  }

  let displayedIntegrationId = soleEditableIntegrationId;
  if (activeIntegrationId && editableIntegrationIds.includes(activeIntegrationId)) {
    displayedIntegrationId = activeIntegrationId;
  }
  const integrationIdsToRender = mountedIntegrationIds.filter((id) => editableIntegrationIds.includes(id));
  if (displayedIntegrationId && !integrationIdsToRender.includes(displayedIntegrationId)) {
    integrationIdsToRender.push(displayedIntegrationId);
  }
  const IntegrationEditForm = innerProps.integrationEditForm;
  const showIntegrationTab = allowResourceEditing && Boolean(IntegrationEditForm) && selectedIntegrations.length > 0;
  const showResourceTabs = showAppTab || showIntegrationTab;
  const [activeTab, setActiveTab] = useState<string | null>("widget");

  useEffect(() => {
    if (activeTab === "integration" && !showIntegrationTab) setActiveTab("widget");
    if (activeTab === "app" && !showAppTab) setActiveTab("widget");
  }, [activeTab, showAppTab, showIntegrationTab]);

  const getIntegrationEditRef = (integrationId: string) => {
    const existingCallback = integrationEditRefCallbacks.current.get(integrationId);
    if (existingCallback) {
      return existingCallback;
    }

    const callback = (handle: EmbeddedIntegrationEditFormHandle | null) => {
      if (handle) {
        integrationEditHandles.current.set(integrationId, handle);
      } else {
        integrationEditHandles.current.delete(integrationId);
      }
    };
    integrationEditRefCallbacks.current.set(integrationId, callback);
    return callback;
  };

  const beginEditingIntegration = (integrationId: string) => {
    setMountedIntegrationIds((current) => {
      if (current.includes(integrationId)) {
        return current;
      }
      return [...current, integrationId];
    });
    setActiveIntegrationId(integrationId);
  };

  const handleSubmit = form.onSubmit(
    async (values) => {
      setIsSubmitting(true);
      try {
        let appSaved = true;
        if (showAppTab) appSaved = await (appEditRef.current?.submitIfDirty() ?? false);

        if (!appSaved) {
          setActiveTab("app");
          return;
        }

        for (const [integrationId, integrationEditHandle] of integrationEditHandles.current.entries()) {
          const integrationSaved = await integrationEditHandle.submitIfDirty();
          if (!integrationSaved) {
            beginEditingIntegration(integrationId);
            setActiveTab("integration");
            return;
          }
        }

        const saved = innerProps.onSuccessfulEdit(normalizeWidgetEditorState(values), previewSize ?? undefined);
        if (saved === false) return;
        actions.closeModal();
      } finally {
        setIsSubmitting(false);
      }
    },
    (errors, _values, event) => {
      setActiveTab("widget");
      focusWidgetEditorError(form, errors, event);
    },
  );

  const onFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    handleSubmit(event);
  };

  const handlePreviewOptionsChange = (newOptions: Record<string, unknown>) => {
    form.setFieldValue("options", {
      ...form.values.options,
      ...newOptions,
    });
  };

  const previewResize = innerProps.previewResize;
  let previewDimensions = innerProps.previewDimensions;
  let resizeControls: WidgetEditPreviewProps["resize"];
  if (previewSize && previewResize?.getDimensions) {
    previewDimensions = previewResize.getDimensions(previewSize);
    resizeControls = {
      size: previewSize,
      maximumSize: previewResize.maximumSize,
      onChange: setPreviewSize,
    };
  }

  const widgetFormContent = (
    <WidgetEditWorkspace
      preview={
        innerProps.previewComponent && (
          <WidgetEditPreview
            kind={innerProps.kind}
            Component={innerProps.previewComponent}
            definition={definition}
            state={form.values}
            itemId={innerProps.itemId}
            boardId={boardId}
            dimensions={previewDimensions}
            sectionId={innerProps.previewSectionId}
            integrationData={innerProps.integrationData}
            onChangeOptions={handlePreviewOptionsChange}
            resize={resizeControls}
            PreviewWrapper={innerProps.previewWrapper}
            previewMode={innerProps.previewMode}
          />
        )
      }
    >
      <WidgetEditorFields
        kind={innerProps.kind}
        definition={definition}
        initialOptions={innerProps.value.options}
        integrationData={innerProps.integrationData}
        integrationSupport={innerProps.integrationSupport}
        settings={innerProps.settings}
        itemId={innerProps.itemId}
        boardId={boardId}
        formId={widgetFormId}
        canConfigureWidget={canConfigureWidget}
        onOpenNewIntegration={allowResourceEditing ? innerProps.onOpenNewIntegration : undefined}
        onSubmit={onFormSubmit}
      />
    </WidgetEditWorkspace>
  );

  const footer = (
    <WidgetEditFooter>
      <ModalFormFooter onCancel={actions.closeModal} form={widgetFormId} loading={isSubmitting} />
    </WidgetEditFooter>
  );

  return (
    <WidgetResourceEditingContext.Provider value={allowResourceEditing}>
      <FormProvider form={form}>
        <WidgetPreviewSizeContext.Provider value={contentSizeContext}>
          <Stack gap={0} mih={0} flex={1}>
            <Box p="md" pt={0} mih={0} flex={1} style={{ overflowY: "auto" }}>
              {showResourceTabs ? (
                <Tabs value={activeTab} onChange={setActiveTab} keepMounted keepMountedMode="display-none">
                  <Tabs.List grow>
                    <Tabs.Tab value="widget">{tItem("tab.widget")}</Tabs.Tab>
                    {showAppTab && <Tabs.Tab value="app">{tItem("tab.app")}</Tabs.Tab>}
                    {showIntegrationTab && <Tabs.Tab value="integration">{tItem("tab.integration")}</Tabs.Tab>}
                  </Tabs.List>
                  <Tabs.Panel value="widget" pt="sm">
                    {widgetFormContent}
                  </Tabs.Panel>
                  {showAppTab && (
                    <Tabs.Panel value="app" pt="sm">
                      {appId && <EmbeddedAppEditForm appId={appId} handleRef={appEditRef} />}
                    </Tabs.Panel>
                  )}
                  {showIntegrationTab && (
                    <Tabs.Panel value="integration" pt="sm">
                      <Stack>
                        {displayedIntegrationId === null && (
                          <>
                            <Text size="sm" c="dimmed">
                              {tItem("integration.description")}
                            </Text>
                            {selectedIntegrations.map((integration) => {
                              const canEdit = editableIntegrationIds.includes(integration.id);
                              return (
                                <Group key={integration.id} justify="space-between" wrap="nowrap" gap="sm">
                                  <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
                                    <IntegrationAvatar kind={integration.kind} size="sm" />
                                    <Stack gap={0} style={{ minWidth: 0 }}>
                                      <Text fw={600} size="sm" truncate>
                                        {integration.name}
                                      </Text>
                                      <Text size="xs" c="dimmed" truncate>
                                        {integration.url}
                                      </Text>
                                    </Stack>
                                  </Group>
                                  {canEdit ? (
                                    <Button
                                      type="button"
                                      variant="light"
                                      leftSection={<IconPencil size={16} />}
                                      onClick={() => beginEditingIntegration(integration.id)}
                                      aria-label={tItem("integration.editLabel", { name: integration.name })}
                                    >
                                      {tItem("integration.action")}
                                    </Button>
                                  ) : (
                                    <Text size="xs" c="dimmed" ta="end">
                                      {tItem("integration.fullAccessRequired")}
                                    </Text>
                                  )}
                                </Group>
                              );
                            })}
                          </>
                        )}
                        {displayedIntegrationId !== null && selectedIntegrations.length > 1 && (
                          <Button
                            type="button"
                            variant="subtle"
                            leftSection={<IconArrowLeft size={16} />}
                            onClick={() => setActiveIntegrationId(null)}
                            style={{ alignSelf: "start" }}
                          >
                            {tCommon("action.previous")}
                          </Button>
                        )}
                        {integrationIdsToRender.map((integrationId) => (
                          <Box key={integrationId} hidden={displayedIntegrationId !== integrationId}>
                            {IntegrationEditForm && (
                              <IntegrationEditForm
                                integrationId={integrationId}
                                handleRef={getIntegrationEditRef(integrationId)}
                                onSuccess={innerProps.onIntegrationSaved}
                              />
                            )}
                          </Box>
                        ))}
                      </Stack>
                    </Tabs.Panel>
                  )}
                </Tabs>
              ) : (
                widgetFormContent
              )}
            </Box>
            {footer}
          </Stack>
        </WidgetPreviewSizeContext.Provider>
      </FormProvider>
    </WidgetResourceEditingContext.Provider>
  );
}).withOptions({
  keepMounted: true,
  defaultTitle(t) {
    return t("item.edit.title");
  },
  size: modalSizeForm,
  styles: widgetEditorModalStyles,
  closeOnClickOutside: false,
});
