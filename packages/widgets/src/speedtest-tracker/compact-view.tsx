"use client";

import type { ReactNode } from "react";
import { Badge, Box, Group, SimpleGrid, Stack, Text, Tooltip } from "@mantine/core";

import type { ScopedTranslationFunction } from "@homarr/translation";
import { useI18n } from "@homarr/translation/client";

import { AveragesSection } from "./averages";
import type { CombinedSpeedtestData, SpeedtestChartWindow, SpeedtestState } from "./helpers";
import { getWindowLabel, PingHistory, SpeedHistory } from "./history";
import type { SpeedtestLayout } from "./layout";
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
  rangeHours,
  width,
  sourceNames,
  errorIndicator,
}: CompactViewProps) {
  const t = useI18n("widget.speedtestTracker");
  const tCommon = useI18n("common");
  const formatTime = useSpeedtestTimeFormat();
  const statusLabel = tCommon("field.status");

  let values: SpeedtestValue[] = [];
  if (layout.values === "latest" && data.latestResult) {
    values = getLatestValues(data.latestResult, state, t, statusLabel);
  } else if (layout.values === "averages" && data.stats) {
    // Only the column and board layouts show the "Averages" heading above these values
    values = getAverageValues(data.stats, t, { belowHeading: layout.kind === "column" || layout.kind === "board" });
  } else if (state && state.kind !== "healthy") {
    // Without values a running, failed or unhealthy test is still worth flagging; a healthy one is not
    values = [getStateValue(state, t, statusLabel)];
  }

  const historyProps = { chartWindow, formatTime, t };
  const windowLabel = getWindowLabel(chartWindow, rangeHours, t);
  const header =
    layout.values === "latest" && data.latestResult ? (
      <ValuesHeader label={t("latestResult")} time={formatTime(data.latestResult.created_at)} />
    ) : layout.values === "averages" && data.stats ? (
      <ValuesHeader label={getAveragesLabel(data.stats.total_results, t)} />
    ) : null;

  // A healthy state is the normal case and not worth the room in a tile, a narrow strip or next to the chart of a strip
  const valuesWithoutHealthy = values.filter((value) => value.key !== "status" || state?.kind !== "healthy");

  if (layout.kind === "tile") {
    return (
      <Frame errorIndicator={errorIndicator}>
        {layout.showChart ? (
          <SpeedHistory {...historyProps} label={null} />
        ) : (
          <Stack h="100%" justify="center" p="xs">
            <ValueList values={valuesWithoutHealthy} showLabels={layout.showLabels} dense={layout.dense} />
          </Stack>
        )}
      </Frame>
    );
  }

  if (layout.kind === "strip") {
    const stripValues = layout.showChart || layout.dense ? valuesWithoutHealthy : values;
    return (
      <Frame errorIndicator={errorIndicator}>
        <Group h="100%" p="xs" gap="sm" wrap="nowrap" align="stretch">
          {stripValues.length > 0 && (
            <SimpleGrid
              cols={stripValues.length}
              spacing="xs"
              // Next to the chart the values keep their natural width, up to 60 % of the strip
              style={{ flex: layout.showChart ? "0 1 auto" : 1, minWidth: 0, alignContent: "center" }}
            >
              {stripValues.map((value) => (
                <ValueCell key={value.key} value={value} showLabel={layout.showLabels} iconBesideLabel={layout.dense} />
              ))}
            </SimpleGrid>
          )}
          {layout.showChart && (
            <Box style={{ flex: "1 0 40%", minWidth: 0 }}>
              <SpeedHistory {...historyProps} label={null} />
            </Box>
          )}
        </Group>
      </Frame>
    );
  }

  const isBoard = layout.kind === "board";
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
            <ValueCards values={values.filter((value) => value.key !== "status")} width={width} />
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

function Frame({ children, errorIndicator }: { children: ReactNode; errorIndicator: ReactNode }) {
  return (
    <Box h="100%" pos="relative" style={{ overflow: "hidden" }}>
      <Group pos="absolute" top={4} right={8} gap={0} style={{ zIndex: 2 }}>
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
  const cardWidth = (width - 20 - (values.length - 1) * 10) / values.length;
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

const stateBadgeColors = {
  running: "blue",
  failed: "red",
  healthy: "green",
  unhealthy: "yellow",
} satisfies Record<SpeedtestState["kind"], string>;

export function StateBadge({ state, t, size = "xs" }: { state: SpeedtestState; t: Translate; size?: "xs" | "sm" }) {
  const value = getStateValue(state, t, "");
  const Icon = value.icon;
  const badge = (
    <Badge
      size={size}
      variant="light"
      color={stateBadgeColors[state.kind]}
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
