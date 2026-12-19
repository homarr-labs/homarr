import type { IntegrationKindByCategory } from "@homarr/definitions";
import { createIntegrationAsync } from "@homarr/integrations/factory";
import type { ProxmoxClusterInfo, SystemHealthMonitoring } from "@homarr/integrations/types";

import { createIntegrationRequestHandler } from "./lib/integration-request-handler";

export { RequestHandlerOverloadedError, SampleRefreshError } from "./lib/request-handler";

export const getHealthSampleOrder = () => performance.timeOrigin + performance.now();
export const systemHealthCacheTtlMs = 10_000;

export const systemInfoRequestHandler = createIntegrationRequestHandler<
  SystemHealthMonitoring,
  Exclude<IntegrationKindByCategory<"healthMonitoring">, "proxmox" | "coolify" | "beszel" | "patchmon" | "wud">,
  Record<string, never>
>({
  cacheNamespace: "health-monitoring:system-info",
  cacheVersion: "ordered-samples-v3",
  cacheTtlMs: systemHealthCacheTtlMs,
  getSampleOrder: getHealthSampleOrder,
  async requestAsync(integration, _input) {
    const integrationInstance = await createIntegrationAsync(integration);
    return await integrationInstance.getSystemInfoAsync();
  },
});

export const clusterInfoRequestHandler = createIntegrationRequestHandler<
  ProxmoxClusterInfo,
  "proxmox" | "mock",
  Record<string, never>
>({
  cacheNamespace: "health-monitoring:cluster-info",
  cacheVersion: "nullable-metrics-v1",
  async requestAsync(integration, _input) {
    const integrationInstance = await createIntegrationAsync(integration);
    return await integrationInstance.getClusterInfoAsync();
  },
});
