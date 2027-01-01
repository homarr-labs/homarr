import type { z } from "zod/v4";

import type { Session } from "@homarr/auth";
import { createId } from "@homarr/common";
import type { Database } from "@homarr/db";
import { getIconForName } from "@homarr/icons";
import type { appCreateManySchema } from "@homarr/validation/app";

import { getLocalIconAccess } from "../medias/local-icon-access";
import { validateAppDockerContainerAsync } from "./docker-container-link";

export const defaultIcon = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons@master/svg/homarr.svg";

export const prepareAppsAsync = async (
  db: Database,
  user: Session["user"],
  input: z.infer<typeof appCreateManySchema>,
) => {
  const access = getLocalIconAccess(user);
  return Promise.all(
    input.map(async (app) => {
      if (app.dockerContainer) await validateAppDockerContainerAsync(app.dockerContainer, user);
      return {
        id: createId(),
        name: app.name,
        dockerContainer: app.dockerContainer ?? null,
        pingUrl: app.pingUrl || null,
        description: app.description,
        iconUrl: app.iconUrl ?? (await getIconForName(db, app.name, access))?.url ?? defaultIcon,
        href: app.href,
      };
    }),
  );
};
