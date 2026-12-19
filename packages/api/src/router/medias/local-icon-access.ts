import type { Session } from "@homarr/auth";
import type { LocalIconAccess } from "@homarr/icons";

export const getLocalIconAccess = (user: Session["user"] | undefined): LocalIconAccess => {
  if (!user) return null;
  if (user.permissions.includes("media-view-all")) return "all";
  return { creatorId: user.id };
};
