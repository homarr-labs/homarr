import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { createIntegrationAsync } from "@homarr/integrations/factory";
import { notificationsRequestHandler } from "@homarr/request-handler/notifications";

import { createManyWidgetIntegrationMiddleware, createOneIntegrationMiddleware } from "../../middlewares/integration";
import { settleIntegrationQueries, toPublicIntegrationError } from "../../settle-integrations";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../../trpc";

export const FORCED_REFRESH_MIN_INTERVAL_MS = 5_000;

const lastForcedAttemptAtByIntegration = new Map<string, number>();

const isForcedRefreshInCooldown = (integrationId: string, now: number) => {
  const lastAttemptAt = lastForcedAttemptAtByIntegration.get(integrationId);
  return lastAttemptAt !== undefined && now - lastAttemptAt < FORCED_REFRESH_MIN_INTERVAL_MS;
};

const setForcedRefreshAttempt = (integrationId: string, now: number) => {
  lastForcedAttemptAtByIntegration.set(integrationId, now);
};

export const notificationsRouter = createTRPCRouter({
  deleteNotification: protectedProcedure
    .concat(createOneIntegrationMiddleware("interact", "gotify", "homeAssistant"))
    .input(
      z.object({
        notificationId: z.string().min(1).max(512),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.integration.kind === "gotify" && !/^[1-9]\d{0,19}$/.test(input.notificationId)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid Gotify notification ID" });
      }
      const integration = await createIntegrationAsync(ctx.integration);
      await integration.deleteNotificationAsync(input.notificationId);
      await notificationsRequestHandler.invalidateCacheAsync([ctx.integration.id]);
    }),
  getNotifications: publicProcedure
    .concat(createManyWidgetIntegrationMiddleware("query", "notifications"))
    .input(z.object({ forceRefresh: z.boolean().optional() }))
    .query(async ({ ctx, input }) => {
      const now = Date.now();
      if (
        input.forceRefresh &&
        ctx.integrations.length > 0 &&
        ctx.integrations.every((integration) => isForcedRefreshInCooldown(integration.id, now))
      ) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Forced refresh cooldown is active",
        });
      }

      return await settleIntegrationQueries(
        ctx.integrations,
        async (integration) => {
          if (input.forceRefresh && isForcedRefreshInCooldown(integration.id, now)) {
            throw new TRPCError({
              code: "TOO_MANY_REQUESTS",
              message: "Forced refresh cooldown is active",
            });
          }

          const innerHandler = notificationsRequestHandler.handler(integration, {});
          if (input.forceRefresh) {
            setForcedRefreshAttempt(integration.id, Date.now());
          }

          const result = input.forceRefresh
            ? await innerHandler.getDataAsync({ maxAgeMs: 0 })
            : await innerHandler.getDataAsync();

          return {
            integration: {
              id: integration.id,
              name: integration.name,
              kind: integration.kind,
              updatedAt: result.timestamp,
            },
            data: result.data,
            error: undefined,
          };
        },
        {
          fallback: (integration, error) => ({
            integration: {
              id: integration.id,
              name: integration.name,
              kind: integration.kind,
              updatedAt: new Date(0),
            },
            data: [],
            error: toPublicIntegrationError(error),
          }),
          throwOnAllFailures: true,
        },
      );
    }),
});