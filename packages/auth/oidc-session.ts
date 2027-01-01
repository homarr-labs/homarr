import { createHash } from "node:crypto";
import type { JWTPayload } from "jose";
import { decodeJwt } from "jose";

import type { Database } from "@homarr/db";
import { eq } from "@homarr/db";
import { revokedOidcSessions } from "@homarr/db/schema";

import { env } from "./env";

export interface KeycloakLogoutConfig {
  issuer: string;
  clientId: string;
}

export const getKeycloakLogoutConfig = (): KeycloakLogoutConfig | undefined => {
  const issuer = env.AUTH_OIDC_ISSUER;
  const clientId = env.AUTH_OIDC_CLIENT_ID;
  if (env.AUTH_OIDC_KEYCLOAK_BACKCHANNEL_LOGOUT && issuer && clientId) {
    return { issuer, clientId };
  }
};

export const getOidcSessionKeyFromClaims = ({ issuer, clientId }: KeycloakLogoutConfig, claims: JWTPayload) => {
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    claims.iss !== issuer ||
    audience.length !== 1 ||
    audience[0] !== clientId ||
    (claims.azp !== undefined && claims.azp !== clientId) ||
    typeof claims.sid !== "string" ||
    claims.sid.length === 0 ||
    claims.sid.length > 512
  ) {
    return undefined;
  }

  return createHash("sha256")
    .update(JSON.stringify([issuer, clientId, claims.sid]))
    .digest("hex");
};

export const getOidcSessionKey = (config: KeycloakLogoutConfig, idToken: string | undefined) => {
  // This is the ID token from Auth.js's completed OIDC code exchange.
  if (!idToken) return undefined;
  try {
    return getOidcSessionKeyFromClaims(config, decodeJwt(idToken));
  } catch {
    return undefined;
  }
};

export const isOidcSessionRevokedAsync = async (db: Database, sessionKey: string | null): Promise<boolean> => {
  if (!sessionKey) return false;
  const revoked = await db.query.revokedOidcSessions.findFirst({
    where: eq(revokedOidcSessions.sessionKey, sessionKey),
    columns: { sessionKey: true },
  });
  return revoked !== undefined;
};
