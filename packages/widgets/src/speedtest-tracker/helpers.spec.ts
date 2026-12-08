import { describe, expect, it } from "vitest";

import type { SpeedtestTrackerResult, SpeedtestTrackerStats } from "@homarr/integrations/types";

import { combineSpeedtestDashboards, getAvailableSpeedtestDashboards, mergeStats } from "./helpers";
import { getSpeedtestLayout } from "./layout";

const details: SpeedtestTrackerResult["details"] = {
  jitter: undefined,
  packetLoss: undefined,
  isp: undefined,
  serverName: undefined,
  serverLocation: undefined,
  resultUrl: undefined,
  message: undefined,
};

const stats = (average: number, totalResults: number): SpeedtestTrackerStats => ({
  ping: { avg: average, min: average, max: average },
  download: { avg: average, avg_bits: average, min: average, max: average },
  upload: { avg: average, avg_bits: average, min: average, max: average },
  total_results: totalResults,
});

describe("speedtest dashboard aggregation", () => {
  it("weights averages by result count", () => {
    expect(mergeStats(stats(10, 1), stats(20, 3))?.ping.avg).toBe(17.5);
  });

  it("selects the newest completed result independent of integration order", () => {
    const older: SpeedtestTrackerResult = {
      id: 1,
      ping: 1,
      download_bits: 1,
      upload_bits: 1,
      healthy: true,
      status: "completed",
      created_at: new Date(1),
      details,
    };
    const newer = { ...older, id: 2, created_at: new Date(2) };
    const failed = { ...older, id: 3, status: "failed", download_bits: null, created_at: new Date(3) };
    const combined = combineSpeedtestDashboards([
      {
        integrationId: "a",
        integrationName: "A",
        dashboard: { latestResult: newer, stats: null, recentResults: [failed, newer] },
      },
      {
        integrationId: "b",
        integrationName: "B",
        dashboard: { latestResult: older, stats: null, recentResults: [older] },
      },
    ]);
    expect(combined.latestResult?.id).toBe(2);
    expect(combined.results.map(({ id }) => id)).toEqual([3, 2, 1]);
  });
});

describe("speedtest source ownership", () => {
  it("keeps integration identity when upstream result ids overlap", () => {
    const result = {
      id: 1,
      ping: 1,
      download_bits: 1,
      upload_bits: 1,
      healthy: true,
      created_at: new Date(1),
      details,
    };
    const dashboard = { latestResult: result, stats: null, recentResults: [result] };

    expect(
      getAvailableSpeedtestDashboards([
        { integrationId: "speed-a", integrationName: "Speed A", dashboard },
        { integrationId: "speed-b", integrationName: "Speed B", dashboard },
      ]).map(({ integrationId, integrationName }) => ({ integrationId, integrationName })),
    ).toEqual([
      { integrationId: "speed-a", integrationName: "Speed A" },
      { integrationId: "speed-b", integrationName: "Speed B" },
    ]);
  });
});

const layoutFor = (width: number, height: number) =>
  getSpeedtestLayout({
    width,
    height,
    showLatestResult: true,
    showStats: true,
    showRecentResults: true,
    showPingGraph: true,
    hasLatestResult: true,
    hasStats: true,
    hasHistory: true,
    hasSourceLine: false,
  });

describe("getSpeedtestLayout", () => {
  it("prioritizes the latest result in a short widget", () => {
    expect(layoutFor(400, 160)).toMatchObject({ kind: "board", showChart: false, showAverages: false });
  });

  it("reveals history before averages as height grows", () => {
    expect(layoutFor(400, 250)).toMatchObject({ showChart: true, showAverages: false });
    expect(layoutFor(400, 400)).toMatchObject({ showChart: true, showAverages: true, showPingChart: true });
  });
});
