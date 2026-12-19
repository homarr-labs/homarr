import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { getCurrentUserPermissionsAsync } from "@homarr/auth/server";
import { createId, removeTrailingSlash, splitToChunksWithNItems } from "@homarr/common";
import { createKeyedFingerprint, ResponseError } from "@homarr/common/server";
import { createCertificateAgentAsync } from "@homarr/core/infrastructure/http";
import type { Notification } from "@homarr/integrations";
import { createIntegrationAsync } from "@homarr/integrations/factory";
import { HomeAssistantCommandError } from "@homarr/integrations/home-assistant/errors";
import {
  createGetSetChannel,
  createLockChannel,
  getIntegrationCacheGenerationAsync,
  prepareIntegrationResponseCacheAsync,
} from "@homarr/redis";
import { getIntegrationCacheIdentity } from "@homarr/request-handler/lib/integration-request-handler";
import { notificationsRequestHandler } from "@homarr/request-handler/notifications";
import { MAX_BULK_NOTIFICATIONS } from "@homarr/validation/widgets/notifications";

import {
  createManyWidgetIntegrationMiddleware,
  createOneIntegrationMiddleware,
  getIntegrationForActionAsync,
} from "../../middlewares/integration";
import {
  PUBLIC_INTEGRATION_ERROR,
  settleIntegrationQueries,
  toPublicIntegrationError,
} from "../../settle-integrations";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../../trpc";

const BULK_DELETE_TIMEOUT_MS = 30_000;
const BULK_DELETE_LOCK_SECONDS = 90;
const FORCED_REFRESH_MIN_INTERVAL_MS = 5_000;
const normalReadOptions = { maxLocalAgeMs: FORCED_REFRESH_MIN_INTERVAL_MS };
const forcedRefreshOptions = {
  maxAgeMs: FORCED_REFRESH_MIN_INTERVAL_MS,
  retryDelayMs: FORCED_REFRESH_MIN_INTERVAL_MS,
};

type NotificationIntegration = Parameters<typeof notificationsRequestHandler.handler>[0];

const getSourceRevision = (integration: NotificationIntegration) =>
  createKeyedFingerprint(`notifications:${getIntegrationCacheIdentity({ integration, options: {} })}`);

const getCollectionKey = (integration: NotificationIntegration) => {
  const { kind, decryptedSecrets } = integration;
  const url = new URL(integration.url);
  const endpoint = url.origin + removeTrailingSlash(url.pathname);
  const username = kind === "gotify" ? decryptedSecrets.find((secret) => secret.kind === "username")?.value : undefined;
  return createKeyedFingerprint(JSON.stringify([kind, endpoint, username]));
};

const getCollectionCacheId = (collectionKey: string) => `notifications:${collectionKey}`;
const getBulkReadKey = (collectionKey: string) => `notifications:bulk-read:${collectionKey}`;

const readNotificationsAsync = async (
  integration: NotificationIntegration,
  options: typeof normalReadOptions | typeof forcedRefreshOptions,
) => {
  if (integration.kind !== "homeAssistant" && integration.kind !== "gotify") {
    return await notificationsRequestHandler.handler(integration, {}).getDataAsync(options);
  }
  const collectionKey = getCollectionKey(integration);
  const bulkRead = createGetSetChannel<string>(getBulkReadKey(collectionKey), {
    useBoundedCacheClient: true,
  });
  const [generation, bulkGeneration] = await Promise.all([
    getIntegrationCacheGenerationAsync(getCollectionCacheId(collectionKey), { fresh: true }),
    bulkRead.getAsync().catch(() => undefined),
  ]);
  if (bulkGeneration === "pending" || (bulkGeneration === undefined && generation.isShared)) {
    return await notificationsRequestHandler
      .handler(integration, { collectionGeneration: "pending" })
      .getDataAsync({ maxAgeMs: 0 });
  }
  const collectionGeneration = `${generation.value}:${bulkGeneration ?? ""}`;
  return await notificationsRequestHandler.handler(integration, { collectionGeneration }).getDataAsync(options);
};

const invalidateNotificationsAsync = (integration: NotificationIntegration) =>
  notificationsRequestHandler.invalidateCacheAsync([
    integration.id,
    getCollectionCacheId(getCollectionKey(integration)),
  ]);

const checkSourceRevision = (integration: NotificationIntegration, expected: string) => {
  if (expected !== getSourceRevision(integration)) {
    throw new TRPCError({ code: "CONFLICT", message: "Notification source changed. Refresh before deleting." });
  }
};

const notificationId = z.string().min(1).max(512);
const isGotifyId = (id: string) => /^[1-9]\d{0,19}$/.test(id);
const isConfirmedRefusal = (kind: "gotify" | "homeAssistant", error: unknown) => {
  const cause = error instanceof Error ? error.cause : undefined;
  if (kind === "homeAssistant")
    return error instanceof HomeAssistantCommandError || cause instanceof HomeAssistantCommandError;
  const response = error instanceof ResponseError ? error : cause;
  return (
    response instanceof ResponseError &&
    response.statusCode >= 400 &&
    response.statusCode < 500 &&
    response.statusCode !== 408
  );
};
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
      if (input.sourceRevision !== undefined) checkSourceRevision(ctx.integration, input.sourceRevision);
      const integration = await createIntegrationAsync(ctx.integration);
      await integration.deleteNotificationAsync(input.notificationId);
      await invalidateNotificationsAsync(ctx.integration);
    }),
  deleteNotifications: deleteProcedure
    .input(
      z.object({
        sourceRevision: z.string().length(64),
        notifications: z
          .array(z.object({ id: notificationId, revision: z.string().length(64).optional() }))
          .min(1)
          .max(MAX_BULK_NOTIFICATIONS),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.session.apiKey) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Bulk deletion requires a signed-in user session." });
      }
      const sessionExpiresAt = Date.parse(ctx.session.expires);
      const remainingSessionMs = sessionExpiresAt - Date.now();
      if (!Number.isFinite(remainingSessionMs) || remainingSessionMs <= 0) {
        throw new TRPCError({ code: "UNAUTHORIZED" });
      }
      const deadline = AbortSignal.timeout(Math.min(BULK_DELETE_TIMEOUT_MS, remainingSessionMs));
      const checkDeadline = () => {
        if (Date.now() >= sessionExpiresAt) throw new TRPCError({ code: "UNAUTHORIZED" });
        if (deadline.aborted) {
          throw new TRPCError({ code: "TIMEOUT", message: "Bulk deletion timed out. Refresh before retrying." });
        }
      };
      checkSourceRevision(ctx.integration, input.sourceRevision);
      const { notifications } = input;
      if (new Set(notifications.map(({ id }) => id)).size !== notifications.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Duplicate notification ID" });
      }
      if (ctx.integration.kind === "gotify" && !notifications.every(({ id }) => isGotifyId(id))) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid Gotify notification ID" });
      }
      const integration = await createIntegrationAsync(ctx.integration);
      const recheckAccessAsync = async () => {
        checkDeadline();
        const { user } = ctx.session;
        const permissions = await getCurrentUserPermissionsAsync(ctx.db, user.id);
        const session = { ...ctx.session, user: { ...user, permissions } };
        const current = await getIntegrationForActionAsync({ db: ctx.db, session }, ctx.integration.id, "interact", [
          ctx.integration.kind,
        ]);
        checkSourceRevision(current, input.sourceRevision);
        checkDeadline();
      };
      await prepareIntegrationResponseCacheAsync();
      const collectionKey = getCollectionKey(ctx.integration);
      const cacheOptions = { useBoundedCacheClient: true };
      const lock = createLockChannel(`notifications:delete:${collectionKey}`, cacheOptions);
      const token = await lock.acquireAsync(BULK_DELETE_LOCK_SECONDS);
      if (!token) return { busy: true, hasFailures: false };
      const setBulkReadGenerationAsync = (value: string) =>
        lock.setIfOwnedAsync(token, getBulkReadKey(collectionKey), value, BULK_DELETE_LOCK_SECONDS * 1000);
      let hasFailures = false;
      let hasUnconfirmedDeletion = false;
      let bulkReadPending = false;
      try {
        if ("getNotificationIdsAsync" in integration) {
          const admission = createLockChannel(`notifications:admission:${collectionKey}`, cacheOptions);
          if (!(await admission.acquireAsync(FORCED_REFRESH_MIN_INTERVAL_MS / 1000))) {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Wait five seconds before retrying." });
          }
          await recheckAccessAsync();
          const listedIds = await integration.getNotificationIdsAsync(deadline).catch(() => {
            checkDeadline();
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Could not verify the Gotify message list." });
          });
          if (notifications.some(({ id }) => !listedIds.has(id))) {
            throw new TRPCError({ code: "CONFLICT", message: "Gotify messages changed. Refresh before deleting." });
          }
        }
        bulkReadPending = (await setBulkReadGenerationAsync("pending")) === true;
        if (!bulkReadPending) throw new TRPCError({ code: "CONFLICT" });
        for (const batch of splitToChunksWithNItems(notifications, 4)) {
          checkDeadline();
          let targets = batch;
          if (ctx.integration.kind === "homeAssistant") {
            await recheckAccessAsync();
            const current = await integration.getNotificationsAsync();
            const revisions = new Map(current.map(({ id, revision }) => [id, revision]));
            targets = batch.filter(({ id, revision }) => revision !== undefined && revisions.get(id) === revision);
            if (targets.length !== batch.length) hasFailures = true;
            checkDeadline();
            if (targets.length === 0) continue;
          }
          const dispatcher = ctx.integration.kind === "gotify" ? await createCertificateAgentAsync() : undefined;
          try {
            const deleteNotificationAsync =
              "prepareNotificationDeletionAsync" in integration
                ? await integration.prepareNotificationDeletionAsync(deadline)
                : (id: string) => integration.deleteNotificationAsync(id, deadline, dispatcher);
            await recheckAccessAsync();
            const results = await Promise.allSettled(targets.map(({ id }) => deleteNotificationAsync(id)));
            for (const result of results) {
              if (result.status === "fulfilled") continue;
              hasFailures = true;
              if (!isConfirmedRefusal(ctx.integration.kind, result.reason)) hasUnconfirmedDeletion = true;
            }
            if (hasUnconfirmedDeletion) {
              throw new TRPCError({ code: "BAD_GATEWAY", message: "Notification deletion could not be confirmed." });
            }
            checkDeadline();
          } finally {
            await dispatcher?.destroy();
          }
        }
      } finally {
        try {
          if (bulkReadPending) {
            await invalidateNotificationsAsync(ctx.integration);
            if (!hasUnconfirmedDeletion) await setBulkReadGenerationAsync(createId());
          }
        } finally {
          if (!hasUnconfirmedDeletion) await lock.releaseAsync(token);
        }
      }
      return { busy: false, hasFailures };
    }),
  getNotifications: publicProcedure
    .concat(createManyWidgetIntegrationMiddleware("query", "notifications", { includeReadTime: true }))
    .input(z.object({ forceRefresh: z.boolean().optional() }))
    .query(async ({ ctx, input }) => {
      return await settleIntegrationQueries(
        ctx.integrations,
        async (integration) => {
          const { data, timestamp, retryAt } = await readNotificationsAsync(
            integration,
            input.forceRefresh ? forcedRefreshOptions : normalReadOptions,
          );

          return {
            integration: {
              id: integration.id,
              name: integration.name,
              kind: integration.kind,
              updatedAt: timestamp,
              readStartedAtMs: data.readStartedAtMs,
              readStartUpperBoundMs: data.readStartUpperBoundMs,
              sourceReadStartedAtMs:
                "sourceReadStartedAtMs" in integration ? Number(integration.sourceReadStartedAtMs) : undefined,
              sourceRevision: retryAt === undefined ? getSourceRevision(integration) : undefined,
            },
            data: data.notifications,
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
              readStartedAtMs: undefined,
              readStartUpperBoundMs: undefined,
              sourceReadStartedAtMs: undefined,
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
