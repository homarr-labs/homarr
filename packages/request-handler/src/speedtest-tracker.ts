import { createIntegrationAsync } from "@homarr/integrations/factory";
import type { SpeedtestTrackerDashboardData } from "@homarr/integrations/types";

import { createIntegrationRequestHandler } from "./lib/integration-request-handler";

// Tests run minutes or hours apart, and Speedtest Tracker shares one API rate limit between all clients
export const speedtestTrackerCacheTtlMs = 2 * 60_000;

export const speedtestTrackerRequestHandler = createIntegrationRequestHandler<
  SpeedtestTrackerDashboardData,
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
  async requestAsync(integration, _input) {
    const integrationInstance = await createIntegrationAsync(integration);
    return await integrationInstance.getDashboardDataAsync();
  },
});
