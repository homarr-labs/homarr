"use client";

import { useMemo } from "react";
import { Center, Text } from "@mantine/core";
import dynamic from "next/dynamic";

import { clientApi } from "@homarr/api/client";
import { calculateBoardUiScale } from "@homarr/boards/scale";
import { useI18n } from "@homarr/translation/client";

import { WidgetEmptyState } from "../common/empty-state";
import { IntegrationErrorIndicator } from "../common/integration-error-indicator";
import { getUsableWidgetQueryData } from "../common/query-state";
import { WidgetQueryLoadingState } from "../common/query-state-indicator";
import { useWidgetNow } from "../common/use-widget-now";
import type { WidgetComponentProps } from "../definition";
import { CompactView, Frame } from "./compact-view";
import {
  combineSpeedtestDashboards,
  getAvailableSpeedtestDashboards,
  getSpeedtestState,
  getSpeedtestWindow,
  speedtestRangeHours,
} from "./helpers";
import { getSpeedtestLayout } from "./layout";

// The advanced view brings the full charts, so it only loads when the widget is opened
const AdvancedView = dynamic(() => import("./advanced-view").then((module) => module.AdvancedView), {
  ssr: false,
  loading: () => <WidgetQueryLoadingState />,
});

export default function SpeedtestTrackerWidget({
  options,
  integrationIds,
  width,
  height,
  boardId,
  itemId,
  displayMode = "compact",
  displayScale = 1,
}: WidgetComponentProps<"speedtestTracker">) {
  const t = useI18n("widget.speedtestTracker");
  const nowDate = useWidgetNow("minute");
  const dashboardQuery = clientApi.widget.speedtestTracker.getDashboard.useQuery({ integrationIds });
  const dashboardData = getUsableWidgetQueryData(dashboardQuery);

  const sources = useMemo(() => getAvailableSpeedtestDashboards(dashboardData ?? []), [dashboardData]);
  const combined = useMemo(() => combineSpeedtestDashboards(sources), [sources]);

  if (!dashboardData || nowDate === null) return <WidgetQueryLoadingState />;

  const now = nowDate.getTime();
  const state = getSpeedtestState(combined.results, now);
  // A failed refresh keeps the last values on screen, either here or as the server's stale fallback
  const indicatorResults = dashboardData.map((result) => {
    let error = result.error;
    if (result.isStale) error ??= "stale";
    if (dashboardQuery.error) error ??= "query";
    return { integrationId: result.integrationId, integrationName: result.integrationName, error };
  });
  const errorIndicator = <IntegrationErrorIndicator results={indicatorResults} />;
  const sourceNames =
    dashboardData.length > 1 ? sources.map(({ integrationName }) => integrationName).join(" · ") : null;

  if (displayMode === "advanced") {
    return (
      <AdvancedView
        data={combined}
        state={state}
        now={now}
        storageKey={boardId && itemId ? `homarr:speedtest-tracker:${boardId}:${itemId}:range` : undefined}
        showSources={sources.length > 1}
        sourceNames={sourceNames}
        errorIndicator={errorIndicator}
      />
    );
  }

  if (!options.showLatestResult && !options.showStats && !options.showRecentResults) {
    return (
      <Center h="100%" p="xs">
        <Text c="dimmed" ta="center" size="sm">
          {t("noSectionsEnabled")}
        </Text>
      </Center>
    );
  }

  if (combined.results.length === 0 && combined.stats === null) {
    return (
      <Frame errorIndicator={errorIndicator}>
        <WidgetEmptyState />
      </Frame>
    );
  }

  const uiScale = calculateBoardUiScale(displayScale);
  const rangeHours = speedtestRangeHours.day;
  const chartWindow = getSpeedtestWindow(combined.results, now, rangeHours, true);
  const layout = getSpeedtestLayout({
    width: width / uiScale,
    height: height / uiScale,
    showLatestResult: options.showLatestResult,
    showStats: options.showStats,
    showRecentResults: options.showRecentResults,
    showPingGraph: options.showPingGraph,
    hasLatestResult: combined.latestResult !== null,
    hasStats: combined.stats !== null,
    hasHistory: chartWindow.results.length >= 2,
    hasSourceLine: sourceNames !== null,
  });

  // For example only the history is turned on and no test has completed yet
  if (layout.values === null && !layout.showChart && (state === null || state.kind === "healthy")) {
    return (
      <Frame errorIndicator={errorIndicator}>
        <WidgetEmptyState />
      </Frame>
    );
  }

  return (
    <CompactView
      layout={layout}
      data={combined}
      state={state}
      chartWindow={chartWindow}
      showPingGraph={options.showPingGraph}
      rangeHours={rangeHours}
      width={width / uiScale}
      sourceNames={sourceNames}
      errorIndicator={errorIndicator}
    />
  );
}
