"use client";

import { useMemo } from "react";
import { AreaChart, ChartTooltip } from "@mantine/charts";
import type { AreaChartSeries } from "@mantine/charts";
import { useElementSize } from "@mantine/hooks";

import { formatBitRate } from "@homarr/common";
import { useCurrentIntlLocale } from "@homarr/translation/client";
import type { ScopedTranslationFunction } from "@homarr/translation";

import { formatLocalizedDate } from "../common/locale";
import type { SpeedtestChartWindow } from "./helpers";
import { formatMilliseconds } from "./helpers";

type Translate = ScopedTranslationFunction<"widget.speedtestTracker">;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const tickSteps = [HOUR_MS, 2 * HOUR_MS, 3 * HOUR_MS, 4 * HOUR_MS, 6 * HOUR_MS, 12 * HOUR_MS, DAY_MS, 2 * DAY_MS];
// Room each time label needs on the axis
const TICK_WIDTH = 72;

/** Time axis ticks on whole local hours or days, as many as fit the width. */
export const getTimeTicks = (start: number, end: number, maxTicks: number) => {
  const span = Math.max(end - start, HOUR_MS);
  const step = tickSteps.find((candidate) => span / candidate <= maxTicks) ?? 7 * DAY_MS;
  const stepHours = step / HOUR_MS;
  const isDayStep = step >= DAY_MS;
  // Calendar arithmetic keeps ticks on local midnights and whole hours across daylight saving changes
  const advance = (date: Date, amount: number) => {
    if (isDayStep) date.setDate(date.getDate() + amount);
    else date.setHours(date.getHours() + amount);
  };
  const isAligned = (date: Date) => date.getTime() >= start && (isDayStep || date.getHours() % stepHours === 0);

  const cursor = new Date(start);
  cursor.setMinutes(0, 0, 0);
  if (isDayStep) cursor.setHours(0);
  while (!isAligned(cursor)) advance(cursor, 1);

  const ticks: number[] = [];
  while (cursor.getTime() <= end && ticks.length < 60) {
    ticks.push(cursor.getTime());
    advance(cursor, isDayStep ? step / DAY_MS : stepHours);
  }
  return { ticks, step };
};

interface ChartPoint {
  ts: number;
  [series: string]: number | null;
}

interface TimeChartTooltipProps {
  locale: string;
  series: AreaChartSeries[];
  valueFormatter: (value: number) => string;
  // Set by the chart when it renders the tooltip
  active?: boolean;
  label?: unknown;
  payload?: Record<string, unknown>[];
}

function TimeChartTooltip({ locale, series, valueFormatter, active, label, payload }: TimeChartTooltipProps) {
  if (!active || !payload?.length) return null;

  return (
    <ChartTooltip
      label={formatLocalizedDate(
        Number(label),
        locale,
        { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
        "",
      )}
      payload={payload}
      series={series}
      valueFormatter={valueFormatter}
    />
  );
}

interface TimeChartProps {
  data: ChartPoint[];
  series: AreaChartSeries[];
  domain: [number, number];
  height: number;
  yAxisWidth: number;
  valueFormatter: (value: number) => string;
}

function TimeChart({ data, series, domain, height, yAxisWidth, valueFormatter }: TimeChartProps) {
  const locale = useCurrentIntlLocale();
  const { ref, width } = useElementSize<HTMLDivElement>();
  const { ticks, step } = useMemo(
    () => getTimeTicks(domain[0], domain[1], Math.max(2, Math.floor((width - yAxisWidth) / TICK_WIDTH))),
    [domain, width, yAxisWidth],
  );

  const formatTick = (value: number) => {
    const date = new Date(value);
    const isMidnight = date.getHours() === 0 && date.getMinutes() === 0;
    const options: Intl.DateTimeFormatOptions =
      step >= DAY_MS || isMidnight ? { month: "short", day: "numeric" } : { hour: "2-digit", minute: "2-digit" };
    return formatLocalizedDate(value, locale, options, "");
  };

  return (
    <div ref={ref} style={{ height }}>
      {width > 0 && (
        <AreaChart
          h={height}
          data={data}
          dataKey="ts"
          series={series}
          curveType="monotone"
          connectNulls
          withDots={data.length <= 24}
          gridAxis="y"
          tickLine="none"
          fillOpacity={0.2}
          withLegend={series.length > 1}
          legendProps={{ verticalAlign: "top", height: 32 }}
          valueFormatter={valueFormatter}
          xAxisProps={{
            type: "number",
            scale: "time",
            domain,
            ticks,
            interval: 0,
            tickFormatter: formatTick,
          }}
          yAxisProps={{
            domain: [0, "auto"],
            tickFormatter: valueFormatter,
            width: yAxisWidth,
          }}
          tooltipProps={{
            content: <TimeChartTooltip locale={locale} series={series} valueFormatter={valueFormatter} />,
          }}
        />
      )}
    </div>
  );
}

interface HistoryChartProps {
  chartWindow: SpeedtestChartWindow;
  domain: [number, number];
  t: Translate;
}

const formatChartBitRate = (value: number) => formatBitRate(value);
const formatChartMilliseconds = (value: number) => formatMilliseconds(value);

export function SpeedHistoryChart({ chartWindow, domain, t }: HistoryChartProps) {
  const data = useMemo(
    () =>
      chartWindow.results.map((result) => ({
        ts: result.created_at.getTime(),
        download: result.download_bits ?? null,
        upload: result.upload_bits ?? null,
      })),
    [chartWindow.results],
  );

  return (
    <TimeChart
      data={data}
      series={[
        { name: "download", label: t("download"), color: "blue.5" },
        { name: "upload", label: t("upload"), color: "teal.5" },
      ]}
      domain={domain}
      height={240}
      yAxisWidth={80}
      valueFormatter={formatChartBitRate}
    />
  );
}

export function PingHistoryChart({ chartWindow, domain, t }: HistoryChartProps) {
  const data = useMemo(
    () =>
      chartWindow.results.map((result) => ({
        ts: result.created_at.getTime(),
        ping: result.ping,
        jitter: result.details.jitter ?? null,
      })),
    [chartWindow.results],
  );
  const hasJitter = data.some((point) => point.jitter !== null);

  return (
    <TimeChart
      data={data}
      series={[
        { name: "ping", label: t("ping"), color: "orange.5" },
        ...(hasJitter ? [{ name: "jitter", label: t("jitter"), color: "grape.5" }] : []),
      ]}
      domain={domain}
      height={180}
      yAxisWidth={64}
      valueFormatter={formatChartMilliseconds}
    />
  );
}
