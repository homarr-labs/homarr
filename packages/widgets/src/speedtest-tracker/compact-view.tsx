"use client";

import type { ReactNode } from "react";
import { Badge, Box, Group, SimpleGrid, Stack, Text, Tooltip } from "@mantine/core";

import type { ScopedTranslationFunction } from "@homarr/translation";
import { useI18n } from "@homarr/translation/client";

import { AveragesSection } from "./averages";
import type { CombinedSpeedtestData, SpeedtestChartWindow, SpeedtestState } from "./helpers";
import { getWindowLabel, PingHistory, SpeedHistory } from "./history";
import type { SpeedtestLayout } from "./layout";
import { LAYOUT_GAP, LAYOUT_PADDING } from "./layout";
import { SectionLabel } from "./section-label";
import { SpeedStatCard } from "./speed-stat-card";
import type { SpeedtestValue } from "./values";
import {
  getAverageValues,
  getLatestValues,
  getStateValue,
  useSpeedtestTimeFormat,
  ValueCell,
  ValueList,
} from "./values";

type Translate = ScopedTranslationFunction<"widget.speedtestTracker">;

interface CompactViewProps {
  layout: SpeedtestLayout;
  data: CombinedSpeedtestData;
  state: SpeedtestState | null;
  chartWindow: SpeedtestChartWindow;
  showPingGraph: boolean;
  rangeHours: number;
  /** Width in board pixels, for the number of columns. */
  width: number;
  sourceNames: string | null;
  errorIndicator: ReactNode;
}

export function CompactView({
  layout,
  data,
  state,
  chartWindow,
  showPingGraph,
  rangeHours,
  width,
  sourceNames,
  errorIndicator,
}: CompactViewProps) {
  const t = useI18n("widget.speedtestTracker");
  const tCommon = useI18n("common");
  const formatTime = useSpeedtestTimeFormat();
  const statusLabel = tCommon("field.status");

  const abnormalState = state?.kind === "healthy" ? null : state;
  let values: SpeedtestValue[] = [];
  let header: ReactNode = null;
  if ((layout.values === "latest" || layout.values === "history") && data.latestResult) {
    values = getLatestValues(data.latestResult, state, t, statusLabel);
    const isHistory = layout.values === "history";
    if (isHistory && !showPingGraph) values = values.filter((value) => value.key !== "ping");
    header = (
      <ValuesHeader
        label={isHistory ? t("recentResults") : t("latestResult")}
        time={formatTime(data.latestResult.created_at)}
      />
    );
  } else {
    if (layout.values === "averages" && data.stats) {
      // Only the column and board layouts show the "Averages" heading above these values
      values = getAverageValues(data.stats, t, { belowHeading: layout.kind === "column" || layout.kind === "board" });
      header = <ValuesHeader label={getAveragesLabel(data.stats.total_results, t)} />;
    }
    // A running, failed or unhealthy test is still worth flagging beside the averages or alone; a healthy one is not
    if (abnormalState) values.push(getStateValue(abnormalState, t, statusLabel));
  }

  const historyProps = { chartWindow, formatTime, t };
  const windowLabel = getWindowLabel(chartWindow, rangeHours, t);

  // A healthy state is the normal case and not worth the room in a tile, a narrow strip or next to the chart of a strip
  const valuesWithoutHealthy = values.filter((value) => value.key !== "status" || state?.kind !== "healthy");

  if (layout.kind === "tile") {
    if (layout.showChart) {
      return (
        <Frame errorIndicator={errorIndicator} badge={abnormalState && <StateBadge state={abnormalState} t={t} />}>
          <SpeedHistory {...historyProps} label={null} />
        </Frame>
      );
    }
    return (
      <Stack h="100%" justify="center" gap={0} px={layout.dense ? 3 : "xs"}>
        <Group justify="flex-end" mah={24}>
          {errorIndicator}
        </Group>
        <ValueList values={valuesWithoutHealthy} showLabels={layout.showLabels} dense={layout.dense} />
      </Stack>
    );
  }

  if (layout.kind === "strip") {
    const stripValues = layout.showChart || layout.dense ? valuesWithoutHealthy : values;
    const dense = layout.dense || (layout.showChart && stripValues.length > 3);
    return (
      <Frame errorIndicator={errorIndicator}>
        <Group h="100%" p="xs" gap="sm" wrap="nowrap" align="stretch">
          {stripValues.length > 0 && (
            <SimpleGrid
              cols={stripValues.length}
              spacing={dense ? 4 : "xs"}
              // Leave room for all four metrics before growing the chart.
              style={{ flex: layout.showChart ? "0 1 auto" : 1, minWidth: 0, alignContent: "center" }}
            >
              {stripValues.map((value) => (
                <ValueCell key={value.key} value={value} showLabel={layout.showLabels} dense={dense} />
              ))}
            </SimpleGrid>
          )}
          {layout.showChart && (
            <Box style={{ flex: "1 0 25%", minWidth: 0 }}>
              <SpeedHistory {...historyProps} label={null} />
            </Box>
          )}
        </Group>
      </Frame>
    );
  }

  const isBoard = layout.kind === "board";
  const boardCardValues = values.filter((value) => value.key !== "status");
  const averages = layout.showAverages && data.stats && (
    <Box style={{ flex: isBoard ? "0 0 auto" : undefined }}>
      {isBoard ? (
        <AveragesSection stats={data.stats} width={width} compactSurface />
      ) : (
        <Stack gap={4}>
          <SectionLabel uppercase>{getAveragesLabel(data.stats.total_results, t)}</SectionLabel>
          <ValueList
            values={getAverageValues(data.stats, t, { belowHeading: true })}
            showLabels={layout.showLabels}
            columns={layout.valueColumns}
          />
        </Stack>
      )}
    </Box>
  );

  return (
    <Stack h="100%" gap="xs" p="xs" style={{ overflow: "hidden" }}>
      {sourceNames !== null && (
        <Text size="xs" c="dimmed" truncate>
          {sourceNames}
        </Text>
      )}
      {values.length > 0 && (
        <Stack gap={6} style={{ flex: layout.showChart ? "0 0 auto" : 1, minHeight: 0 }}>
          <Group justify="space-between" gap="xs" wrap="nowrap">
            {header}
            <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
              {isBoard && state && <StateBadge state={state} t={t} />}
              {errorIndicator}
            </Group>
          </Group>
          {isBoard ? (
            boardCardValues.length > 0 && <ValueCards values={boardCardValues} width={width} />
          ) : (
            <ValueList values={values} showLabels={layout.showLabels} columns={layout.valueColumns} />
          )}
        </Stack>
      )}
      {values.length === 0 && <Group justify="flex-end">{errorIndicator}</Group>}
      {layout.showChart && (
        <Box style={{ flex: 2, minHeight: 0 }}>
          <SpeedHistory {...historyProps} label={isBoard ? windowLabel : null} />
        </Box>
      )}
      {averages}
      {layout.showPingChart && (
        <Box style={{ flex: 1, minHeight: 0 }}>
          <PingHistory {...historyProps} label={t("ping")} />
        </Box>
      )}
    </Stack>
  );
}

const getAveragesLabel = (count: number, t: Translate) =>
  `${t("averages")} · ${t("tests", { count: count.toString() })}`;

interface FrameProps {
  children: ReactNode;
  errorIndicator: ReactNode;
  badge?: ReactNode;
}

export function Frame({ children, errorIndicator, badge }: FrameProps) {
  return (
    <Box h="100%" pos="relative" style={{ overflow: "hidden" }}>
      <Group pos="absolute" top={4} right={8} gap={4} justify="flex-end" style={{ zIndex: 2 }}>
        {badge}
        {errorIndicator}
      </Group>
      {children}
    </Box>
  );
}

function ValuesHeader({ label, time }: { label: string; time?: string }) {
  // The time moves below the label when both do not fit on one line
  return (
    <Group gap={6} style={{ minWidth: 0, rowGap: 0 }}>
      <SectionLabel uppercase noWrap>
        {label}
      </SectionLabel>
      {time !== undefined && (
        <Text size="xs" c="dimmed" truncate title={time} style={{ minWidth: 0 }}>
          {time}
        </Text>
      )}
    </Group>
  );
}

// Narrower cards switch to the smaller card style, which moves the icon beside the label so the value gets the full width
const FULL_CARD_WIDTH = 150;

function ValueCards({ values, width }: { values: SpeedtestValue[]; width: number }) {
  const cardWidth = (width - LAYOUT_PADDING - (values.length - 1) * LAYOUT_GAP) / values.length;
  return (
    <SimpleGrid cols={values.length} spacing="xs" style={{ flex: 1, minHeight: 0, gridTemplateRows: "1fr" }}>
      {values.map((value) => (
        <SpeedStatCard
          key={value.key}
          icon={value.icon}
          color={value.color}
          value={value.value}
          label={value.label}
          compact={cardWidth < FULL_CARD_WIDTH}
          legacySurface
        />
      ))}
    </SimpleGrid>
  );
}

export function StateBadge({ state, t, size = "xs" }: { state: SpeedtestState; t: Translate; size?: "xs" | "sm" }) {
  const value = getStateValue(state, t, "");
  const Icon = value.icon;
  const badge = (
    <Badge
      size={size}
      variant="light"
      color={value.color}
      leftSection={<Icon size={size === "xs" ? 10 : 12} aria-hidden />}
      style={{ flexShrink: 0 }}
    >
      {value.value}
    </Badge>
  );
  return value.description ? (
    <Tooltip label={value.description} withArrow multiline maw={280}>
      {badge}
    </Tooltip>
  ) : (
    badge
  );
}
