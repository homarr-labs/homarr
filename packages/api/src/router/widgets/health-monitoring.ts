import { z } from "zod/v4";

import { createIntegrationAsync } from "@homarr/integrations/factory";
import type { SystemHealthMonitoring } from "@homarr/integrations";
import { healthMonitoringClusterIntegrationKinds, healthMonitoringSystemIntegrationKinds } from "@homarr/definitions";
import {
  clusterInfoRequestHandler,
  getHealthSampleOrder,
  RequestHandlerOverloadedError,
  SampleRefreshError,
  systemHealthCacheTtlMs,
  systemInfoRequestHandler,
} from "@homarr/request-handler/health-monitoring";
import { widgetRefreshIntervalSchema } from "@homarr/validation/widget-refresh-interval";

import { createManyIntegrationMiddleware, createOneIntegrationMiddleware } from "../../middlewares/integration";
import { PUBLIC_INTEGRATION_ERROR, settleIntegrationQueries } from "../../settle-integrations";
import { createTRPCRouter, publicProcedure } from "../../trpc";

interface SystemHealthQueryResult {
  integrationId: string;
  integrationName: string;
  healthInfo: SystemHealthMonitoring | null;
  updatedAt: Date;
  sampleOrder?: number;
  sampleOrigin?: number;
  sampleAgeMs?: number;
  cacheLifetimeMs?: number;
  localFallback?: boolean;
  deferred?: boolean;
  supersededSample?: SampleRefreshError["supersededSample"];
  sampleOffsetMs?: number;
  error?: string;
}

const forLegacyWidget = (
  health: SystemHealthMonitoring,
  kind: (typeof healthMonitoringSystemIntegrationKinds)[number],
) => {
  let { cpuUtilization, memUsedInBytes, memAvailableInBytes } = health;
  if (kind === "dashDot") {
    cpuUtilization ??= 0;
    if (memUsedInBytes === null && health.memTotalInBytes) {
      memUsedInBytes = 0;
      memAvailableInBytes = health.memTotalInBytes;
    }
  }
  if (cpuUtilization === null || memUsedInBytes === null || memAvailableInBytes === null) return null;
  if (memUsedInBytes + memAvailableInBytes <= 0) return null;
  return {
    ...health,
    cpuUtilization,
    memUsedInBytes,
    memAvailableInBytes,
    gpu: health.gpu.filter((gpu) => gpu.processorUtilization !== null && gpu.memoryUtilization !== null),
  };
};

export const healthMonitoringRouter = createTRPCRouter({
  getSystemHealthStatus: publicProcedure
    .meta({
      mcp: {
        enabled: true,
        description:
          "Get CPU, memory, disk and network health for TrueNAS, Synology, Unraid, Glances, OpenMediaVault, DashDot or ReCasaOS. Pass integrationIds from integration_all. The caller needs query permission for each integration.",
      },
    })
    .input(
      z.object({
        refreshInterval: widgetRefreshIntervalSchema.default(10),
        supportsNullableMetrics: z.boolean().optional(),
      }),
    )
    .concat(createManyIntegrationMiddleware("query", ...healthMonitoringSystemIntegrationKinds))
    .query(async ({ ctx, input, path }) => {
      const isWidget = path.startsWith("widget.");
      const legacyWidget = isWidget && !input.supportsNullableMetrics;
      const includeSampleOrder = isWidget && !legacyWidget;
      const startedAt = includeSampleOrder ? getHealthSampleOrder() : 0;
      const failures = new Map<
        string,
        Omit<SystemHealthQueryResult, "integrationId" | "integrationName" | "healthInfo">
      >();
      const results = await settleIntegrationQueries<(typeof ctx.integrations)[number], SystemHealthQueryResult>(
        ctx.integrations,
        async (integration) => {
          const { data, timestamp, sampleOrder, sampleOrigin, localFallback } = await systemInfoRequestHandler
            .handler(integration, {})
            .getDataAsync({ maxAgeMs: input.refreshInterval * 1000, maxLocalAgeMs: includeSampleOrder ? 0 : undefined })
            .catch((error: unknown) => {
              if (!includeSampleOrder) throw error;
              if (error instanceof RequestHandlerOverloadedError) {
                failures.set(integration.id, {
                  updatedAt: new Date(),
                  deferred: true,
                  error: "REQUEST_HANDLER_OVERLOADED",
                });
              } else {
                const failedAt = getHealthSampleOrder();
                failures.set(integration.id, {
                  updatedAt: new Date(),
                  sampleOrder: failedAt,
                  sampleOrigin: performance.timeOrigin,
                  sampleOffsetMs: failedAt - startedAt,
                  cacheLifetimeMs: systemHealthCacheTtlMs,
                  ...(error instanceof SampleRefreshError && { supersededSample: error.supersededSample }),
                });
              }
              throw error;
            });
          const result: SystemHealthQueryResult = {
            integrationId: integration.id,
            integrationName: integration.name,
            healthInfo: legacyWidget ? forLegacyWidget(data, integration.kind) : data,
            updatedAt: timestamp,
          };
          if (!includeSampleOrder) return result;
          result.sampleOrder = sampleOrder;
          result.sampleOrigin = sampleOrigin;
          if (localFallback) result.localFallback = true;
          if (sampleOrigin === performance.timeOrigin && sampleOrder !== undefined) {
            result.sampleOffsetMs = sampleOrder - startedAt;
          } else if (!localFallback) {
            result.cacheLifetimeMs = systemHealthCacheTtlMs;
          }
          return result;
        },
        {
          fallback: (integration) => ({
            integrationId: integration.id,
            integrationName: integration.name,
            healthInfo: null,
            error: PUBLIC_INTEGRATION_ERROR,
            ...(failures.get(integration.id) ?? { updatedAt: new Date() }),
          }),
          throwOnAllFailures: !isWidget || legacyWidget,
        },
      );
      if (!includeSampleOrder) return results;
      const duration = getHealthSampleOrder() - startedAt;
      for (const result of results) {
        if (result.sampleOffsetMs !== undefined) result.sampleAgeMs = duration - result.sampleOffsetMs;
      }
      return results;
    }),
  listStorageVolumes: publicProcedure
    .meta({
      mcp: {
        enabled: true,
        description:
          "List storage volumes from a Synology DiskStation or OpenMediaVault integration for widget configuration. REQUIRED: integrationId from integration_all (Synology or OpenMediaVault integration only). The caller needs query permission for that integration.",
      },
    })
    .concat(createOneIntegrationMiddleware("query", "synology", "openmediavault"))
    .query(async ({ ctx }) => {
      const integrationInstance = await createIntegrationAsync(ctx.integration);
      return await integrationInstance.listStorageVolumesAsync();
    }),
  getClusterHealthStatus: publicProcedure
    .meta({
      mcp: {
        enabled: true,
        description:
          "Get Proxmox cluster health status including nodes, VMs, and resource usage. REQUIRED: integrationId (single Proxmox integration ID from integration_all)",
      },
    })
    .input(
      z.object({
        refreshInterval: widgetRefreshIntervalSchema.default(10),
      }),
    )
    .concat(createOneIntegrationMiddleware("query", ...healthMonitoringClusterIntegrationKinds))
    .query(async ({ ctx, input }) => {
      const innerHandler = clusterInfoRequestHandler.handler(ctx.integration, {});
      const { data } = await innerHandler.getDataAsync({ maxAgeMs: input.refreshInterval * 1000 });
      return data;
    }),
});
