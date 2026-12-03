"use client";

// PROTOTYPE (throwaway): renders a real Homarr widget at an exact size, either reflowed or scaled to fit.
import { Suspense, use, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Box, Center, Loader } from "@mantine/core";
import { QueryErrorResetBoundary } from "@tanstack/react-query";
import { ErrorBoundary } from "react-error-boundary";

import type { WidgetKind } from "@homarr/definitions";
import { useSettings } from "@homarr/settings";
import { WidgetError } from "@homarr/widgets/errors";
import type { WidgetResources } from "@homarr/widgets/manifest";
import { loadWidgetResources, reduceWidgetOptionsWithDefinition } from "@homarr/widgets/manifest";

import { getCatalogEntry } from "./_stack-model";

const resourceCache = new Map<WidgetKind, Promise<WidgetResources>>();
const getResources = (kind: WidgetKind) => {
  const cached = resourceCache.get(kind);
  if (cached) return cached;
  const promise = loadWidgetResources(kind);
  resourceCache.set(kind, promise);
  return promise;
};

interface WidgetSlotProps {
  kind: WidgetKind;
  width: number;
  height: number;
  mockIntegrationId: string | null;
  displayMode?: "compact" | "advanced";
  scrollable?: boolean;
}

const noop = () => undefined;

const WidgetRenderer = ({ kind, width, height, mockIntegrationId, displayMode }: WidgetSlotProps) => {
  const settings = useSettings();
  const { definition, Component } = use(getResources(kind));
  const options = useMemo(() => reduceWidgetOptionsWithDefinition(definition, settings, {}), [definition, settings]);
  const integrationIds = getCatalogEntry(kind).usesMock && mockIntegrationId ? [mockIntegrationId] : [];

  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <ErrorBoundary
          onReset={reset}
          fallbackRender={({ resetErrorBoundary, error }) => (
            <WidgetError definition={definition} error={error} resetErrorBoundary={resetErrorBoundary} />
          )}
        >
          <Component
            options={options as never}
            integrationIds={integrationIds}
            width={width}
            height={height}
            isEditMode={false}
            boardId={undefined}
            itemId={undefined}
            displayMode={displayMode}
            setOptions={noop}
          />
        </ErrorBoundary>
      )}
    </QueryErrorResetBoundary>
  );
};

export const WidgetSlot = (props: WidgetSlotProps) => (
  <Box
    data-proto-widget={props.kind}
    w={props.width}
    h={props.height}
    pos="relative"
    style={
      {
        containerType: "size",
        overflowX: "hidden",
        overflowY: props.scrollable === false ? "hidden" : "auto",
      } as CSSProperties
    }
  >
    <Suspense
      fallback={
        <Center h="100%">
          <Loader size="sm" />
        </Center>
      }
    >
      <WidgetRenderer {...props} />
    </Suspense>
  </Box>
);

export const fitScale = (
  natural: { width: number; height: number },
  box: { width: number; height: number },
  maxScale: number,
) => Math.min(box.width / natural.width, box.height / natural.height, maxScale);

const measureExtra = (root: HTMLElement) => {
  let width = 0;
  let height = 0;
  for (const element of [root, ...root.querySelectorAll<HTMLElement>("*")]) {
    const style = getComputedStyle(element);
    if (/(auto|scroll)/.test(style.overflowY)) height = Math.max(height, element.scrollHeight - element.clientHeight);
    if (/(auto|scroll)/.test(style.overflowX)) width = Math.max(width, element.scrollWidth - element.clientWidth);
  }
  return { width, height };
};

export const ScaledWidget = ({
  kind,
  box,
  mockIntegrationId,
  maxScale = 1,
  onScale,
}: {
  kind: WidgetKind;
  box: { width: number; height: number };
  mockIntegrationId: string | null;
  maxScale?: number;
  onScale?: (scale: number) => void;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState(getCatalogEntry(kind).natural);
  useEffect(() => {
    const timer = setInterval(() => {
      const root = ref.current?.querySelector<HTMLElement>("[data-proto-widget]");
      if (!root) return;
      const extra = measureExtra(root);
      if (extra.width <= 2 && extra.height <= 2) return;
      setNatural((current) => ({
        width: current.width + (extra.width > 2 ? extra.width : 0),
        height: current.height + (extra.height > 2 ? extra.height : 0),
      }));
    }, 700);
    return () => clearInterval(timer);
  }, []);
  const scale = fitScale(natural, box, maxScale);
  useEffect(() => onScale?.(scale), [onScale, scale]);
  return (
    <Center ref={ref} w={box.width} h={box.height} data-proto-scale={scale.toFixed(2)}>
      <Box w={natural.width * scale} h={natural.height * scale} pos="relative">
        <Box
          pos="absolute"
          top={0}
          left={0}
          style={{
            transform: `scale(${scale})`,
            transformOrigin: "0 0",
            pointerEvents: scale < 0.6 ? "none" : undefined,
          }}
        >
          <WidgetSlot kind={kind} width={natural.width} height={natural.height} mockIntegrationId={mockIntegrationId} />
        </Box>
      </Box>
    </Center>
  );
};
