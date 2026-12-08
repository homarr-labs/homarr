import { formatBitRate } from "@homarr/common";
import { isCompletedSpeedtestResult } from "@homarr/integrations/types";
import type {
  SpeedtestTrackerDashboardData,
  SpeedtestTrackerResult,
  SpeedtestTrackerStats,
} from "@homarr/integrations/types";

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

export type SpeedtestState =
  | { kind: "running"; at: Date }
  | { kind: "failed"; at: Date; message: string | undefined }
  | { kind: "healthy" | "unhealthy"; at: Date };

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

export const mergeStats = (
  statsA: SpeedtestTrackerDashboardData["stats"],
  statsB: SpeedtestTrackerDashboardData["stats"],
): SpeedtestTrackerDashboardData["stats"] => {
  if (!statsB) return statsA;
  if (!statsA) return statsB;
  const totalResults = statsA.total_results + statsB.total_results;
  const weightedAverage = (left: number, right: number) =>
    totalResults > 0 ? (left * statsA.total_results + right * statsB.total_results) / totalResults : (left + right) / 2;
  return {
    ping: {
      avg: weightedAverage(statsA.ping.avg, statsB.ping.avg),
      min: Math.min(statsA.ping.min, statsB.ping.min),
      max: Math.max(statsA.ping.max, statsB.ping.max),
    },
    download: {
      avg: weightedAverage(statsA.download.avg, statsB.download.avg),
      avg_bits:
        statsA.download.avg_bits !== undefined && statsB.download.avg_bits !== undefined
          ? weightedAverage(statsA.download.avg_bits, statsB.download.avg_bits)
          : (statsA.download.avg_bits ?? statsB.download.avg_bits),
      min: Math.min(statsA.download.min, statsB.download.min),
      max: Math.max(statsA.download.max, statsB.download.max),
    },
    upload: {
      avg: weightedAverage(statsA.upload.avg, statsB.upload.avg),
      avg_bits:
        statsA.upload.avg_bits !== undefined && statsB.upload.avg_bits !== undefined
          ? weightedAverage(statsA.upload.avg_bits, statsB.upload.avg_bits)
          : (statsA.upload.avg_bits ?? statsB.upload.avg_bits),
      min: Math.min(statsA.upload.min, statsB.upload.min),
      max: Math.max(statsA.upload.max, statsB.upload.max),
    },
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
      return { kind: "failed", at: result.created_at, message: result.details.message };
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

const summarize = (values: readonly (number | null | undefined)[]): SpeedtestMetricSummary | null => {
  const numbers = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (numbers.length === 0) return null;
  return {
    min: Math.min(...numbers),
    average: numbers.reduce((sum, value) => sum + value, 0) / numbers.length,
    max: Math.max(...numbers),
  };
};

export const summarizeSpeedtestWindow = (chartWindow: SpeedtestChartWindow) => ({
  download: summarize(chartWindow.results.map((result) => result.download_bits)),
  upload: summarize(chartWindow.results.map((result) => result.upload_bits)),
  ping: summarize(chartWindow.results.map((result) => result.ping)),
  jitter: summarize(chartWindow.results.map((result) => result.details.jitter)),
  testCount: chartWindow.allResults.length,
  failedCount: chartWindow.allResults.filter((result) => result.status === "failed").length,
});

export const formatSpeed = (bits: number | null | undefined): string => (bits == null ? "—" : formatBitRate(bits));

export const formatMilliseconds = (value: number | null | undefined): string =>
  value == null ? "—" : `${value.toFixed(1)} ms`;

export const formatPercent = (value: number | null | undefined): string =>
  value == null ? "—" : `${value.toFixed(1)} %`;

export const formatStatsSpeed = (band: SpeedtestTrackerStats["download"]): string => {
  if (band.avg_bits != null) return formatBitRate(band.avg_bits);
  return formatBitRate(band.avg * 8);
};
