import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { splitToChunksWithNItems } from "@homarr/common";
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

const notificationId = z.string().min(1).max(512);
const isGotifyId = (id: string) => /^[1-9]\d{0,19}$/.test(id);
const deleteProcedure = protectedProcedure.concat(
  createOneIntegrationMiddleware("interact", "gotify", "homeAssistant"),
);

export const notificationsRouter = createTRPCRouter({
  deleteNotification: deleteProcedure
    .input(
      z.object({
        notificationId,
        sourceRevision: z.string().length(64).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.integration.kind === "gotify" && !isGotifyId(input.notificationId)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid Gotify notification ID" });
      }
      if (input.sourceRevision !== undefined && input.sourceRevision !== getSourceRevision(ctx.integration)) {
        throw new TRPCError({ code: "CONFLICT", message: "Notification source changed. Refresh before deleting." });
      }
      const integration = await createIntegrationAsync(ctx.integration);
      await integration.deleteNotificationAsync(input.notificationId);
      await notificationsRequestHandler.invalidateCacheAsync([ctx.integration.id]);
    }),
  deleteNotifications: deleteProcedure
    .input(
      z.object({
        sourceRevision: z.string().length(64),
        notifications: z
          .array(z.object({ id: notificationId, revision: z.string().length(64).optional() }))
          .min(1)
          .max(100),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.sourceRevision !== getSourceRevision(ctx.integration)) {
        throw new TRPCError({ code: "CONFLICT", message: "Notification source changed. Refresh before deleting." });
      }
      const { notifications } = input;
      if (new Set(notifications.map(({ id }) => id)).size !== notifications.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Duplicate notification ID" });
      }
      if (ctx.integration.kind === "gotify" && !notifications.every(({ id }) => isGotifyId(id))) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid Gotify notification ID" });
      }
      const integration = await createIntegrationAsync(ctx.integration);
      let hasFailures = false;
      try {
        for (const batch of splitToChunksWithNItems(notifications, 4)) {
          let targets = batch;
          if (ctx.integration.kind === "homeAssistant") {
            const current = await integration.getNotificationsAsync();
            const revisions = new Map(current.map(({ id, revision }) => [id, revision]));
            targets = batch.filter(({ id, revision }) => revision !== undefined && revisions.get(id) === revision);
            if (targets.length !== batch.length) hasFailures = true;
          }
          const results = await Promise.allSettled(targets.map(({ id }) => integration.deleteNotificationAsync(id)));
          if (results.some((result) => result.status === "rejected")) hasFailures = true;
        }
      } finally {
        await notificationsRequestHandler.invalidateCacheAsync([ctx.integration.id]);
      }
      return { hasFailures };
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
