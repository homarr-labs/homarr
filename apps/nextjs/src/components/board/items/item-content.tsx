import type { ComponentType, CSSProperties, MutableRefObject, PropsWithChildren } from "react";
import { memo, Suspense, use, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Box, Button, Center, Portal, Text } from "@mantine/core";
import { useInViewport, useIsomorphicEffect } from "@mantine/hooks";
import { QueryErrorResetBoundary, useQueryClient } from "@tanstack/react-query";
import combineClasses from "clsx";
import { NoIntegrationSelectedError } from "@homarr/widgets/errors/classes";
import type { FallbackProps } from "react-error-boundary";
import { ErrorBoundary } from "react-error-boundary";

import { useRequiredBoard } from "@homarr/boards/context";
import { useEditMode } from "@homarr/boards/edit-mode";
import { getWidgetName } from "@homarr/definitions";
import { useSettings } from "@homarr/settings";
import { useI18n } from "@homarr/translation/client";
import { useDeferredElementSize } from "@homarr/ui/hooks";
import { WidgetError } from "@homarr/widgets/errors";
import {
  createWidgetRuntimeState,
  getWidgetQueryKeys,
  supportsAdvancedFocus as definitionSupportsAdvancedFocus,
} from "@homarr/widgets/definition";
import type { WidgetComponentProps, WidgetDefinition, WidgetRuntimeRef } from "@homarr/widgets/definition";
import { initialWidgetResources } from "@homarr/widgets/initial-widget-resources";
import { loadWidgetModule, loadWidgetResources, reduceWidgetOptionsWithDefinition } from "@homarr/widgets/manifest";
import { WidgetCardShell, WidgetTitleBadge } from "@homarr/widgets/widget-card-shell";

import type { SectionItem } from "~/app/[locale]/boards/_types";
import { getLogicalTrackSize } from "~/components/board/layout";
import { useBoardCanvasScale } from "~/components/board/layout/scaled-board-canvas";
import advancedFocusClasses from "../advanced-focus/advanced-focus.module.css";
import { useAdvancedFocus } from "../advanced-focus/context";
import { startAdvancedFocusEntrance } from "../advanced-focus/entrance";
import { getAdvancedFocusClosePosition, getAdvancedFocusRect } from "../advanced-focus/geometry";
import { AdvancedFocusManualSurface } from "../advanced-focus/manual-surface";
import { redirectShiftWheel } from "../advanced-focus/wheel";
import { useBoardEditorTools } from "../editor-tools";
import { useBoardGridPortalHost } from "../sections/grid/grid-portal-host";
import { useItemActions } from "./item-actions";
import itemContentClasses from "./item-content.module.css";
import { WidgetContextMenu } from "./widget-context-menu";
import { removeWidgetDataQueries } from "./widget-query-recovery";

interface BoardItemContentProps {
  item: SectionItem;
}

type BoardItemCardProps = PropsWithChildren<{
  item: SectionItem;
  innerRef: (element: HTMLDivElement | null) => void;
}>;

const BoardItemCard = ({ item, innerRef, children }: BoardItemCardProps) => {
  const board = useRequiredBoard();

  return (
    <WidgetCardShell
      innerRef={innerRef}
      kind={item.kind}
      advancedOptions={item.advancedOptions}
      opacity={board.opacity / 100}
      w="100%"
      h="100%"
      data-grid-item-content
      radius={board.itemRadius ?? "default"}
      p={0}
    >
      {children}
    </WidgetCardShell>
  );
};

const WidgetDefinitionLoadError = ({
  error,
  resetErrorBoundary,
  item,
  innerRef,
}: FallbackProps & Pick<BoardItemCardProps, "item" | "innerRef">) => (
  <BoardItemCard item={item} innerRef={innerRef}>
    <Center h="100%">
      <WidgetError error={error} resetErrorBoundary={resetErrorBoundary} />
    </Center>
  </BoardItemCard>
);

const BoardItemPendingCard = ({ item, innerRef }: Pick<BoardItemCardProps, "item" | "innerRef">) => {
  const t = useI18n();

  return (
    <BoardItemCard item={item} innerRef={innerRef}>
      <Text c="dimmed" size="sm" p="sm">
        {getWidgetName(item.kind, t)}
      </Text>
    </BoardItemCard>
  );
};

const subscribeToHydration = () => () => undefined;
const getHydratedSnapshot = () => true;
const getServerHydratedSnapshot = () => false;

export const BoardItemContent = ({ item }: BoardItemContentProps) => {
  const canRenderBeforeHydration = item.kind === "app" || item.kind === "bookmarks";
  const canRenderWidget = useSyncExternalStore(
    subscribeToHydration,
    getHydratedSnapshot,
    canRenderBeforeHydration ? getHydratedSnapshot : getServerHydratedSnapshot,
  );
  const { ref, width: measuredWidth, height: measuredHeight } = useDeferredElementSize<HTMLDivElement>();
  const { getEntryRuntime } = useBoardGridPortalHost();
  const { widgetStateRef, widgetRuntimeRef } = getEntryRuntime(item.id, createBoardItemRuntime);
  const width = measuredWidth || getLogicalTrackSize(item.width);
  const height = measuredHeight || getLogicalTrackSize(item.height);

  // App and bookmark HTML is already in the initial document. Other widget
  // modules render after hydration while their server queries already run.
  if (!canRenderWidget) {
    return <BoardItemPendingCard item={item} innerRef={ref} />;
  }

  const content = (
    <LoadedBoardItemContent
      item={item}
      width={width}
      height={height}
      widgetStateRef={widgetStateRef}
      widgetRuntimeRef={widgetRuntimeRef}
      contentRef={ref}
    />
  );

  return (
    <ErrorBoundary
      resetKeys={[item.kind]}
      fallbackRender={(fallbackProps) => <WidgetDefinitionLoadError {...fallbackProps} item={item} innerRef={ref} />}
    >
      {item.kind === "app" ? (
        content
      ) : (
        <Suspense fallback={<BoardItemPendingCard item={item} innerRef={ref} />}>{content}</Suspense>
      )}
    </ErrorBoundary>
  );
};

const createBoardItemRuntime = () => ({
  widgetStateRef: { current: null } as MutableRefObject<Record<string, unknown> | null>,
  widgetRuntimeRef: { current: createWidgetRuntimeState() } as WidgetRuntimeRef,
});

interface LoadedBoardItemContentProps {
  item: SectionItem;
  width: number;
  height: number;
  widgetStateRef: MutableRefObject<Record<string, unknown> | null>;
  widgetRuntimeRef: WidgetRuntimeRef;
  contentRef: (element: HTMLDivElement | null) => void;
}

const LoadedBoardItemContent = (props: LoadedBoardItemContentProps) => {
  if (props.item.kind === "app") {
    const Component = initialWidgetResources.app.Component as ComponentType<WidgetComponentProps<SectionItem["kind"]>>;
    return (
      <ResolvedBoardItemContent {...props} definition={initialWidgetResources.app.definition} Component={Component} />
    );
  }
  if (props.item.kind === "bookmarks") {
    const Component = initialWidgetResources.bookmarks.Component as ComponentType<
      WidgetComponentProps<SectionItem["kind"]>
    >;
    return (
      <ResolvedBoardItemContent
        {...props}
        definition={initialWidgetResources.bookmarks.definition}
        Component={Component}
      />
    );
  }
  return <DynamicBoardItemContent {...props} />;
};

const DynamicBoardItemContent = (props: LoadedBoardItemContentProps) => {
  const { definition } = use(loadWidgetModule(props.item.kind));
  if (definition.deferUntilVisible)
    return <ResolvedBoardItemContent {...props} definition={definition} Component={null} />;
  return <LoadedDynamicBoardItemContent {...props} />;
};

const LoadedDynamicBoardItemContent = (props: LoadedBoardItemContentProps) => {
  const resources = use(loadWidgetResources(props.item.kind));
  return <ResolvedBoardItemContent {...props} {...resources} />;
};

const ResolvedBoardItemContent = ({
  item,
  width,
  height,
  widgetStateRef,
  widgetRuntimeRef,
  contentRef,
  definition,
  Component,
}: LoadedBoardItemContentProps & {
  definition: WidgetDefinition;
  Component: ComponentType<WidgetComponentProps<SectionItem["kind"]>> | null;
}) => {
  const sourceRef = useRef<HTMLDivElement>(null);
  const advancedFocusTriggerRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const widgetContentRef = useRef<HTMLDivElement>(null);
  const [advancedSize, setAdvancedSize] = useState<{ width: number; height: number } | null>(null);
  const previewEntranceFrameRef = useRef<number | null>(null);
  const board = useRequiredBoard();
  const boardCanvasScale = useBoardCanvasScale();
  const t = useI18n();
  const [isEditMode] = useEditMode();
  const BoardItemMenu = useBoardEditorTools()?.BoardItemMenu;
  const settings = useSettings();
  const menuItem = useMemo(
    () => ({ ...item, options: reduceWidgetOptionsWithDefinition(definition, settings, item.options) }),
    [definition, item, settings],
  );
  const [manualSurface, setManualSurface] = useState<HTMLDivElement | null>(null);
  const [surfacePortalTarget, setSurfacePortalTarget] = useState<HTMLDivElement | null>(null);
  const { active, viewportSize, open, close, dismiss, hover, leave } = useAdvancedFocus();
  const { width: viewportWidth, height: viewportHeight } = viewportSize;
  const supportsAdvancedFocus = definitionSupportsAdvancedFocus(definition);
  const widgetName = getWidgetName(item.kind, t);
  const previewDimensions = useMemo(
    () => ({ width, height, scale: boardCanvasScale }),
    [boardCanvasScale, height, width],
  );
  const advancedViewLabel = t("item.advancedFocus.label", { widget: widgetName });
  const advancedViewId = `advanced-focus-${item.id}`;
  const activeFocus = supportsAdvancedFocus && active?.itemId === item.id ? active : null;
  const isAdvanced = activeFocus !== null;
  const advancedRect = activeFocus
    ? getAdvancedFocusRect(activeFocus.sourceRect, { width: viewportWidth, height: viewportHeight })
    : null;
  const closePosition = advancedRect ? getAdvancedFocusClosePosition(advancedRect, viewportWidth) : null;
  const isPreview = activeFocus?.activation === "preview";
  const isManual = activeFocus?.activation === "manual";

  const mountWidgetContent = useCallback(
    (element: HTMLDivElement | null) => {
      widgetContentRef.current = element;
      return contentRef(element);
    },
    [contentRef],
  );

  useIsomorphicEffect(() => {
    const element = widgetContentRef.current;
    if (!isAdvanced || !element) {
      setAdvancedSize(null);
      return;
    }
    const style = getComputedStyle(element);
    setAdvancedSize({ width: Number.parseFloat(style.width), height: Number.parseFloat(style.height) });
  }, [advancedRect?.width, advancedRect?.height, isAdvanced, manualSurface]);

  useIsomorphicEffect(() => {
    if (!supportsAdvancedFocus) return;
    const target = document.createElement("div");
    target.className = advancedFocusClasses.surfacePortalTarget ?? "";
    setSurfacePortalTarget(target);
    return () => target.remove();
  }, [supportsAdvancedFocus]);

  useEffect(() => () => dismiss(item.id), [dismiss, item.id]);

  const openAdvancedView = useCallback(() => {
    const focused = document.activeElement;
    const restoreWidgetTrigger =
      focused instanceof HTMLElement &&
      focused.hasAttribute("data-widget-advanced-focus-trigger") &&
      sourceRef.current?.contains(focused);
    if (sourceRef.current)
      open(item.id, sourceRef.current, {
        activation: "manual",
        autofocusClose: true,
        restoreFocusTarget: () => {
          if (restoreWidgetTrigger) {
            const trigger = sourceRef.current?.querySelector<HTMLElement>("[data-widget-advanced-focus-trigger]");
            if (trigger) return trigger;
          }
          return advancedFocusTriggerRef.current ?? sourceRef.current;
        },
      });
  }, [item.id, open]);

  useEffect(() => {
    const surface = isManual ? manualSurface : cardRef.current;
    if (!isAdvanced || !surface) return;

    const handleWheel = (event: WheelEvent) => {
      if (!event.shiftKey) return;
      const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1;
      const delta = (event.deltaY || event.deltaX) * multiplier;
      if (!redirectShiftWheel(surface, event.target, delta)) return;
      event.preventDefault();
      event.stopPropagation();
    };

    surface.addEventListener("wheel", handleWheel, { capture: true, passive: false });
    return () => surface.removeEventListener("wheel", handleWheel, { capture: true });
  }, [isAdvanced, isManual, manualSurface]);

  const cancelPreviewEntrance = useCallback(() => {
    if (previewEntranceFrameRef.current === null) return;
    cancelAnimationFrame(previewEntranceFrameRef.current);
    previewEntranceFrameRef.current = null;
  }, []);

  const mountCompactHost = useCallback(
    (host: HTMLDivElement | null) => {
      if (!host || !surfacePortalTarget || isAdvanced) return;
      cancelPreviewEntrance();
      if (host.childNodes.length !== 1 || host.firstChild !== surfacePortalTarget) {
        host.replaceChildren(surfacePortalTarget);
      }
    },
    [cancelPreviewEntrance, isAdvanced, surfacePortalTarget],
  );

  const mountPreviewHost = useCallback(
    (host: HTMLDivElement | null) => {
      if (!host || !surfacePortalTarget || !isPreview) {
        if (!host) cancelPreviewEntrance();
        return;
      }

      if (activeFocus?.phase !== "visible") {
        host.append(surfacePortalTarget);
        return;
      }
      const card = cardRef.current;
      const readyClass = advancedFocusClasses.surfaceReady;
      if (!card || !readyClass) return;

      cancelPreviewEntrance();
      previewEntranceFrameRef.current = startAdvancedFocusEntrance(surfacePortalTarget, host, card, readyClass);
    },
    [activeFocus?.phase, cancelPreviewEntrance, isPreview, surfacePortalTarget],
  );

  const mountManualHost = useCallback(
    (host: HTMLDivElement | null) => {
      if (!host || !surfacePortalTarget || !isManual) return;
      cancelPreviewEntrance();
      host.append(surfacePortalTarget);
    },
    [cancelPreviewEntrance, isManual, surfacePortalTarget],
  );

  useEffect(() => cancelPreviewEntrance, [cancelPreviewEntrance]);

  const previewStyle =
    isPreview && advancedRect && activeFocus
      ? ({
          left: advancedRect.left,
          top: advancedRect.top,
          width: advancedRect.width,
          height: advancedRect.height,
          "--focus-translate-x": `${activeFocus.sourceRect.left - advancedRect.left}px`,
          "--focus-translate-y": `${activeFocus.sourceRect.top - advancedRect.top}px`,
          "--focus-scale-x": advancedRect.width > 0 ? activeFocus.sourceRect.width / advancedRect.width : 1,
          "--focus-scale-y": advancedRect.height > 0 ? activeFocus.sourceRect.height / advancedRect.height : 1,
        } as CSSProperties)
      : undefined;

  const widgetCard = (
    <WidgetCardShell
      innerRef={cardRef}
      kind={item.kind}
      advancedOptions={item.advancedOptions}
      opacity={isAdvanced ? 0.98 : board.opacity / 100}
      id={isPreview ? advancedViewId : undefined}
      role={isPreview ? "region" : undefined}
      aria-label={isPreview ? advancedViewLabel : undefined}
      data-advanced-focus-surface={isPreview || undefined}
      data-grid-item-content
      radius={board.itemRadius ?? "default"}
      p={isAdvanced ? undefined : 0}
      h={isManual ? "100%" : isAdvanced ? undefined : "100%"}
      w={isManual ? "100%" : isAdvanced ? undefined : "100%"}
      className={combineClasses(
        isPreview && advancedFocusClasses.surface,
        activeFocus?.phase === "closing" && isPreview && advancedFocusClasses.surfaceClosing,
      )}
      style={previewStyle}
    >
      <Box ref={mountWidgetContent} w="100%" h="100%" mih={0}>
        <ErrorBoundary
          resetKeys={[item]}
          fallbackRender={({ resetErrorBoundary, error }) => (
            <div
              className={itemContentClasses.editModeInertContent}
              data-board-grid-inert-content={isEditMode ? "true" : undefined}
              inert={isEditMode}
            >
              <WidgetError definition={definition} error={error} resetErrorBoundary={resetErrorBoundary} />
            </div>
          )}
        >
          <InnerContent
            item={item}
            width={advancedSize?.width ?? width}
            height={advancedSize?.height ?? height}
            displayScale={boardCanvasScale}
            widgetStateRef={widgetStateRef}
            widgetRuntimeRef={widgetRuntimeRef}
            displayMode={isAdvanced ? "advanced" : "compact"}
            openAdvancedView={supportsAdvancedFocus ? openAdvancedView : undefined}
            definition={definition}
            Component={Component}
          />
        </ErrorBoundary>
      </Box>
    </WidgetCardShell>
  );

  return (
    <>
      {isEditMode && BoardItemMenu && (
        <BoardItemMenu item={menuItem} definition={definition} previewDimensions={previewDimensions} />
      )}
      <WidgetContextMenu
        item={item}
        definition={definition}
        previewDimensions={previewDimensions}
        widgetStateRef={widgetStateRef}
        widgetRuntimeRef={widgetRuntimeRef}
        sourceRef={sourceRef}
        disabled={isAdvanced}
      >
        <Box
          ref={sourceRef}
          w="100%"
          h="100%"
          data-advanced-focus-source
          data-advanced-focus-enabled={supportsAdvancedFocus || undefined}
          data-item-id={item.id}
          role={!isEditMode && supportsAdvancedFocus ? "group" : undefined}
          aria-label={!isEditMode && supportsAdvancedFocus ? widgetName : undefined}
          onPointerEnter={() => {
            if (supportsAdvancedFocus && sourceRef.current) hover(item.id, sourceRef.current);
          }}
          onPointerLeave={() => {
            if (supportsAdvancedFocus) leave(item.id);
          }}
          className={combineClasses(isAdvanced && advancedFocusClasses.sourcePlaceholder)}
        >
          {!isEditMode && supportsAdvancedFocus && (
            <Button
              ref={advancedFocusTriggerRef}
              type="button"
              size="compact-xs"
              className={itemContentClasses.advancedFocusTrigger}
              aria-expanded={isAdvanced}
              aria-controls={isAdvanced ? advancedViewId : undefined}
              aria-keyshortcuts="Shift+Control Shift+Meta"
              data-advanced-focus-trigger
              onClick={openAdvancedView}
            >
              {t("item.advancedFocus.open")}
            </Button>
          )}
          <div ref={mountCompactHost} className={advancedFocusClasses.surfaceHost}>
            {!supportsAdvancedFocus && widgetCard}
          </div>
          {surfacePortalTarget && createPortal(widgetCard, surfacePortalTarget)}
          {isPreview && (
            <Portal reuseTargetNode={false}>
              <div ref={mountPreviewHost} className={advancedFocusClasses.surfaceHostAdvanced} />
            </Portal>
          )}
          {isManual && activeFocus && advancedRect && closePosition && (
            <AdvancedFocusManualSurface
              opened={activeFocus.phase === "visible"}
              phase={activeFocus.phase}
              id={advancedViewId}
              label={advancedViewLabel}
              closeLabel={t("item.advancedFocus.close")}
              rect={advancedRect}
              closePosition={closePosition}
              sourceRect={activeFocus.sourceRect}
              radius={board.itemRadius ?? "default"}
              contentRef={setManualSurface}
              onClose={() => close()}
            >
              <div ref={mountManualHost} className={advancedFocusClasses.manualSurfaceMount} />
            </AdvancedFocusManualSurface>
          )}
        </Box>
      </WidgetContextMenu>
      {!isAdvanced && (
        <WidgetTitleBadge
          advancedOptions={item.advancedOptions}
          opacity={board.opacity / 100}
          radius={board.itemRadius ?? "default"}
        />
      )}
    </>
  );
};

interface InnerContentProps {
  item: SectionItem;
  width: number;
  height: number;
  displayScale: number;
  openAdvancedView?: () => void;
  widgetStateRef: MutableRefObject<Record<string, unknown> | null>;
  widgetRuntimeRef: WidgetRuntimeRef;
  displayMode: "compact" | "advanced";
  definition: WidgetDefinition;
  Component: ComponentType<WidgetComponentProps<SectionItem["kind"]>> | null;
}

const InnerContent = memo(function InnerContent({ item, definition, Component, ...dimensions }: InnerContentProps) {
  const settings = useSettings();
  const board = useRequiredBoard();
  const [isEditMode] = useEditMode();
  const options = reduceWidgetOptionsWithDefinition(definition, settings, item.options);
  const { removeItem, updateItemOptions } = useItemActions();
  const updateOptions = ({ newOptions }: { newOptions: Record<string, unknown> }) =>
    updateItemOptions({ itemId: item.id, newOptions });
  const widgetSupportsIntegrations =
    "supportedIntegrations" in definition && (definition.supportedIntegrations?.length ?? 0) >= 1;
  const queryClient = useQueryClient();
  const widgetQueryKeys = getWidgetQueryKeys(definition, item.kind);

  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <ErrorBoundary
          onReset={() => {
            removeWidgetDataQueries(queryClient, widgetQueryKeys);
            reset();
          }}
          resetKeys={[item]}
          fallbackRender={({ resetErrorBoundary, error }) => (
            <div
              className={itemContentClasses.editModeInertContent}
              data-board-grid-inert-content={isEditMode ? "true" : undefined}
              inert={isEditMode}
            >
              <WidgetError definition={definition} error={error} resetErrorBoundary={resetErrorBoundary} />
            </div>
          )}
        >
          <Throw
            error={new NoIntegrationSelectedError()}
            when={
              widgetSupportsIntegrations &&
              item.integrationIds.length === 0 &&
              (!("integrationsRequired" in definition) || definition.integrationsRequired !== false)
            }
          />
          <div
            className={itemContentClasses.editModeInertContent}
            data-board-grid-inert-content={isEditMode && !definition.supportsInlineEditing ? "true" : undefined}
            data-homarr-widget-ready={Component ? item.kind : undefined}
            inert={isEditMode && !definition.supportsInlineEditing}
          >
            <WidgetRuntime
              kind={item.kind}
              Component={Component}
              options={options as never}
              integrationIds={item.integrationIds}
              isEditMode={isEditMode}
              boardId={board.id}
              itemId={item.id}
              removeItem={() => removeItem({ itemId: item.id })}
              setOptions={(partialNewOptions) =>
                updateOptions({
                  newOptions: {
                    ...options,
                    ...partialNewOptions.newOptions,
                  },
                })
              }
              {...dimensions}
            />
          </div>
        </ErrorBoundary>
      )}
    </QueryErrorResetBoundary>
  );
});

type WidgetRuntimeProps = WidgetComponentProps<SectionItem["kind"]> & {
  kind: SectionItem["kind"];
};

const WidgetRuntime = ({ Component, ...props }: WidgetRuntimeProps & { Component: InnerContentProps["Component"] }) => {
  if (Component) return <Component {...props} />;
  return <VisibleWidgetRuntime {...props} />;
};

const VisibleWidgetRuntime = (props: WidgetRuntimeProps) => {
  const { ref, inViewport } = useInViewport<HTMLDivElement>();
  const [activated, setActivated] = useState(false);
  useEffect(() => {
    if (inViewport || props.displayMode === "advanced" || typeof IntersectionObserver === "undefined")
      setActivated(true);
  }, [inViewport, props.displayMode]);

  return (
    <div ref={ref} style={{ height: "100%", width: "100%" }}>
      {activated && (
        <Suspense fallback={null}>
          <LoadedWidgetRuntime {...props} />
        </Suspense>
      )}
    </div>
  );
};

const LoadedWidgetRuntime = ({ kind, ...props }: WidgetRuntimeProps) => {
  const { Component } = use(loadWidgetResources(kind));
  return (
    <div data-homarr-widget-ready={kind} style={{ height: "100%", width: "100%" }}>
      <Component {...props} />
    </div>
  );
};

const Throw = ({ when, error }: { when: boolean; error: Error }) => {
  if (when) throw error;
  return null;
};
