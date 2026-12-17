// @vitest-environment node
import { Response } from "undici";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { ReCasaOSIntegration } from "../recasaos-integration";
import { fullSummary } from "./full-summary.fixture";

vi.hoisted(() => {
  process.env.SKIP_ENV_VALIDATION = "true";
  process.env.SECRET_ENCRYPTION_KEY = "ff3f4f7ce30e870c9630de9e5d244ffa81101a24ed0dfe5f064beb53a7e684f1";
  process.env.ENABLE_DNS_CACHING = "false";
});

const { testFetchMock, trustedFetchMock } = vi.hoisted(() => ({
  testFetchMock: vi.fn(),
  trustedFetchMock: vi.fn(),
}));

vi.mock("undici", async (importActual) => ({
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports
  ...(await importActual<typeof import("undici")>()),
  fetch: testFetchMock,
}));

vi.mock("@homarr/redis", () => ({
  getIntegrationSessionStoreKey: (integrationId: string) => `session-store:${integrationId}`,
  createGetSetChannel: () => ({
    getAsync: () => Promise.resolve(null),
    setAsync: () => Promise.resolve(),
    removeAsync: () => Promise.resolve(),
  }),
}));

vi.mock("@homarr/core/infrastructure/logs", () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

vi.mock("@homarr/core/infrastructure/http", () => ({
  cancelBodyAsync: vi.fn(),
  fetchWithTrustedCertificatesAsync: trustedFetchMock,
  createAxiosCertificateInstanceAsync: vi.fn().mockResolvedValue({}),
  createCertificateAgentAsync: vi.fn().mockResolvedValue({ close: vi.fn() }),
  createCustomCheckServerIdentity: vi.fn(() => () => undefined),
}));

vi.mock("@homarr/core/infrastructure/certificates", () => ({
  getAllTrustedCertificatesAsync: vi.fn().mockResolvedValue([]),
  getTrustedCertificateHostnamesAsync: vi.fn().mockResolvedValue([]),
}));

const integration = new ReCasaOSIntegration({
  id: "recasaos",
  name: "ReCasaOS",
  url: "http://box.local",
  externalUrl: null,
  decryptedSecrets: [{ kind: "apiKey", value: "rcm_test_read" }],
});

const noUtilization = { ...fullSummary, cpu: null, memory: null, errors: ["utilization"] };

// A hand-built Response has an empty url, which StatusResult needs.
const reply = (status: number, body: unknown) =>
  Object.defineProperty(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }), "url", {
    value: "http://box.local/v2/mcp/summary",
  });

const replyWith = (status: number, body: unknown) => {
  trustedFetchMock.mockImplementation(() => Promise.resolve(reply(status, body)));
  testFetchMock.mockImplementation(() => Promise.resolve(reply(status, body)));
};

describe("ReCasaOSIntegration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("sends the API key as a bearer token", async () => {
    replyWith(200, fullSummary);

    const result = await integration.getSystemInfoAsync();

    expect(result.version).toBe("0.4.95");
    const [url, init] = trustedFetchMock.mock.calls[0] as [URL, { headers: Record<string, string> }];
    expect(url.toString()).toBe("http://box.local/v2/mcp/summary");
    expect(init.headers.Authorization).toBe("Bearer rcm_test_read");
  });

  test("rejects a failed reply before parsing", async () => {
    replyWith(502, fullSummary);
    await expect(integration.getSystemInfoAsync()).rejects.toThrow();
  });

  test("keeps storage readings without CPU and memory", async () => {
    replyWith(200, noUtilization);
    await expect(integration.getSystemInfoAsync()).resolves.toMatchObject({
      cpuUtilization: null,
      memUsedInBytes: null,
      memAvailableInBytes: null,
      fileSystem: [{ deviceName: "System", percentage: 10 }],
    });
  });

  test("widgets get an error for a refused token", async () => {
    replyWith(401, fullSummary);
    await expect(integration.getSystemInfoAsync()).rejects.toThrow();
  });

  test.each([
    ["schema 1", fullSummary],
    ["a box that could not read disks", { ...fullSummary, errors: ["disks", "storage"] }],
    ["a box that could not read utilization", noUtilization],
  ])("connection test passes on %s", async (_name, body) => {
    replyWith(200, body);
    expect(await integration.testConnectionAsync()).toEqual({ success: true });
  });

  test("connection test reports a refused token", async () => {
    replyWith(401, { error: "unauthorized" });
    const result = await integration.testConnectionAsync();
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.type).toBe("authorization");
  });

  test("connection test reports a missing module", async () => {
    replyWith(400, { error: "bad request" });
    const result = await integration.testConnectionAsync();
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.type).toBe("statusCode");
  });

  test.each(["<html></html>", '{"schema":2}'])(
    "connection test reports a reply that is not a summary: %s",
    async (body) => {
      replyWith(200, body);
      const result = await integration.testConnectionAsync();
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.type).toBe("parse");
    },
  );
});
