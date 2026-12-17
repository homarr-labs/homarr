import { isRecord } from "@homarr/common";
import type { IntegrationKindByCategory } from "@homarr/definitions";
import type { Notification } from "@homarr/integrations";
import { createIntegrationAsync } from "@homarr/integrations/factory";

import { createIntegrationRequestHandler } from "./lib/integration-request-handler";

let recentClock: { lower: number; upper: number; sampledAt: number } | undefined;

const getReadStartBounds = (integration: unknown) => {
  if (!isRecord(integration)) return {};
  const { sourceReadStartedAtMs, lookupStartedAt, lookupFinishedAt } = integration;
  if (
    typeof sourceReadStartedAtMs !== "number" ||
    typeof lookupStartedAt !== "number" ||
    typeof lookupFinishedAt !== "number"
  ) {
    return {};
  }
  const now = performance.now();
  const previous = recentClock;
  const lower = sourceReadStartedAtMs - lookupFinishedAt;
  const upper = sourceReadStartedAtMs - lookupStartedAt;
  recentClock = { lower, upper, sampledAt: lookupStartedAt };
  if (previous && now - previous.sampledAt < 5_000 && previous.lower <= upper && lower <= previous.upper) {
    return {
      readStartedAtMs: now + Math.max(lower, previous.lower),
      readStartUpperBoundMs: now + Math.min(upper, previous.upper),
    };
  }
  return { readStartedAtMs: now + lower, readStartUpperBoundMs: now + upper };
};

export const notificationsRequestHandler = createIntegrationRequestHandler<
  { notifications: Notification[]; readStartedAtMs?: number; readStartUpperBoundMs?: number },
  IntegrationKindByCategory<"notifications">,
  { collectionGeneration?: string }
>({
  cacheNamespace: "notifications:list",
  cacheVersion: "v4",
  async requestAsync(integration, _options, signal) {
    const integrationInstance = await createIntegrationAsync(integration);
    signal.throwIfAborted();
    return { ...getReadStartBounds(integration), notifications: await integrationInstance.getNotificationsAsync() };
  },
});
