import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { createIntegrationAsync } from "@homarr/integrations/factory";
import { notificationsRequestHandler } from "@homarr/request-handler/notifications";

import { createManyWidgetIntegrationMiddleware, createOneIntegrationMiddleware } from "../../middlewares/integration";
import { settleIntegrationQueries, toPublicIntegrationError } from "../../settle-integrations";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../../trpc";

export const FORCED_REFRESH_MIN_INTERVAL_MS = 5_000;

interface ForcedRefreshState {
  lastAttemptAt?: number;
  lastSuccess?: {
    data: Awaited<ReturnType<ReturnType<typeof notificationsRequestHandler.handler>["getDataAsync"]>>["data"];
    timestamp: Date;
    cachedAt: number;
    integrationUrl: string;
  };
}

const forcedRefreshStateByIntegration = new Map<string, ForcedRefreshState>();

const isForcedRefreshInCooldown = (integrationId: string, now: number) => {
  const lastAttemptAt = forcedRefreshStateByIntegration.get(integrationId)?.lastAttemptAt;
  return lastAttemptAt !== undefined && now - lastAttemptAt < FORCED_REFRESH_MIN_INTERVAL_MS;
};

const pruneForcedRefreshState = (now: number) => {
  if (forcedRefreshStateByIntegration.size < 1000) return;
  forcedRefreshStateByIntegration.forEach((state, key) => {
    if (state.lastAttemptAt === undefined || now - state.lastAttemptAt >= FORCED_REFRESH_MIN_INTERVAL_MS) {
      forcedRefreshStateByIntegration.delete(key);
    }
  });
};

const getReusableCachedNotifications = (integration: { id: string; url: string }, now: number) => {
  const cached = forcedRefreshStateByIntegration.get(integration.id)?.lastSuccess;
  if (!cached || cached.integrationUrl !== integration.url) return undefined;
  if (now - cached.cachedAt >= FORCED_REFRESH_MIN_INTERVAL_MS * 2) return undefined;
  return cached;
};

const setForcedRefreshAttempt = (integrationId: string, now: number) => {
  pruneForcedRefreshState(now);
  const state = forcedRefreshStateByIntegration.get(integrationId) ?? {};
  state.lastAttemptAt = now;
  forcedRefreshStateByIntegration.set(integrationId, state);
};

const setCachedNotifications = (
  integration: { id: string; url: string },
  result: { data: NonNullable<ForcedRefreshState["lastSuccess"]>["data"]; timestamp: Date },
) => {
  const now = Date.now();
  pruneForcedRefreshState(now);
  const state = forcedRefreshStateByIntegration.get(integration.id) ?? {};
  state.lastSuccess = {
    data: result.data,
    timestamp: result.timestamp,
    cachedAt: now,
    integrationUrl: integration.url,
  };
  forcedRefreshStateByIntegration.set(integration.id, state);
};

const clearCachedNotifications = (integrationId: string) => {
  const state = forcedRefreshStateByIntegration.get(integrationId);
  if (state) delete state.lastSuccess;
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
      clearCachedNotifications(ctx.integration.id);
    }),
  getNotifications: publicProcedure
    .concat(createManyWidgetIntegrationMiddleware("query", "notifications"))
    .input(z.object({ forceRefresh: z.boolean().optional() }))
    .query(async ({ ctx, input }) => {
      const now = Date.now();
      if (input.forceRefresh && ctx.integrations.length > 0) {
        const allInCooldown = ctx.integrations.every((integration) => isForcedRefreshInCooldown(integration.id, now));
        const hasUncachedCooldown = ctx.integrations.some(
          (integration) =>
            isForcedRefreshInCooldown(integration.id, now) && !getReusableCachedNotifications(integration, now),
        );
        if (allInCooldown || hasUncachedCooldown) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Forced refresh cooldown is active",
          });
        }
      }

      return await settleIntegrationQueries(
        ctx.integrations,
        async (integration) => {
          if (input.forceRefresh && isForcedRefreshInCooldown(integration.id, now)) {
            const cached = getReusableCachedNotifications(integration, now);
            if (!cached) {
              throw new TRPCError({
                code: "TOO_MANY_REQUESTS",
                message: "Forced refresh cooldown is active",
              });
            }
            return {
              integration: {
                id: integration.id,
                name: integration.name,
                kind: integration.kind,
                updatedAt: cached.timestamp,
              },
              data: cached.data,
              error: undefined,
            };
          }

          const innerHandler = notificationsRequestHandler.handler(integration, {});
          if (input.forceRefresh) {
            setForcedRefreshAttempt(integration.id, Date.now());
          }

          let result: { data: NonNullable<ForcedRefreshState["lastSuccess"]>["data"]; timestamp: Date };
          try {
            result = input.forceRefresh
              ? await innerHandler.getDataAsync({ maxAgeMs: 0 })
              : await innerHandler.getDataAsync();
          } catch (error) {
            if (input.forceRefresh) clearCachedNotifications(integration.id);
            throw error;
          }

          setCachedNotifications(integration, result);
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
