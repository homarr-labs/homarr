import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";

import { revokedOidcSessions, users } from "@homarr/db/schema";
import { createDb } from "@homarr/db/test";

import { createAdapter } from "../adapter";
import { getOidcSessionKeyFromClaims } from "../oidc-session";
import {
  expireDateAfter,
  generateSessionToken,
  getSessionFromTokenAsync,
  getSessionTokenFromCookiesAsync,
  sessionTokenCookieName,
  watchSessionValidity,
} from "../session";

describe("expireDateAfter should calculate date after specified seconds", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["2023-07-01T00:00:00Z", 60, "2023-07-01T00:01:00Z"], // 1 minute
    ["2023-07-01T00:00:00Z", 60 * 60, "2023-07-01T01:00:00Z"], // 1 hour
    ["2023-07-01T00:00:00Z", 60 * 60 * 24, "2023-07-02T00:00:00Z"], // 1 day
    ["2023-07-01T00:00:00Z", 60 * 60 * 24 * 30, "2023-07-31T00:00:00Z"], // 30 days
    ["2023-07-01T00:00:00Z", 60 * 60 * 24 * 365, "2024-06-30T00:00:00Z"], // 1 year
    ["2023-07-01T00:00:00Z", 60 * 60 * 24 * 365 * 10, "2033-06-28T00:00:00Z"], // 10 years
  ])("should calculate date %s and after %i seconds to equal %s", (initialDate, seconds, expectedDate) => {
    vi.setSystemTime(new Date(initialDate));
    const result = expireDateAfter(seconds);
    expect(result).toEqual(new Date(expectedDate));
  });
});

describe("generateSessionToken should return a random UUID", () => {
  it("should return a random UUID", () => {
    const result = generateSessionToken();
    expect(
      z
        .string()
        .regex(/^[a-f0-9]+$/)
        .safeParse(result).success,
    ).toBe(true);
  });
  it("should return a different token each time", () => {
    const result1 = generateSessionToken();
    const result2 = generateSessionToken();
    expect(result1).not.toEqual(result2);
  });
});

describe("Keycloak session revocation", () => {
  const config = { issuer: "https://keycloak.example.test/realms/test", clientId: "homarr" };

  it("revokes both lookup paths only for the linked Keycloak session, even if logout arrives before session creation", async () => {
    const db = createDb();
    const userId = "same-user";
    await db.insert(users).values({ id: userId, provider: "oidc" });
    const linkedKey = getOidcSessionKeyFromClaims(config, { iss: config.issuer, aud: config.clientId, sid: "linked" });
    const separateKey = getOidcSessionKeyFromClaims(config, {
      iss: config.issuer,
      aud: config.clientId,
      sid: "separate",
    });
    if (!linkedKey || !separateKey) throw new Error("Expected test session claims to be valid");

    const expires = expireDateAfter(600);
    const linked = createAdapter(db, "oidc", false, () => linkedKey);
    const separate = createAdapter(db, "oidc", false, () => separateKey);
    const lookup = createAdapter(db, "unknown");
    await linked.createSession?.({ userId, expires, sessionToken: "linked-before" });
    await separate.createSession?.({ userId, expires, sessionToken: "separate" });
    await lookup.createSession?.({ userId, expires, sessionToken: "pre-upgrade" });

    expect((await lookup.getSessionAndUser?.("linked-before"))?.user.id).toBe(userId);
    expect((await getSessionFromTokenAsync(db, "linked-before"))?.user.id).toBe(userId);
    await db.insert(revokedOidcSessions).values({ sessionKey: linkedKey });
    await linked.createSession?.({ userId, expires, sessionToken: "linked-after" });

    for (const sessionToken of ["linked-before", "linked-after"]) {
      expect(await lookup.getSessionAndUser?.(sessionToken)).toBeNull();
      expect(await getSessionFromTokenAsync(db, sessionToken)).toBeNull();
    }
    for (const sessionToken of ["separate", "pre-upgrade"]) {
      expect((await lookup.getSessionAndUser?.(sessionToken))?.user.id).toBe(userId);
      expect((await getSessionFromTokenAsync(db, sessionToken))?.user.id).toBe(userId);
    }
  });

  it("rejects a logout association without an exact issuer, client, and session ID", () => {
    const claims = { iss: config.issuer, aud: config.clientId, sid: "linked" };
    expect(getOidcSessionKeyFromClaims(config, claims)).toBeDefined();
    for (const invalid of [
      { ...claims, iss: "https://other.example.test" },
      { ...claims, aud: "other" },
      { ...claims, aud: [config.clientId, "other"] },
      { ...claims, azp: "other" },
      { ...claims, sid: undefined },
    ]) {
      expect(getOidcSessionKeyFromClaims(config, invalid)).toBeUndefined();
    }
  });
});

it("reads the full token from Auth.js session cookie chunks", async () => {
  await expect(
    getSessionTokenFromCookiesAsync(
      `${sessionTokenCookieName}.1=second; unrelated=yes; ${sessionTokenCookieName}.0=first`,
    ),
  ).resolves.toBe("firstsecond");
});

it("rechecks an accepted session until it expires and leaves stopped watchers inactive", async () => {
  const db = createDb();
  await db.insert(users).values({ id: "test-user" });
  await createAdapter(db, "unknown").createSession?.({
    userId: "test-user",
    expires: expireDateAfter(25),
    sessionToken: "test-session",
  });

  vi.useFakeTimers();
  try {
    const ended = vi.fn();
    const disconnected = vi.fn();
    const stopWatching = watchSessionValidity(db, "test-session", ended);
    const stopDisconnected = watchSessionValidity(db, "test-session", disconnected);
    try {
      await vi.advanceTimersByTimeAsync(15_000);
      expect(ended).not.toHaveBeenCalled();
      stopDisconnected();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(ended).toHaveBeenCalledExactlyOnceWith("invalid");
      expect(disconnected).not.toHaveBeenCalled();
    } finally {
      stopWatching();
      stopDisconnected();
    }
  } finally {
    vi.useRealTimers();
  }
});
