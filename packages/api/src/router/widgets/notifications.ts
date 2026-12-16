import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { createKeyedFingerprint } from "@homarr/common/server";
import type { Notification } from "@homarr/integrations";
import { createIntegrationAsync } from "@homarr/integrations/factory";
import { getIntegrationCacheIdentity } from "@homarr/request-handler/lib/integration-request-handler";
import { notificationsRequestHandler } from "@homarr/request-handler/notifications";

import { createManyWidgetIntegrationMiddleware, createOneIntegrationMiddleware } from "../../middlewares/integration";
import {
  PUBLIC_INTEGRATION_ERROR,
  settleIntegrationQueries,
  toPublicIntegrationError,
} from "../../settle-integrations";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../../trpc";

const FORCED_REFRESH_MIN_INTERVAL_MS = 5_000;
const normalReadOptions = { maxLocalAgeMs: FORCED_REFRESH_MIN_INTERVAL_MS };
const forcedRefreshOptions = {
  maxAgeMs: FORCED_REFRESH_MIN_INTERVAL_MS,
  retryDelayMs: FORCED_REFRESH_MIN_INTERVAL_MS,
};

const getSourceRevision = (integration: Parameters<typeof notificationsRequestHandler.handler>[0]) =>
  createKeyedFingerprint(`notifications:${getIntegrationCacheIdentity({ integration, options: {} })}`);

export const notificationsRouter = createTRPCRouter({
  deleteNotification: protectedProcedure
    .concat(createOneIntegrationMiddleware("interact", "gotify", "homeAssistant"))
    .input(
      z.object({
        notificationId: z.string().min(1).max(512),
        sourceRevision: z.string().length(64).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.integration.kind === "gotify" && !/^[1-9]\d{0,19}$/.test(input.notificationId)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid Gotify notification ID" });
      }
      if (input.sourceRevision !== undefined && input.sourceRevision !== getSourceRevision(ctx.integration)) {
        throw new TRPCError({ code: "CONFLICT", message: "Notification source changed. Refresh before deleting." });
      }
      const integration = await createIntegrationAsync(ctx.integration);
      await integration.deleteNotificationAsync(input.notificationId);
      await notificationsRequestHandler.invalidateCacheAsync([ctx.integration.id]);
    }),
  getNotifications: publicProcedure
    .concat(createManyWidgetIntegrationMiddleware("query", "notifications"))
    .input(z.object({ forceRefresh: z.boolean().optional() }))
    .query(async ({ ctx, input }) => {
      return await settleIntegrationQueries(
        ctx.integrations,
        async (integration) => {
          const { data, timestamp, retryAt } = await notificationsRequestHandler
            .handler(integration, {})
            .getDataAsync(input.forceRefresh ? forcedRefreshOptions : normalReadOptions);

          return {
            integration: {
              id: integration.id,
              name: integration.name,
              kind: integration.kind,
              updatedAt: timestamp,
              sourceRevision: retryAt === undefined ? getSourceRevision(integration) : undefined,
            },
            data,
            error: retryAt === undefined ? undefined : PUBLIC_INTEGRATION_ERROR,
          };
        },
        {
          fallback: (integration, error) => ({
            integration: {
              id: integration.id,
              name: integration.name,
              kind: integration.kind,
              updatedAt: new Date(0),
              sourceRevision: undefined,
            },
            data: [] as Notification[],
            error: toPublicIntegrationError(error),
          }),
          throwOnAllFailures: true,
        },
      );
    }),
});
