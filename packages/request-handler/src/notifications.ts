import type { IntegrationKindByCategory } from "@homarr/definitions";
import type { Notification } from "@homarr/integrations";
import { createIntegrationAsync } from "@homarr/integrations/factory";
import { getSharedTimeMsAsync } from "@homarr/redis";

import { createIntegrationRequestHandler } from "./lib/integration-request-handler";

export const notificationsRequestHandler = createIntegrationRequestHandler<
  { notifications: Notification[]; readStartedAtMs: number },
  IntegrationKindByCategory<"notifications">,
  { collectionGeneration?: string }
>({
  cacheNamespace: "notifications:list",
  cacheVersion: "v2",
  async requestAsync(integration) {
    const integrationInstance = await createIntegrationAsync(integration);
    const readStartedAtMs = await getSharedTimeMsAsync();
    return { notifications: await integrationInstance.getNotificationsAsync(), readStartedAtMs };
  },
});
