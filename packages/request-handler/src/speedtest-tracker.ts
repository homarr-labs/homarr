import { createIntegrationAsync } from "@homarr/integrations/factory";
import type { SpeedtestTrackerDashboardData } from "@homarr/integrations/types";

import { createIntegrationRequestHandler } from "./lib/integration-request-handler";

// Tests run minutes or hours apart, and Speedtest Tracker shares one API rate limit between all clients
export const speedtestTrackerCacheTtlMs = 2 * 60_000;

interface CachedDashboard extends SpeedtestTrackerDashboardData {
  fallback?: {
    data:
      | Pick<SpeedtestTrackerDashboardData, "stats">
      | Pick<SpeedtestTrackerDashboardData, "latestResult" | "recentResults">;
    timestamp: Date;
    staleUntil: number;
  };
}

const dashboardRequestHandler = createIntegrationRequestHandler<
  CachedDashboard,
  "speedtestTracker",
  Record<string, never>
>({
  cacheNamespace: "speedtest-tracker:dashboard",
  // v2: results carry their status and details, and latestResult is the newest completed test
  cacheVersion: "v2",
  cacheTtlMs: speedtestTrackerCacheTtlMs,
  // Keep showing the last results while Speedtest Tracker restarts or is busy
  fallbackToStaleOnError: true,
  staleIfErrorTtlMs: 30 * 60_000,
  mergeWithStale(data, { data: previous, timestamp, staleUntil }) {
    if (!data.isPartial) return data;

    const { stats, latestResult, recentResults, fallback } = previous;
    if (data.stats === null && stats !== null) {
      return { ...data, fallback: { data: { stats }, timestamp, staleUntil } };
    }
    if (data.recentResults.length === 0 && recentResults.length > 0) {
      return { ...data, fallback: { data: { latestResult, recentResults }, timestamp, staleUntil } };
    }
    if (fallback && Date.now() < fallback.staleUntil) return { ...data, fallback };
    return data;
  },
  async requestAsync(integration, _input) {
    const integrationInstance = await createIntegrationAsync(integration);
    return await integrationInstance.getDashboardDataAsync();
  },
});

export const speedtestTrackerRequestHandler = {
  ...dashboardRequestHandler,
  handler(...args: Parameters<typeof dashboardRequestHandler.handler>) {
    const request = dashboardRequestHandler.handler(...args);
    return {
      async getDataAsync(options?: { maxAgeMs?: number }) {
        const { data: cached, timestamp } = await request.getDataAsync(options);
        const { fallback, ...data } = cached;
        if (fallback && Date.now() < fallback.staleUntil) {
          return { data: { ...data, ...fallback.data }, timestamp: fallback.timestamp };
        }
        return { data, timestamp };
      },
    };
  },
};
