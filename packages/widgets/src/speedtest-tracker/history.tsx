"use client";

import { useMemo } from "react";
import { Box, Group, Stack, Text } from "@mantine/core";

import { formatBitRate } from "@homarr/common";
import type { ScopedTranslationFunction } from "@homarr/translation";

import { HistoryGraph } from "../common/history-graph";
import type { HistoryGraphLine } from "../common/history-graph";
import type { SpeedtestChartWindow } from "./helpers";
import { formatMilliseconds } from "./helpers";
import { SectionLabel } from "./section-label";

type Translate = ScopedTranslationFunction<"widget.speedtestTracker">;

// Speeds and ping start at zero so small changes are not drawn as large swings
const zeroBasedDomain = (values: readonly (number | null | undefined)[]): [number, number] => {
  const max = Math.max(0, ...values.filter((value): value is number => typeof value === "number"));
  return [0, max * 1.15 || 1];
};

export const getWindowLabel = (chartWindow: SpeedtestChartWindow, rangeHours: number, t: Translate) =>
  chartWindow.fallbackCount === null
    ? t("lastHours", { count: String(rangeHours) })
    : t("lastTests", { count: String(chartWindow.fallbackCount) });

interface HistoryProps {
  chartWindow: SpeedtestChartWindow;
  label: string | null;
  formatTime: (time: number) => string;
  t: Translate;
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <Group gap={4} wrap="nowrap" style={{ minWidth: 0 }}>
      <Box w={8} h={8} bg={color} style={{ borderRadius: "50%", flexShrink: 0 }} aria-hidden />
      <Text size="xs" c="dimmed" truncate>
        {label}
      </Text>
    </Group>
  );
}

export function SpeedHistory({ chartWindow, label, formatTime, t }: HistoryProps) {
  const lines = useMemo((): HistoryGraphLine[] => {
    const times = chartWindow.results.map((result) => result.created_at.getTime());
    const download = chartWindow.results.map((result) => result.download_bits ?? null);
    const upload = chartWindow.results.map((result) => result.upload_bits ?? null);
    const domain = zeroBasedDomain([...download, ...upload]);
    return [
      { id: "download", values: download, times, color: "blue.5", unit: "bps", domain },
      { id: "upload", values: upload, times, color: "teal.5", unit: "bps", domain },
    ];
  }, [chartWindow.results]);

  return (
    <Stack gap={4} h="100%" style={{ minHeight: 0 }}>
      {label !== null && (
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <SectionLabel>{label}</SectionLabel>
          <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
            <LegendDot color="var(--mantine-color-blue-5)" label={t("download")} />
            <LegendDot color="var(--mantine-color-teal-5)" label={t("upload")} />
          </Group>
        </Group>
      )}
      <Box style={{ flex: 1, minHeight: 0 }}>
        <HistoryGraph
          lines={lines}
          label={`${t("download")}, ${t("upload")}`}
          connectNulls
          formatValue={(line, value) =>
            `${line.id === "download" ? t("download") : t("upload")}: ${value === null ? "—" : formatBitRate(value)}`
          }
          formatTime={formatTime}
        />
      </Box>
    </Stack>
  );
}

export function PingHistory({ chartWindow, label, formatTime, t }: HistoryProps) {
  const lines = useMemo((): HistoryGraphLine[] => {
    const values = chartWindow.results.map((result) => result.ping);
    return [
      {
        id: "ping",
        values,
        times: chartWindow.results.map((result) => result.created_at.getTime()),
        color: "orange.5",
        unit: "ms",
        domain: zeroBasedDomain(values),
      },
    ];
  }, [chartWindow.results]);

  return (
    <Stack gap={4} h="100%" style={{ minHeight: 0 }}>
      {label !== null && <SectionLabel>{label}</SectionLabel>}
      <Box style={{ flex: 1, minHeight: 0 }}>
        <HistoryGraph
          lines={lines}
          label={t("ping")}
          connectNulls
          formatValue={(_line, value) => `${t("ping")}: ${formatMilliseconds(value)}`}
          formatTime={formatTime}
        />
      </Box>
    </Stack>
  );
}
