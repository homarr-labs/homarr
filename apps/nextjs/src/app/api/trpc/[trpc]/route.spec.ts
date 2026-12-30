// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { initTRPC } from "@trpc/server";
import type * as FetchAdapter from "@trpc/server/adapters/fetch";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  context: vi.fn(),
  handle: vi.fn(),
  getSessionToken: vi.fn(),
  watchSession: vi.fn(),
  stopWatching: vi.fn(),
  env: { AUTH_OIDC_KEYCLOAK_BACKCHANNEL_LOGOUT: false },
}));

vi.mock("@trpc/server/adapters/fetch", () => ({ fetchRequestHandler: mocks.handle }));
vi.mock("@homarr/api", () => ({ appRouter: {}, createTRPCContext: mocks.context }));
vi.mock("@homarr/api/shared", () => ({ trpcPath: "/api/trpc" }));
vi.mock("@homarr/auth/api-key", () => ({
  API_KEY_HEADER_NAME: "ApiKey",
  getSessionFromApiKeyAsync: mocks.authenticate,
}));
vi.mock("@homarr/auth/env", () => ({ env: mocks.env }));
vi.mock("@homarr/auth/next", () => ({ auth: (handler: unknown) => handler }));
vi.mock("@homarr/auth/server", () => ({
  getSessionTokenFromCookiesAsync: mocks.getSessionToken,
  watchSessionValidity: mocks.watchSession,
}));
vi.mock("@homarr/common/server", () => ({ ipAddressFromHeaders: () => null }));
vi.mock("@homarr/core/infrastructure/logs", () => ({ createLogger: () => ({ error: vi.fn() }) }));
vi.mock("@homarr/core/infrastructure/logs/error", () => ({ ErrorWithMetadata: Error }));
vi.mock("@homarr/db", () => ({ db: {} }));

import { GET } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.env.AUTH_OIDC_KEYCLOAK_BACKCHANNEL_LOGOUT = false;
  mocks.authenticate.mockResolvedValue(null);
  mocks.getSessionToken.mockResolvedValue("linked-session");
  mocks.watchSession.mockReturnValue(mocks.stopWatching);
  mocks.handle.mockImplementation(async ({ createContext }: { createContext: () => unknown }) => {
    createContext();
    return Response.json({ ok: true });
  });
});

test.each(["", "invalid", "revoked.secret"])(
  "an explicit invalid API key (%s) never falls back to a browser session",
  async (key) => {
    const request = Object.assign(
      new NextRequest("https://homarr.test/api/trpc/info.getInfo", {
        headers: { ApiKey: key, Cookie: "authjs.session-token=admin-session" },
      }),
      { auth: { user: { id: "admin", permissions: ["admin"] } } },
    );

    const response = await GET(request, { params: Promise.resolve({ trpc: "info.getInfo" }) });
    if (!(response instanceof Response)) throw new Error("Expected a route response");

    expect(response.status).toBe(401);
    expect(mocks.handle).not.toHaveBeenCalled();
  },
);

test("a read-only API key takes precedence over an administrator browser session", async () => {
  const keySession = { user: { id: "owner", permissions: ["admin"] }, apiKey: { readOnly: true, oauthClientId: null } };
  mocks.authenticate.mockResolvedValue(keySession);
  const request = Object.assign(
    new NextRequest("https://homarr.test/api/trpc/info.getInfo", {
      headers: { ApiKey: "read.secret" },
    }),
    { auth: { user: { id: "admin", permissions: ["admin"] } } },
  );

  const response = await GET(request, { params: Promise.resolve({ trpc: "info.getInfo" }) });
  if (!(response instanceof Response)) throw new Error("Expected a route response");

  expect(response.status).toBe(200);
  expect(mocks.context).toHaveBeenCalledWith({ session: keySession, headers: request.headers });
});

test("revoking an authenticated HTTP subscription aborts its tRPC procedure and response", async () => {
  mocks.env.AUTH_OIDC_KEYCLOAK_BACKCHANNEL_LOGOUT = true;
  const finalized = vi.fn();
  const trpc = initTRPC.create();
  const router = trpc.router({
    updates: trpc.procedure.subscription(async function* ({ signal }) {
      try {
        yield "initial update";
        if (!signal?.aborted) {
          await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
        }
      } finally {
        finalized();
      }
    }),
  });
  const { fetchRequestHandler } = await vi.importActual<typeof FetchAdapter>("@trpc/server/adapters/fetch");
  mocks.handle.mockImplementation((options) => fetchRequestHandler({ ...options, router }));

  const cookie = "homarr.session-token=linked-session";
  const request = Object.assign(new NextRequest("https://homarr.test/api/trpc/updates", { headers: { cookie } }), {
    auth: { user: { id: "browser" } },
  });
  const response = await GET(request, { params: Promise.resolve({ trpc: "updates" }) });
  if (!(response instanceof Response) || !response.body) throw new Error("Expected a subscription response");

  expect(response.headers.get("content-type")).toBe("text/event-stream");
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  expect(mocks.getSessionToken).toHaveBeenCalledWith(cookie);
  expect(mocks.watchSession).toHaveBeenCalledWith(expect.anything(), "linked-session", expect.any(Function));
  const onEnded: (reason: "invalid") => void = mocks.watchSession.mock.calls[0]?.[2];

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let data = "";
  while (!data.includes("initial update")) {
    const part = await reader.read();
    if (part.done) throw new Error("Expected the first subscription update");
    data += decoder.decode(part.value, { stream: true });
  }
  const abortedRead = expect(reader.read()).rejects.toMatchObject({ name: "AbortError" });
  onEnded("invalid");
  await abortedRead;
  await vi.waitFor(() => {
    expect(finalized).toHaveBeenCalledOnce();
    expect(mocks.stopWatching).toHaveBeenCalledOnce();
  });
});

test.each(["anonymous", "api-key"] as const)(
  "an %s HTTP subscription does not recheck a browser cookie",
  async (kind) => {
    mocks.env.AUTH_OIDC_KEYCLOAK_BACKCHANNEL_LOGOUT = true;
    const headers = new Headers({ cookie: "homarr.session-token=stale-cookie" });
    if (kind === "api-key") {
      headers.set("ApiKey", "test-key");
      mocks.authenticate.mockResolvedValue({ user: { id: "api" }, apiKey: { readOnly: true, oauthClientId: null } });
    }
    const incoming = new Response("data: update\n\n", { headers: { "content-type": "text/event-stream" } });
    mocks.handle.mockResolvedValue(incoming);
    const request = Object.assign(new NextRequest("https://homarr.test/api/trpc/updates", { headers }), {
      auth: kind === "anonymous" ? null : { user: { id: "browser" } },
    });

    const response = await GET(request, { params: Promise.resolve({ trpc: "updates" }) });
    expect(response).toBe(incoming);
    expect(mocks.getSessionToken).not.toHaveBeenCalled();
    expect(mocks.watchSession).not.toHaveBeenCalled();
  },
);

test.each(["completion", "cancellation"] as const)("an HTTP subscription stops polling after %s", async (ending) => {
  mocks.env.AUTH_OIDC_KEYCLOAK_BACKCHANNEL_LOGOUT = true;
  const sourceCancelled = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("data: update\n\n"));
      if (ending === "completion") controller.close();
    },
    cancel: sourceCancelled,
  });
  mocks.handle.mockResolvedValue(new Response(body, { headers: { "content-type": "text/event-stream" } }));
  const request = Object.assign(
    new NextRequest("https://homarr.test/api/trpc/updates", {
      headers: { cookie: "homarr.session-token=linked-session" },
    }),
    { auth: { user: { id: "browser" } } },
  );
  const response = await GET(request, { params: Promise.resolve({ trpc: "updates" }) });
  if (!(response instanceof Response)) throw new Error("Expected a subscription response");
  if (ending === "completion") {
    expect(await response.text()).toBe("data: update\n\n");
  } else {
    await response.body?.cancel();
    expect(sourceCancelled).toHaveBeenCalledOnce();
  }
  await vi.waitFor(() => expect(mocks.stopWatching).toHaveBeenCalledOnce());
});
