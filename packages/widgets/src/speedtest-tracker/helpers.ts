import { formatBitRate } from "@homarr/common";
import { isCompletedSpeedtestResult } from "@homarr/integrations/types";
import type {
  SpeedtestTrackerDashboardData,
  SpeedtestTrackerResult,
  SpeedtestTrackerStats,
} from "@homarr/integrations/types";

import { getHistoryStats } from "../common/history-graph";

export interface SpeedtestDashboardSource {
  integrationId: string;
  integrationName: string;
  dashboard: SpeedtestTrackerDashboardData;
}

/** A test with the integration it came from; test ids are only unique within one Speedtest Tracker instance. */
export type SpeedtestSourceResult = SpeedtestTrackerResult & {
  key: string;
  integrationName: string;
};

export interface CombinedSpeedtestData {
  /** The newest completed test of all sources. */
  latestResult: SpeedtestSourceResult | null;
  stats: SpeedtestTrackerStats | null;
  /** Tests of any status from all sources, newest first. */
  results: SpeedtestSourceResult[];
}

export interface SpeedtestState {
  kind: "running" | "failed" | "healthy" | "unhealthy" | "unknown";
  at: Date;
}

export const getAvailableSpeedtestDashboards = (
  results: readonly {
    integrationId: string;
    integrationName: string;
    dashboard: SpeedtestTrackerDashboardData | null;
  }[],
): SpeedtestDashboardSource[] =>
  results.flatMap(({ integrationId, integrationName, dashboard }) =>
    dashboard === null ? [] : [{ integrationId, integrationName, dashboard }],
  );

type Bandwidth = SpeedtestTrackerStats["download"];

const averageBits = (band: Bandwidth) => band.avg_bits ?? band.avg * 8;

export const mergeStats = (
  statsA: SpeedtestTrackerDashboardData["stats"],
  statsB: SpeedtestTrackerDashboardData["stats"],
): SpeedtestTrackerDashboardData["stats"] => {
  if (!statsB) return statsA;
  if (!statsA) return statsB;
  const totalResults = statsA.total_results + statsB.total_results;
  const weightedAverage = (left: number, right: number) =>
    totalResults > 0 ? (left * statsA.total_results + right * statsB.total_results) / totalResults : (left + right) / 2;
  const mergeBandwidth = (left: Bandwidth, right: Bandwidth) => ({
    avg: weightedAverage(left.avg, right.avg),
    avg_bits: weightedAverage(averageBits(left), averageBits(right)),
    min: Math.min(left.min, right.min),
    max: Math.max(left.max, right.max),
  });
  return {
    ping: {
      avg: weightedAverage(statsA.ping.avg, statsB.ping.avg),
      min: Math.min(statsA.ping.min, statsB.ping.min),
      max: Math.max(statsA.ping.max, statsB.ping.max),
    },
    download: mergeBandwidth(statsA.download, statsB.download),
    upload: mergeBandwidth(statsA.upload, statsB.upload),
    total_results: totalResults,
  };
};

const byNewestFirst = (left: SpeedtestTrackerResult, right: SpeedtestTrackerResult) =>
  right.created_at.getTime() - left.created_at.getTime();

export const combineSpeedtestDashboards = (sources: readonly SpeedtestDashboardSource[]): CombinedSpeedtestData => {
  let stats: SpeedtestTrackerStats | null = null;
  const results: SpeedtestSourceResult[] = [];
  for (const { integrationId, integrationName, dashboard } of sources) {
    stats = mergeStats(stats, dashboard.stats);
    for (const result of dashboard.recentResults) {
      results.push({ ...result, key: `${integrationId}:${result.id}`, integrationName });
    }
  }
  results.sort(byNewestFirst);

  return {
    latestResult: results.find(isCompletedSpeedtestResult) ?? null,
    stats,
    results,
  };
};

const IN_PROGRESS_STATUSES = new Set(["started", "checking", "running", "benchmarking", "waiting"]);
export const isSpeedtestInProgress = (result: Pick<SpeedtestTrackerResult, "status">) =>
  result.status !== undefined && IN_PROGRESS_STATUSES.has(result.status);
// A test still in progress after this long was interrupted; Speedtest Tracker does not always clean those up
const STALE_RUNNING_TEST_MS = 30 * 60 * 1000;

/**
 * What the widget reports about the newest test: one in progress, a failure newer than the last completed test,
 * or the benchmark health of the last completed test. Null when there is nothing worth flagging.
 */
export const getSpeedtestState = (results: readonly SpeedtestTrackerResult[], now: number): SpeedtestState | null => {
  for (const result of results) {
    if (result.status === "skipped") continue;
    if (isSpeedtestInProgress(result)) {
      if (now - result.created_at.getTime() > STALE_RUNNING_TEST_MS) continue;
      return { kind: "running", at: result.created_at };
    }
    if (result.status === "failed") {
      return { kind: "failed", at: result.created_at };
    }
    if (!isCompletedSpeedtestResult(result)) {
      return { kind: "unknown", at: result.created_at };
    }
    if (result.healthy === null) return null;
    return { kind: result.healthy ? "healthy" : "unhealthy", at: result.created_at };
  }
  return null;
};

export const speedtestRanges = ["day", "week"] as const;
export type SpeedtestRange = (typeof speedtestRanges)[number];
export const speedtestRangeHours: Record<SpeedtestRange, number> = { day: 24, week: 7 * 24 };

const SPARSE_SCHEDULE_FALLBACK_COUNT = 12;

export interface SpeedtestChartWindow {
  /** Completed tests in the window, oldest first. */
  results: SpeedtestSourceResult[];
  /** Tests of any status in the window, newest first. */
  allResults: SpeedtestSourceResult[];
  /** Set when the window is the newest tests instead of a time range, because too few tests ran in the range. */
  fallbackCount: number | null;
}

/**
 * The tests of a time range. With a sparse schedule (for example one test a day) a time range holds too few tests
 * for a trend, so the compact view falls back to the newest tests instead.
 */
export const getSpeedtestWindow = (
  results: readonly SpeedtestSourceResult[],
  now: number,
  rangeHours: number,
  allowFallback: boolean,
): SpeedtestChartWindow => {
  const cutoff = now - rangeHours * 60 * 60 * 1000;
  const allResults = results.filter((result) => result.created_at.getTime() > cutoff);
  const completed = allResults.filter(isCompletedSpeedtestResult);
  if (completed.length >= 2 || !allowFallback) {
    return { results: completed.toReversed(), allResults, fallbackCount: null };
  }

  const newest = results.filter(isCompletedSpeedtestResult).slice(0, SPARSE_SCHEDULE_FALLBACK_COUNT);
  return { results: newest.toReversed(), allResults: newest, fallbackCount: newest.length };
};

export interface SpeedtestMetricSummary {
  min: number;
  average: number;
  max: number;
}

export const summarizeSpeedtestWindow = (chartWindow: SpeedtestChartWindow) => ({
  download: getHistoryStats(chartWindow.results.map((result) => result.download_bits ?? null)),
  upload: getHistoryStats(chartWindow.results.map((result) => result.upload_bits ?? null)),
  ping: getHistoryStats(chartWindow.results.map((result) => result.ping)),
  jitter: getHistoryStats(chartWindow.results.map((result) => result.details.jitter ?? null)),
  testCount: chartWindow.allResults.length,
  failedCount: chartWindow.allResults.filter((result) => result.status === "failed").length,
});

export const formatSpeed = (bits: number | null | undefined): string => (bits == null ? "—" : formatBitRate(bits));

export const formatMilliseconds = (value: number | null | undefined): string =>
  value == null ? "—" : `${value.toFixed(1)} ms`;

export const formatPercent = (value: number | null | undefined): string =>
  value == null ? "—" : `${value.toFixed(1)} %`;

export const formatStatsSpeed = (band: Bandwidth): string => formatBitRate(averageBits(band));
