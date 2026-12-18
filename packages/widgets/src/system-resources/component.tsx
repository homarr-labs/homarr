"use client";

import { useState } from "react";
import { Box, Center, Group, ScrollArea, SimpleGrid, Stack, Text } from "@mantine/core";

import { clientApi } from "@homarr/api/client";
import { invariantTechnicalLabels } from "@homarr/definitions";

import { WidgetEmptyState } from "../common/empty-state";
import { IntegrationErrorIndicator } from "../common/integration-error-indicator";
import { WidgetQueryLoadingState } from "../common/query-state-indicator";
import type { WidgetComponentProps } from "../definition";
import { getUsableWidgetQueryData } from "../common/query-state";
import { shareSystemResults } from "../common/system-observations";
import { useDemoReadOnly } from "../demo-read-only";
import { getWidgetRefreshInterval } from "../refresh-interval";
import { getNetworkHistory, toChartItem, updateResourceHistories } from "./history";
import type { ChartItem, ResourceHistories } from "./history";
import { ChartLayout } from "./chart-layout";
import { SystemResourceCPUChart } from "./chart/cpu-chart";
import { SystemResourceDiskChart } from "./chart/disk-chart";
import { SystemResourceGPUChart } from "./chart/gpu-chart";
import { SystemResourceMemoryChart } from "./chart/memory-chart";
import { NetworkTrafficChart } from "./chart/network-traffic";

const COMPACT_HISTORY_SIZE = 15;
const ADVANCED_HISTORY_SIZE = 60;
const ALL_SYSTEM_CHARTS = ["cpu", "cpuCores", "memory", "gpu", "network", "disk"] as const;

const ADVANCED_CHART_COLUMN_BREAKPOINTS = [
  { minWidth: 1100, columns: 4 },
  { minWidth: 560, columns: 2 },
  { minWidth: 0, columns: 1 },
] as const;

const getAdvancedChartColumns = (width: number): number =>
  ADVANCED_CHART_COLUMN_BREAKPOINTS.find(({ minWidth }) => width >= minWidth)?.columns ?? 1;

type SystemChart = WidgetComponentProps<"systemResources">["options"]["visibleCharts"][number];

export const getCompactChartBudget = (height: number): number => {
  if (height < 140) return 1;
  if (height < 260) return 2;
  return 4;
};

export const getVisibleSystemCharts = ({
  configuredCharts,
  hasGpu,
  hasNetwork,
  hasDisks = false,
  hasCpuCores = false,
  height: _height,
  isAdvanced,
}: {
  configuredCharts: readonly SystemChart[];
  hasGpu: boolean;
  hasNetwork: boolean;
  hasDisks?: boolean;
  hasCpuCores?: boolean;
  height: number;
  isAdvanced: boolean;
}): SystemChart[] => {
  const selectedCharts = isAdvanced ? ALL_SYSTEM_CHARTS : configuredCharts;
  const availableCharts = selectedCharts.filter(
    (chart) =>
      (chart !== "gpu" || !isAdvanced || hasGpu) &&
      (chart !== "network" || hasNetwork) &&
      (chart !== "disk" || hasDisks) &&
      (chart !== "cpuCores" || hasCpuCores),
  );
  if (selectedCharts.includes("cpuCores") && !hasCpuCores && !availableCharts.includes("cpu")) {
    return ["cpu", ...availableCharts];
  }
  return [...availableCharts];
};

export default function SystemResources({
  integrationIds,
  options,
  width,
  height,
  displayMode,
}: WidgetComponentProps<"systemResources">) {
  const demoReadOnly = useDemoReadOnly();
  const refreshInterval = getWidgetRefreshInterval(options, 10);
  const healthQuery = clientApi.widget.healthMonitoring.getSystemHealthStatus.useQuery(
    { integrationIds, refreshInterval, supportsNullableMetrics: true },
    { refetchInterval: demoReadOnly ? false : refreshInterval * 1000, structuralSharing: shareSystemResults },
  );
  const observations = getUsableWidgetQueryData(healthQuery);
  const selectionKey = integrationIds.join("\u0000");
  const [previous, setHistories] = useState<ResourceHistories>({ selectionKey, sources: {} });
  const histories = updateResourceHistories(
    previous,
    selectionKey,
    observations,
    healthQuery.dataUpdatedAt,
    ADVANCED_HISTORY_SIZE,
  );
  if (histories !== previous) setHistories(histories);

  const results =
    observations?.map((result) => {
      const current = histories.sources[result.integrationId]?.current ?? result;
      if (result.deferred) return { ...current, error: result.error };
      return current;
    }) ?? [];
  const data = results.filter(
    (entry): entry is typeof entry & { healthInfo: NonNullable<typeof entry.healthInfo> } => entry.healthInfo !== null,
  );
  const isAdvanced = displayMode === "advanced";
  const queryIndicators = (
    <Group gap={0}>
      <IntegrationErrorIndicator results={results} />
    </Group>
  );

  const panelColumns = isAdvanced && width >= 960 && data.length > 1 ? 2 : 1;
  const panelWidth = width / panelColumns;
  const renderCharts = (entry: (typeof data)[number], availableWidth: number, availableHeight: number) => {
    const fullHistory = histories.sources[entry.integrationId]?.items ?? [toChartItem(entry.healthInfo)];
    const history = isAdvanced ? fullHistory : fullHistory.slice(-COMPACT_HISTORY_SIZE);

    const { memAvailableInBytes, memUsedInBytes } = entry.healthInfo;
    let capacity = null;
    if (memAvailableInBytes !== null && memUsedInBytes !== null) capacity = memAvailableInBytes + memUsedInBytes;

    return (
      <SystemCharts
        key={entry.integrationId}
        integrationName={entry.integrationName}
        items={history}
        hasGpu={entry.healthInfo.gpu.length > 0}
        memoryCapacityInBytes={capacity}
        options={options}
        width={availableWidth}
        height={availableHeight}
        isAdvanced={isAdvanced}
        showTitle={isAdvanced || data.length > 1}
      />
    );
  };

  if (healthQuery.isPending) {
    return <WidgetQueryLoadingState />;
  }

  if (data.length === 0) {
    return (
      <Box h="100%" pos="relative">
        <Box pos="absolute" top={4} right={8} style={{ zIndex: 2 }}>
          {queryIndicators}
        </Box>
        <WidgetEmptyState />
      </Box>
    );
  }

  if (!isAdvanced && data.length === 1 && data[0]) {
    return (
      <Box h="100%" p="xs" pos="relative">
        <Box pos="absolute" top={4} right={8} style={{ zIndex: 2 }}>
          {queryIndicators}
        </Box>
        {renderCharts(data[0], width, Math.max(0, height - 20))}
      </Box>
    );
  }

  const compactPanelHeight = Math.max(160, Math.floor(height / Math.min(data.length, 2)));

  return (
    <Box h="100%" pos="relative">
      <Box pos="absolute" top={4} right={8} style={{ zIndex: 2 }}>
        {queryIndicators}
      </Box>
      <ScrollArea h="100%">
        <SimpleGrid cols={panelColumns} spacing="xs" p="xs">
          {data.map((entry) => renderCharts(entry, panelWidth, isAdvanced ? height : compactPanelHeight))}
        </SimpleGrid>
      </ScrollArea>
    </Box>
  );
}

interface SystemChartsProps {
  integrationName: string;
  items: ChartItem[];
  hasGpu: boolean;
  memoryCapacityInBytes: number | null;
  options: WidgetComponentProps<"systemResources">["options"];
  width: number;
  height: number;
  isAdvanced: boolean;
  showTitle: boolean;
}

const SystemCharts = ({
  integrationName,
  items,
  hasGpu,
  memoryCapacityInBytes,
  options,
  width,
  height,
  isAdvanced,
  showTitle,
}: SystemChartsProps) => {
  const networkItems = getNetworkHistory(items);
  const disks = items.at(-1)?.disks ?? [];
  const cpuCores = items.at(-1)?.cpuCores ?? [];
  const visibleCharts = getVisibleSystemCharts({
    configuredCharts: options.visibleCharts,
    hasGpu,
    hasNetwork: networkItems.some((network) => network !== null),
    hasDisks: disks.length > 0,
    hasCpuCores: cpuCores.length > 0,
    height,
    isAdvanced,
  });
  const showNetwork = visibleCharts.includes("network");
  const labelDisplayMode = isAdvanced ? "textWithIcon" : options.labelDisplayMode;
  const chartCount = visibleCharts.length;
  const chartColumns = isAdvanced ? getAdvancedChartColumns(width) : undefined;
  const chartGap = isAdvanced ? "xs" : 8;

  return (
    // style={{height}}, not h={height} or h={`${height}px`} - Mantine's h prop runs numbers
    // (and even pixel *strings*, since its rem() converter strips a "px" suffix before checking
    // whether the remainder is a parseable number) through rem() * var(--mantine-scale), which
    // silently rescales the value again on top of the board's own zoom. Only calc()/percentage/
    // non-numeric strings skip that path (why h="100%" below is safe) - a literal style.height
    // is the only way to set an exact pixel value that isn't run through it.
    <Stack gap={chartGap} style={{ height: `${height}px` }} miw={0}>
      {showTitle && (
        <Text size="sm" fw={600} truncate="end">
          {integrationName}
        </Text>
      )}
      <Box style={{ flex: 1, minHeight: 0 }} miw={0}>
        <ChartLayout
          layout={isAdvanced ? "grid" : options.resourceLayout}
          columns={chartColumns}
          minimumColumnWidth={240}
          gap={chartGap}
        >
          {chartCount === 0 && (
            <Center h="100%">
              <Text size="sm" c="dimmed">
                —
              </Text>
            </Center>
          )}
          {visibleCharts.includes("cpu") && (
            <Box h="100%">
              <SystemResourceCPUChart
                cpuUsageOverTime={items.map((item) => item.cpu)}
                hasShadow={options.hasShadow}
                labelDisplayMode={labelDisplayMode}
                advanced={isAdvanced}
              />
            </Box>
          )}
          {visibleCharts.includes("cpuCores") && (
            <ChartLayout layout={options.subresourceLayout} minimumColumnWidth={150} gap={chartGap}>
              {cpuCores.map((core) => (
                <Box key={core.id} h="100%" miw={0}>
                  <SystemResourceCPUChart
                    title={`${invariantTechnicalLabels.cpu} ${core.id}`}
                    cpuUsageOverTime={items.map(
                      (item) => item.cpuCores.find((sample) => sample.id === core.id)?.utilization ?? null,
                    )}
                    hasShadow={options.hasShadow}
                    labelDisplayMode={labelDisplayMode}
                    advanced={isAdvanced}
                  />
                </Box>
              ))}
            </ChartLayout>
          )}
          {visibleCharts.includes("memory") && (
            <Box h="100%">
              <SystemResourceMemoryChart
                memoryUsageOverTime={items.map((item) => item.memory)}
                totalCapacityInBytes={memoryCapacityInBytes}
                hasShadow={options.hasShadow}
                labelDisplayMode={labelDisplayMode}
                advanced={isAdvanced}
              />
            </Box>
          )}
          {visibleCharts.includes("gpu") && (
            <Box h="100%">
              <SystemResourceGPUChart
                gpuUsageOverTime={items.map((item) => item.gpu)}
                hasShadow={options.hasShadow}
                labelDisplayMode={labelDisplayMode}
                advanced={isAdvanced}
              />
            </Box>
          )}
          {visibleCharts.includes("disk") && (
            <ChartLayout layout={options.subresourceLayout} minimumColumnWidth={150} gap={chartGap}>
              {disks.map((disk) => (
                <Box key={disk.deviceName} h="100%">
                  <SystemResourceDiskChart
                    deviceName={disk.deviceName}
                    displayMode={options.diskDisplayMode}
                    samples={items.map(
                      (item) => item.disks.find((sample) => sample.deviceName === disk.deviceName) ?? null,
                    )}
                    hasShadow={options.hasShadow}
                    labelDisplayMode={labelDisplayMode}
                    advanced={isAdvanced}
                  />
                </Box>
              ))}
            </ChartLayout>
          )}
          {showNetwork && (
            <ChartLayout layout={options.subresourceLayout} minimumColumnWidth={150} gap={chartGap}>
              <Box h="100%" miw={0}>
                <NetworkTrafficChart
                  usageOverTime={networkItems.map((network) => network?.down ?? null)}
                  isUp={false}
                  hasShadow={options.hasShadow}
                  labelDisplayMode={labelDisplayMode}
                  advanced={isAdvanced}
                />
              </Box>
              <Box h="100%" miw={0}>
                <NetworkTrafficChart
                  usageOverTime={networkItems.map((network) => network?.up ?? null)}
                  isUp
                  hasShadow={options.hasShadow}
                  labelDisplayMode={labelDisplayMode}
                  advanced={isAdvanced}
                />
              </Box>
            </ChartLayout>
          )}
        </ChartLayout>
      </Box>
    </Stack>
  );
};
