"use client";

import type { ReactNode } from "react";
import { Anchor, Badge, Group, ScrollArea, SegmentedControl, SimpleGrid, Stack, Table, Text } from "@mantine/core";
import {
  IconActivity,
  IconArrowDown,
  IconArrowUp,
  IconExternalLink,
  IconPackageOff,
  IconWaveSine,
} from "@tabler/icons-react";

import { getSafeApplicationUrl, SAFE_NEW_TAB_REL } from "@homarr/common";
import { isCompletedSpeedtestResult } from "@homarr/integrations/types";
import type { ScopedTranslationFunction } from "@homarr/translation";
import { useI18n } from "@homarr/translation/client";

import { WidgetEmptyState } from "../common/empty-state";
import { useLocalWidgetState } from "../common/use-local-widget-state";
import { PingHistoryChart, SpeedHistoryChart } from "./advanced-charts";
import { AveragesSection } from "./averages";
import { StateBadge } from "./compact-view";
import type {
  CombinedSpeedtestData,
  SpeedtestMetricSummary,
  SpeedtestRange,
  SpeedtestSourceResult,
  SpeedtestState,
} from "./helpers";
import {
  formatMilliseconds,
  formatPercent,
  formatSpeed,
  getSpeedtestWindow,
  isSpeedtestInProgress,
  speedtestRangeHours,
  speedtestRanges,
  summarizeSpeedtestWindow,
} from "./helpers";
import { SectionLabel } from "./section-label";
import { SpeedStatCard } from "./speed-stat-card";
import type { SpeedStatCardProps } from "./speed-stat-card";
import { useSpeedtestTimeFormat } from "./values";

type Translate = ScopedTranslationFunction<"widget.speedtestTracker">;

interface AdvancedViewProps {
  data: CombinedSpeedtestData;
  state: SpeedtestState | null;
  now: number;
  /** Where the chosen range is remembered; undefined in the preview. */
  storageKey: string | undefined;
  showSources: boolean;
  sourceNames: string | null;
  errorIndicator: ReactNode;
}

const isSpeedtestRange = (value: unknown): value is SpeedtestRange => speedtestRanges.some((range) => range === value);

export function AdvancedView({
  data,
  state,
  now,
  storageKey,
  showSources,
  sourceNames,
  errorIndicator,
}: AdvancedViewProps) {
  const t = useI18n("widget.speedtestTracker");
  const formatTime = useSpeedtestTimeFormat();
  const [range, setRange] = useLocalWidgetState<SpeedtestRange>({
    key: storageKey,
    version: 1,
    defaultValue: "day",
    validate: isSpeedtestRange,
  });

  if (data.results.length === 0 && data.stats === null) {
    return <WidgetEmptyState />;
  }

  const rangeHours = speedtestRangeHours[range];
  const chartWindow = getSpeedtestWindow(data.results, now, rangeHours, false);
  const summary = summarizeSpeedtestWindow(chartWindow);
  const domain: [number, number] = [now - rangeHours * 60 * 60 * 1000, now];
  const latest = data.latestResult;

  return (
    <ScrollArea h="100%" type="auto" offsetScrollbars>
      <Stack gap="lg" p="md">
        <Group justify="space-between" align="flex-start" gap="sm">
          <Stack gap={4} style={{ minWidth: 0 }}>
            <Group gap="xs">
              {state && <StateBadge state={state} t={t} size="sm" />}
              {latest && (
                <Text size="sm" c="dimmed">
                  {t("lastTest", { time: formatTime(latest.created_at) })}
                </Text>
              )}
            </Group>
            {latest && <TestDetails result={latest} showSource={showSources} t={t} />}
            {sourceNames !== null && (
              <Text size="xs" c="dimmed">
                {sourceNames}
              </Text>
            )}
          </Stack>
          <Group gap="xs">
            {latest && <ResultLink url={latest.details.resultUrl} t={t} />}
            {errorIndicator}
          </Group>
        </Group>

        {latest && <LatestCards result={latest} t={t} />}

        <Stack gap="sm">
          <Group justify="space-between" gap="sm">
            <SectionLabel uppercase>{t("history")}</SectionLabel>
            <SegmentedControl
              size="xs"
              value={range}
              onChange={(value) => {
                if (isSpeedtestRange(value)) setRange(value);
              }}
              data={speedtestRanges.map((value) => ({ value, label: t(`range.${value}`) }))}
            />
          </Group>
          {chartWindow.results.length === 0 ? (
            <Text size="sm" c="dimmed" ta="center" py="xl">
              {t("noTestsInRange")}
            </Text>
          ) : (
            <>
              <WindowSummary summary={summary} t={t} />
              <SpeedHistoryChart chartWindow={chartWindow} domain={domain} t={t} />
              <PingHistoryChart chartWindow={chartWindow} domain={domain} t={t} />
            </>
          )}
        </Stack>

        {data.stats && <AveragesSection stats={data.stats} compactSurface />}

        {chartWindow.allResults.length > 0 && (
          <Stack gap="xs">
            <SectionLabel uppercase>{t("tests", { count: chartWindow.allResults.length.toString() })}</SectionLabel>
            <ResultsTable results={chartWindow.allResults} showSource={showSources} formatTime={formatTime} t={t} />
          </Stack>
        )}
      </Stack>
    </ScrollArea>
  );
}

function TestDetails({ result, showSource, t }: { result: SpeedtestSourceResult; showSource: boolean; t: Translate }) {
  const { serverName, serverLocation, isp } = result.details;
  const server = [serverName, serverLocation].filter(Boolean).join(" · ");
  const parts = [
    server && `${t("server")}: ${server}`,
    isp && `${t("isp")}: ${isp}`,
    showSource && result.integrationName,
  ].filter(Boolean);
  if (parts.length === 0) return null;

  return (
    <Text size="xs" c="dimmed">
      {parts.join(" · ")}
    </Text>
  );
}

function ResultLink({ url, t }: { url: string | undefined; t: Translate }) {
  const safeUrl = getSafeApplicationUrl(url);
  if (!safeUrl) return null;

  return (
    <Anchor href={safeUrl} target="_blank" rel={SAFE_NEW_TAB_REL} size="sm">
      <Group gap={4} wrap="nowrap">
        {t("viewResult")}
        <IconExternalLink size={14} aria-hidden />
      </Group>
    </Anchor>
  );
}

function LatestCards({ result, t }: { result: SpeedtestSourceResult; t: Translate }) {
  const { jitter, packetLoss } = result.details;
  const cards: (SpeedStatCardProps & { key: string })[] = [
    {
      key: "download",
      icon: IconArrowDown,
      color: "blue",
      label: t("download"),
      value: formatSpeed(result.download_bits),
    },
    { key: "upload", icon: IconArrowUp, color: "teal", label: t("upload"), value: formatSpeed(result.upload_bits) },
    { key: "ping", icon: IconWaveSine, color: "orange", label: t("ping"), value: formatMilliseconds(result.ping) },
  ];
  if (jitter !== undefined) {
    cards.push({
      key: "jitter",
      icon: IconActivity,
      color: "grape",
      label: t("jitter"),
      value: formatMilliseconds(jitter),
    });
  }
  if (packetLoss !== undefined) {
    cards.push({
      key: "packetLoss",
      icon: IconPackageOff,
      color: packetLoss > 0 ? "yellow" : "gray",
      label: t("packetLoss"),
      value: formatPercent(packetLoss),
    });
  }

  return (
    <SimpleGrid type="container" cols={{ base: 2, "420px": 3, "640px": cards.length }} spacing="xs">
      {cards.map(({ key, ...card }) => (
        <SpeedStatCard key={key} {...card} legacySurface />
      ))}
    </SimpleGrid>
  );
}

function WindowSummary({ summary, t }: { summary: ReturnType<typeof summarizeSpeedtestWindow>; t: Translate }) {
  const rows: {
    key: string;
    label: string;
    metric: SpeedtestMetricSummary | null;
    format: (value: number) => string;
  }[] = [
    { key: "download", label: t("download"), metric: summary.download, format: formatSpeed },
    { key: "upload", label: t("upload"), metric: summary.upload, format: formatSpeed },
    { key: "ping", label: t("ping"), metric: summary.ping, format: formatMilliseconds },
    { key: "jitter", label: t("jitter"), metric: summary.jitter, format: formatMilliseconds },
  ];

  return (
    <Stack gap={4}>
      <Table.ScrollContainer minWidth={320}>
        <Table verticalSpacing={4} fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th />
              <Table.Th ta="right">{t("summary.min")}</Table.Th>
              <Table.Th ta="right">{t("summary.average")}</Table.Th>
              <Table.Th ta="right">{t("summary.max")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows
              .filter((row) => row.metric !== null)
              .map(({ key, label, metric, format }) => (
                <Table.Tr key={key}>
                  <Table.Td c="dimmed">{label}</Table.Td>
                  <Table.Td ta="right">{metric ? format(metric.min) : "—"}</Table.Td>
                  <Table.Td ta="right" fw={600}>
                    {metric ? format(metric.average) : "—"}
                  </Table.Td>
                  <Table.Td ta="right">{metric ? format(metric.max) : "—"}</Table.Td>
                </Table.Tr>
              ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      <Text size="xs" c="dimmed">
        {t("testsInRange", { count: summary.testCount.toString(), failed: summary.failedCount.toString() })}
      </Text>
    </Stack>
  );
}

function ResultStatus({ result, t }: { result: SpeedtestSourceResult; t: Translate }) {
  if (isCompletedSpeedtestResult(result)) {
    return result.healthy === false ? (
      <Badge size="xs" variant="light" color="yellow">
        {t("state.unhealthy")}
      </Badge>
    ) : (
      <Badge size="xs" variant="light" color="green">
        {t("status.completed")}
      </Badge>
    );
  }
  if (result.status === "skipped") {
    return (
      <Badge size="xs" variant="light" color="gray">
        {t("status.skipped")}
      </Badge>
    );
  }
  if (isSpeedtestInProgress(result)) {
    return (
      <Badge size="xs" variant="light" color="blue">
        {t("status.running")}
      </Badge>
    );
  }

  const badge = (
    <Badge size="xs" variant="light" color="red">
      {t("status.failed")}
    </Badge>
  );
  return result.details.message ? (
    <Text component="span" title={result.details.message}>
      {badge}
    </Text>
  ) : (
    badge
  );
}

function ResultsTable({
  results,
  showSource,
  formatTime,
  t,
}: {
  results: SpeedtestSourceResult[];
  showSource: boolean;
  formatTime: (value: Date | number) => string;
  t: Translate;
}) {
  const tCommon = useI18n("common");

  return (
    <Table.ScrollContainer minWidth={showSource ? 620 : 520}>
      <Table striped highlightOnHover verticalSpacing={4} fz="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t("time")}</Table.Th>
            <Table.Th>{tCommon("field.status")}</Table.Th>
            <Table.Th ta="right">{t("download")}</Table.Th>
            <Table.Th ta="right">{t("upload")}</Table.Th>
            <Table.Th ta="right">{t("ping")}</Table.Th>
            {showSource && <Table.Th>{tCommon("field.source")}</Table.Th>}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {results.map((result) => (
            <Table.Tr key={result.key}>
              <Table.Td style={{ whiteSpace: "nowrap" }}>{formatTime(result.created_at)}</Table.Td>
              <Table.Td>
                <ResultStatus result={result} t={t} />
              </Table.Td>
              <Table.Td ta="right">{formatSpeed(result.download_bits)}</Table.Td>
              <Table.Td ta="right">{formatSpeed(result.upload_bits)}</Table.Td>
              <Table.Td ta="right">{formatMilliseconds(result.ping)}</Table.Td>
              {showSource && <Table.Td>{result.integrationName}</Table.Td>}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}
