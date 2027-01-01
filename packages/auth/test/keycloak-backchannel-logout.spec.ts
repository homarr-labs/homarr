// @vitest-environment node
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { expect, it, vi } from "vitest";

import { db } from "@homarr/db";

import { handleKeycloakBackchannelLogoutAsync } from "../keycloak-backchannel-logout";
import { getOidcSessionKeyFromClaims } from "../oidc-session";

const { config, fetchSigningKeys } = vi.hoisted(() => ({
  config: { issuer: "https://keycloak.example.test/realms/test", clientId: "homarr" },
  fetchSigningKeys: vi.fn(),
}));

vi.mock("../env", () => ({
  env: {
    AUTH_OIDC_ISSUER: config.issuer,
    AUTH_OIDC_CLIENT_ID: config.clientId,
    AUTH_OIDC_KEYCLOAK_BACKCHANNEL_LOGOUT: true,
  },
}));
vi.mock("@homarr/core/infrastructure/http", () => ({ fetchWithTrustedCertificatesAsync: fetchSigningKeys }));
vi.mock("@homarr/db", async () => {
  const { createDb } = await import("@homarr/db/test");
  return { db: createDb() };
});

const signLogoutAsync = (key: CryptoKey, kid: string, sid: string) =>
  new SignJWT({ sid, events: { "http://schemas.openid.net/event/backchannel-logout": {} } })
    .setProtectedHeader({ alg: "RS256", kid })
    .setIssuer(config.issuer)
    .setAudience(config.clientId)
    .setIssuedAt()
    .setExpirationTime("5m")
    .setJti(sid)
    .sign(key);

const sendLogoutAsync = (token: string) =>
  handleKeycloakBackchannelLogoutAsync(
    new Request("https://homarr.example.test/api/auth/backchannel-logout", {
      method: "POST",
      body: new URLSearchParams({ logout_token: token }),
    }),
  );

it("revokes a session after key rotation while sharing and rate-limiting key refreshes", async () => {
  const [original, rotated] = await Promise.all([generateKeyPair("RS256"), generateKeyPair("RS256")]);
  const originalJwk = { ...(await exportJWK(original.publicKey)), kid: "original" };
  const rotatedJwk = { ...(await exportJWK(rotated.publicKey)), kid: "rotated" };
  const [originalToken, rotatedToken, ...unknownTokens] = await Promise.all([
    signLogoutAsync(original.privateKey, "original", "original-session"),
    signLogoutAsync(rotated.privateKey, "rotated", "rotated-session"),
    ...["missing-first", "missing-second", "missing-third"].map((kid) =>
      signLogoutAsync(original.privateKey, kid, kid),
    ),
  ]);

  let keys = [originalJwk];
  const fetchTimes: number[] = [];
  fetchSigningKeys.mockImplementation(() => {
    fetchTimes.push(performance.now());
    return Promise.resolve(Response.json({ keys }));
  });

  expect((await sendLogoutAsync(originalToken)).status).toBe(200);
  expect(fetchSigningKeys).toHaveBeenCalledOnce();

  const misses = await Promise.all(unknownTokens.map(sendLogoutAsync));
  expect(misses.map(({ status }) => status)).toEqual([400, 400, 400]);
  const fetchesAfterMisses = fetchTimes.length;

  keys = [rotatedJwk];
  const responses = await Promise.all([...unknownTokens.map(sendLogoutAsync), sendLogoutAsync(rotatedToken)]);
  expect(responses.map(({ status }) => status)).toEqual([400, 400, 400, 200]);
  expect(fetchesAfterMisses).toBe(2);
  expect(fetchSigningKeys).toHaveBeenCalledTimes(3);

  const [firstFetch, firstRefresh, rotationRefresh] = fetchTimes;
  if (firstFetch === undefined || firstRefresh === undefined || rotationRefresh === undefined) {
    throw new Error("Expected exactly three signing-key fetches");
  }
  expect(firstRefresh - firstFetch).toBeGreaterThanOrEqual(1_950);
  expect(rotationRefresh - firstRefresh).toBeGreaterThanOrEqual(1_950);
  expect(rotationRefresh - firstRefresh).toBeLessThan(5_000);
  expect(fetchSigningKeys).toHaveBeenLastCalledWith(
    `${config.issuer}/protocol/openid-connect/certs`,
    expect.objectContaining({ redirect: "manual", signal: expect.any(AbortSignal) }),
  );

  const rows = await db.query.revokedOidcSessions.findMany();
  expect(rows.map(({ sessionKey }) => sessionKey)).toEqual(
    expect.arrayContaining(
      ["original-session", "rotated-session"].map((sid) =>
        getOidcSessionKeyFromClaims(config, { iss: config.issuer, aud: config.clientId, sid }),
      ),
    ),
  );
  expect(rows).toHaveLength(2);
}, 10_000);
