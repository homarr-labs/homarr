import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createAxiosCertificateInstanceAsync,
  fetchWithTrustedCertificatesAsync,
} from "@homarr/core/infrastructure/http";

import { requestMinecraftServerHistoryAsync, requestMinecraftServerStatusAsync } from "./minecraft-server-status";

vi.mock("@homarr/core/infrastructure/http", () => ({
  createAxiosCertificateInstanceAsync: vi.fn(),
  fetchWithTrustedCertificatesAsync: vi.fn(),
}));
vi.mock("./lib/widget-request-handler", () => ({ createWidgetRequestHandler: vi.fn() }));

const fetchMock = vi.mocked(fetchWithTrustedCertificatesAsync);
const signal = new AbortController().signal;
const input = { domain: "play.example.com", isBedrockServer: false, provider: "mcapi" } as const;

const respond = (responses: Record<string, { status?: number; body: unknown }>) => {
  const findResponse = (url: string) => {
    const match = Object.entries(responses).find(([path]) => url.includes(path));
    if (!match) throw new Error(`Unexpected request to ${url}`);
    return { data: match[1].body, status: match[1].status ?? 200 };
  };
  fetchMock.mockImplementation((url) => {
    const { data, status } = findResponse(url.toString());
    return Promise.resolve(Response.json(data, { status }) as never);
  });
  vi.mocked(createAxiosCertificateInstanceAsync, { partial: true }).mockResolvedValue({
    get: vi.fn().mockImplementation((url: string) => Promise.resolve(findResponse(url))),
  });
};

const onlineStatus = {
  online: true,
  players: { online: 12, max: 100, sample: [] },
  favicon: "data:image/png;base64,AAAA",
  version: { name: "Paper 1.21", protocol: 767 },
  motd: { clean_lines: ["   Welcome", ""] },
  roundTripLatency: 31,
};

describe("requestMinecraftServerStatusAsync", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("requests mcsrvstat.us when it is the provider", async () => {
    respond({ "api.mcsrvstat.us/bedrock/3/play.example.com": { body: { online: false } } });

    const result = await requestMinecraftServerStatusAsync(
      { ...input, provider: "mcsrvstat", isBedrockServer: true },
      signal,
    );

    expect(result).toEqual({ online: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps an online MCAPI.TR server", async () => {
    respond({ "/status/play.example.com%3A19132?bedrock=true": { body: onlineStatus } });

    await expect(
      requestMinecraftServerStatusAsync({ ...input, domain: "play.example.com:19132", isBedrockServer: true }, signal),
    ).resolves.toEqual({
      online: true,
      players: { online: 12, max: 100 },
      icon: "data:image/png;base64,AAAA",
      version: "Paper 1.21",
      motd: ["Welcome"],
      latencyMs: 31,
    });
  });

  it("treats the 404 of an unreachable server as offline", async () => {
    respond({ "/status/": { status: 404, body: { online: false, error: "DNS_LOOKUP_FAILED" } } });
    await expect(requestMinecraftServerStatusAsync(input, signal)).resolves.toEqual({ online: false });
  });

  it("rejects when rate limited", async () => {
    respond({ "/status/": { status: 429, body: { error: "Too many requests" } } });
    await expect(requestMinecraftServerStatusAsync(input, signal)).rejects.toThrow("429");
  });
});

describe("requestMinecraftServerHistoryAsync", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("maps the average players of each hour", async () => {
    respond({
      "/history/play.example.com?period=24h&bedrock=false": {
        body: {
          data: {
            points: [
              { timestamp: "2026-12-10T00:00:00.000Z", average_players: 10.5 },
              { timestamp: "2026-12-10T01:00:00.000Z", average_players: null },
              { timestamp: "2026-12-10T02:00:00.000Z", average_players: 12 },
            ],
          },
        },
      },
    });

    await expect(requestMinecraftServerHistoryAsync(input, signal)).resolves.toEqual([10.5, null, 12]);
  });

  it("is empty for a server that has not been recorded yet", async () => {
    respond({ "/history/": { status: 404, body: { error: "Not in catalog" } } });
    await expect(requestMinecraftServerHistoryAsync(input, signal)).resolves.toEqual([]);
  });

  it("rejects other failures", async () => {
    respond({ "/history/": { status: 503, body: {} } });
    await expect(requestMinecraftServerHistoryAsync(input, signal)).rejects.toThrow("503");
  });
});
