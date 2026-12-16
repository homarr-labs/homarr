import { z } from "zod/v4";

import { createIntegrationAsync } from "@homarr/integrations/factory";
import type { SystemHealthMonitoring } from "@homarr/integrations";
import { healthMonitoringClusterIntegrationKinds, healthMonitoringSystemIntegrationKinds } from "@homarr/definitions";
import { clusterInfoRequestHandler, systemInfoRequestHandler } from "@homarr/request-handler/health-monitoring";
import { widgetRefreshIntervalSchema } from "@homarr/validation/widget-refresh-interval";

import { createManyIntegrationMiddleware, createOneIntegrationMiddleware } from "../../middlewares/integration";
import { PUBLIC_INTEGRATION_ERROR, settleIntegrationQueries } from "../../settle-integrations";
import { createTRPCRouter, publicProcedure } from "../../trpc";

interface SystemHealthQueryResult {
  integrationId: string;
  integrationName: string;
  healthInfo: SystemHealthMonitoring | null;
  updatedAt: Date;
  error?: string;
}

const forLegacyWidget = (health: SystemHealthMonitoring) => {
  if (health.cpuUtilization === null) return null;
  return {
    ...health,
    gpu: health.gpu.filter((gpu) => gpu.processorUtilization !== null && gpu.memoryUtilization !== null),
  };
};

export const healthMonitoringRouter = createTRPCRouter({
  getClusterIntegrationNames: publicProcedure
    .concat(createManyIntegrationMiddleware("query", ...healthMonitoringClusterIntegrationKinds))
    .query(({ ctx }) =>
      ctx.integrations.map((integration) => ({
        integrationId: integration.id,
        integrationName: integration.name,
      })),
    ),
  getSystemHealthStatus: publicProcedure
    .meta({
      mcp: {
        enabled: true,
        description:
          "Get system health status (CPU, memory, disk, network) from NAS/server monitoring integrations. REQUIRED: integrationIds (array of TrueNAS/Synology/Unraid/Glances/OpenMediaVault/DashDot integration IDs from integration_all)",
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
      return await settleIntegrationQueries<(typeof ctx.integrations)[number], SystemHealthQueryResult>(
        ctx.integrations,
        async (integration) => {
          const { data, timestamp } = await systemInfoRequestHandler
            .handler(integration, {})
            .getDataAsync({ maxAgeMs: input.refreshInterval * 1000 });
          return {
            integrationId: integration.id,
            integrationName: integration.name,
            healthInfo: legacyWidget ? forLegacyWidget(data) : data,
            updatedAt: timestamp,
          };
        },
        {
          fallback: (integration) => ({
            integrationId: integration.id,
            integrationName: integration.name,
            healthInfo: null,
            updatedAt: new Date(),
            error: PUBLIC_INTEGRATION_ERROR,
          }),
          throwOnAllFailures: !isWidget || legacyWidget,
        },
      );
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
