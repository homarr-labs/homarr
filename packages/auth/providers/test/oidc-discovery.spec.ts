// @vitest-environment node

import { beforeEach, describe, expect, test, vi } from "vitest";

import { testOidcDiscoveryAsync } from "../oidc/oidc-discovery";

const mocks = vi.hoisted(() => ({
  env: { AUTH_OIDC_ISSUER: "https://auth.example.com", AUTH_OIDC_CLIENT_SECRET: "client-secret" },
  fetch: vi.fn(),
}));

vi.mock("../../env", () => ({ env: mocks.env }));
vi.mock("@homarr/core/infrastructure/http", () => ({
  cancelBodyAsync: vi.fn(),
  fetchWithTrustedCertificatesAsync: mocks.fetch,
}));

const discoveryUrl = "https://auth.example.com/.well-known/openid-configuration";
const discoveryDocument = {
  issuer: "https://auth.example.com",
  authorization_endpoint: "https://auth.example.com/authorize",
  token_endpoint: "https://auth.example.com/token",
  userinfo_endpoint: "https://auth.example.com/userinfo",
};

const respondWith = (body: unknown, status = 200) =>
  mocks.fetch.mockResolvedValue(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

beforeEach(() => {
  mocks.env.AUTH_OIDC_ISSUER = "https://auth.example.com";
});

describe("testOidcDiscoveryAsync", () => {
  test("reports the issuer and endpoints without following redirects or exposing the client secret", async () => {
    respondWith(discoveryDocument);

    const result = await testOidcDiscoveryAsync();

    expect(result).toStrictEqual({
      success: true,
      discoveryUrl,
      issuer: "https://auth.example.com",
      endpoints: {
        authorization_endpoint: "https://auth.example.com/authorize",
        token_endpoint: "https://auth.example.com/token",
        userinfo_endpoint: "https://auth.example.com/userinfo",
      },
    });
    expect(mocks.fetch).toHaveBeenCalledWith(
      discoveryUrl,
      // Without the signal an identity provider that never responds would block the test indefinitely
      expect.objectContaining({ redirect: "manual", signal: expect.any(AbortSignal) }),
    );
    expect(JSON.stringify([result, mocks.fetch.mock.calls])).not.toContain("client-secret");
  });

  test.each([
    ["https://auth.example.com/realms/home", "https://auth.example.com/realms/home/.well-known/openid-configuration"],
    // Authentik requires the trailing slash
    ["https://auth.example.com/o/homarr/", "https://auth.example.com/o/homarr/.well-known/openid-configuration"],
  ])("keeps the path of the issuer %s", async (issuer, expectedUrl) => {
    mocks.env.AUTH_OIDC_ISSUER = issuer;
    respondWith({ ...discoveryDocument, issuer });

    await expect(testOidcDiscoveryAsync()).resolves.toMatchObject({ success: true, discoveryUrl: expectedUrl });
  });

  test("reports an issuer that only differs in the trailing slash of its path, as sign-in rejects it", async () => {
    mocks.env.AUTH_OIDC_ISSUER = "https://auth.example.com/o/homarr";
    respondWith({ ...discoveryDocument, issuer: "https://auth.example.com/o/homarr/" });

    await expect(testOidcDiscoveryAsync()).resolves.toMatchObject({
      success: false,
      reason: "issuerMismatch",
      expectedIssuer: "https://auth.example.com/o/homarr",
      actualIssuer: "https://auth.example.com/o/homarr/",
    });
  });

  test("reports missing and invalid endpoints", async () => {
    respondWith({
      ...discoveryDocument,
      authorization_endpoint: "ftp://auth.example.com/authorize",
      token_endpoint: "not a url",
      userinfo_endpoint: undefined,
    });

    await expect(testOidcDiscoveryAsync()).resolves.toMatchObject({
      success: false,
      reason: "missingEndpoints",
      endpoints: ["authorization_endpoint", "token_endpoint", "userinfo_endpoint"],
    });
  });

  test.each([302, 404, 500])("reports the unexpected status %i", async (status) => {
    respondWith(discoveryDocument, status);

    await expect(testOidcDiscoveryAsync()).resolves.toStrictEqual({
      success: false,
      discoveryUrl,
      reason: "unexpectedStatus",
      status,
    });
  });

  test.each(["<html></html>", "null", "[]", "{}"])("reports the invalid document %s", async (body) => {
    respondWith(body);

    await expect(testOidcDiscoveryAsync()).resolves.toMatchObject({ success: false, reason: "invalidDocument" });
  });

  test("reports the underlying cause when the request fails", async () => {
    mocks.fetch.mockRejectedValue(
      new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND auth.example.com") }),
    );

    await expect(testOidcDiscoveryAsync()).resolves.toMatchObject({
      success: false,
      reason: "requestFailed",
      details: "getaddrinfo ENOTFOUND auth.example.com",
    });
  });

  test("reports a timeout", async () => {
    mocks.fetch.mockRejectedValue(new DOMException("The operation was aborted due to timeout", "TimeoutError"));

    await expect(testOidcDiscoveryAsync()).resolves.toMatchObject({ success: false, reason: "timeout" });
  });
});
