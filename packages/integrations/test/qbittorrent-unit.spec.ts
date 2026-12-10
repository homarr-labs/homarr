// @vitest-environment node

import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test, vi } from "vitest";

import { createDb } from "@homarr/db/test";

import { QBitTorrentIntegration } from "../src/download-client/qbittorrent/qbittorrent-integration";

vi.mock("@homarr/db", async (importActual) => {
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports
  const actual = await importActual<typeof import("@homarr/db")>();
  return { ...actual, db: createDb() };
});

vi.mock("@homarr/core/infrastructure/http", () => ({
  createCertificateAgentAsync: vi.fn().mockResolvedValue(undefined),
}));

const apiKeySecrets = [{ kind: "apiKey" as const, value: "qbt_test" }];
const passwordSecrets = [
  { kind: "username" as const, value: "admin" },
  { kind: "password" as const, value: "password" },
];

let server: Server | undefined;

afterEach(() => {
  server?.close();
});

const startQBittorrentAsync = async (version: string) => {
  const posts: string[] = [];
  const isVersion5 = version.startsWith("v5");
  const actions = isVersion5 ? ["stop", "start"] : ["pause", "resume"];
  server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const path = request.url ?? "";
    if (path === "/api/v2/auth/login") {
      response.setHeader("set-cookie", "SID=session; path=/");
      return response.end("Ok.");
    }
    if (path === "/api/v2/app/version") return response.end(version);
    if (path === "/api/v2/app/webapiVersion") return response.end("2.11.0");
    if (actions.some((action) => path === `/api/v2/torrents/${action}`)) {
      posts.push(path);
      return response.end();
    }
    response.statusCode = 404;
    return response.end("Not Found");
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, posts };
};

const createIntegration = (url: string, decryptedSecrets: typeof apiKeySecrets | typeof passwordSecrets) =>
  new QBitTorrentIntegration({ id: "id", name: "qBittorrent", url, externalUrl: null, decryptedSecrets });

describe("QBitTorrentIntegration pause and resume", () => {
  test.each([
    ["v5.0.0", "API key", apiKeySecrets, ["stop", "start"]],
    ["v5.0.0", "password", passwordSecrets, ["stop", "start"]],
    ["v4.6.7", "API key", apiKeySecrets, ["pause", "resume"]],
  ])("uses the endpoints of qBittorrent %s with %s authentication", async (version, _, secrets, actions) => {
    const { url, posts } = await startQBittorrentAsync(version);
    const integration = createIntegration(url, secrets);

    await integration.pauseQueueAsync();
    await integration.resumeQueueAsync();

    expect(posts).toEqual(actions.map((action) => `/api/v2/torrents/${action}`));
  });
});
