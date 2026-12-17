import { db } from "@homarr/db";
import { getStatementTimeMsAsync } from "@homarr/db/queries";
import type { IntegrationKindByCategory } from "@homarr/definitions";
import type { Notification } from "@homarr/integrations";
import { createIntegrationAsync } from "@homarr/integrations/factory";

import { createIntegrationRequestHandler } from "./lib/integration-request-handler";

export const notificationsRequestHandler = createIntegrationRequestHandler<
  { notifications: Notification[]; readStartedAtMs: number | undefined },
  IntegrationKindByCategory<"notifications">,
  { collectionGeneration?: string }
>({
  cacheNamespace: "notifications:list",
  cacheVersion: "v3",
  async requestAsync(integration, _options, signal) {
    const integrationInstance = await createIntegrationAsync(integration);
    const readStartedAtMs = await getStatementTimeMsAsync(db, signal).catch(() => undefined);
    signal.throwIfAborted();
    return { notifications: await integrationInstance.getNotificationsAsync(), readStartedAtMs };
  },
});
