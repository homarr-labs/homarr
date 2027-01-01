import { setTimeout as delayAsync } from "node:timers/promises";
import { createRemoteJWKSet, customFetch, errors, jwtVerify } from "jose";

import { fetchWithTrustedCertificatesAsync } from "@homarr/core/infrastructure/http";
import { db } from "@homarr/db";
import { revokedOidcSessions } from "@homarr/db/schema";

import { getKeycloakLogoutConfig, getOidcSessionKeyFromClaims } from "./oidc-session";

const logoutEvent = "http://schemas.openid.net/event/backchannel-logout";
const maxBodyBytes = 16_384;
const minSigningKeyFetchIntervalMs = 2_000;
let nextSigningKeyFetchAt = 0;
const logoutResponse = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });
const config = getKeycloakLogoutConfig();
const issuerUrl = config ? new URL(config.issuer) : undefined;
const signingKeys =
  issuerUrl?.protocol === "https:"
    ? createRemoteJWKSet(new URL(`${issuerUrl.href.replace(/\/$/, "")}/protocol/openid-connect/certs`), {
        timeoutDuration: 5_000,
        // jose shares an in-flight reload. Rate-limit its fetch so a key miss can wait for fresh keys.
        cooldownDuration: 0,
        [customFetch]: async (url, options) => {
          const waitMs = nextSigningKeyFetchAt - performance.now();
          if (waitMs > 0) await delayAsync(Math.ceil(waitMs), undefined, { signal: options.signal });
          nextSigningKeyFetchAt = performance.now() + minSigningKeyFetchIntervalMs;

          const response = await fetchWithTrustedCertificatesAsync(url, {
            ...options,
            headers: Object.fromEntries(options.headers),
          });
          if (response.status !== 200) {
            await response.body?.cancel();
            return new Response(null, { status: response.status });
          }
          return new Response(await response.arrayBuffer(), {
            status: response.status,
            headers: Object.fromEntries(response.headers),
          });
        },
      })
    : undefined;

const readLogoutTokenAsync = async (request: Request) => {
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/x-www-form-urlencoded") {
    return undefined;
  }

  const reader = request.body?.getReader();
  if (!reader) return undefined;

  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBodyBytes) {
      await reader.cancel();
      return undefined;
    }
    body += decoder.decode(value, { stream: true });
  }

  const fields = new URLSearchParams(body + decoder.decode());
  const tokens = fields.getAll("logout_token");
  return tokens.length === 1 ? tokens[0] : undefined;
};

export const handleKeycloakBackchannelLogoutAsync = async (request: Request): Promise<Response> => {
  if (!config) return logoutResponse(404);
  if (!signingKeys) return logoutResponse(503);

  const token = await readLogoutTokenAsync(request).catch(() => undefined);
  if (!token) return logoutResponse(400);

  let sessionKey: string | undefined;
  try {
    const { payload } = await jwtVerify(token, signingKeys, {
      algorithms: ["RS256"],
      issuer: config.issuer,
      audience: config.clientId,
      requiredClaims: ["iat", "exp", "jti", "sid", "events"],
      maxTokenAge: "5 minutes",
      clockTolerance: 5,
    });
    if (typeof payload.jti !== "string" || !payload.jti) return logoutResponse(400);

    const events = payload.events;
    if (typeof events !== "object" || events === null || Array.isArray(events) || payload.nonce !== undefined) {
      return logoutResponse(400);
    }

    const event = (events as Record<string, unknown>)[logoutEvent];
    if (typeof event !== "object" || event === null || Array.isArray(event) || Object.keys(event).length !== 0) {
      return logoutResponse(400);
    }

    sessionKey = getOidcSessionKeyFromClaims(config, payload);
  } catch (error) {
    if (
      !(error instanceof errors.JOSEError) ||
      error instanceof errors.JWKSTimeout ||
      error instanceof errors.JWKSInvalid ||
      error.code === "ERR_JOSE_GENERIC"
    ) {
      return logoutResponse(503);
    }
    return logoutResponse(400);
  }

  if (!sessionKey) return logoutResponse(400);

  // Persist the revocation even when a concurrent login has yet to insert its session.
  await db.insert(revokedOidcSessions).values({ sessionKey }).onConflictDoNothing();
  return logoutResponse(200);
};
