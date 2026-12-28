import { stringify } from "superjson";
import { beforeEach, describe, expect, test, vi } from "vitest";

import type { Session } from "@homarr/auth";
import { createId } from "@homarr/common";
import type * as HttpModule from "@homarr/core/infrastructure/http";
import { eq } from "@homarr/db";
import { boards, serverSettings } from "@homarr/db/schema";
import { createDb } from "@homarr/db/test";
import { defaultServerSettings, defaultServerSettingsKeys } from "@homarr/server-settings";

import { serverSettingsRouter } from "../serverSettings";

// Mock the auth module to return an empty session
vi.mock("@homarr/auth", () => ({ auth: () => ({}) as Session }));

const oidcMocks = vi.hoisted(() => ({
  env: {
    AUTH_PROVIDERS: ["credentials", "oidc"],
    AUTH_OIDC_ISSUER: "https://auth.example.com",
    AUTH_OIDC_CLIENT_SECRET: "client-secret",
  },
  fetch: vi.fn(),
}));
vi.mock("@homarr/auth/env", () => ({ env: oidcMocks.env }));
vi.mock("@homarr/core/infrastructure/http", async (importActual) => ({
  ...(await importActual<typeof HttpModule>()),
  fetchWithTrustedCertificatesAsync: oidcMocks.fetch,
}));

const defaultSession = {
  user: {
    id: createId(),
    permissions: ["admin"],
    colorScheme: "light",
  },
  expires: new Date().toISOString(),
} satisfies Session;

describe("getAll server settings", () => {
  test("getAll should throw error when unauthorized", async () => {
    const db = createDb();
    const caller = serverSettingsRouter.createCaller({
      db,
      deviceType: undefined,
      session: null,
    });

    await db.insert(serverSettings).values([
      {
        settingKey: defaultServerSettingsKeys[0],
        value: stringify(defaultServerSettings.analytics),
      },
    ]);

    const actAsync = async () => await caller.getAll();

    await expect(actAsync()).rejects.toThrow();
  });
  test("getAll should return default server settings when nothing in database", async () => {
    const db = createDb();
    const caller = serverSettingsRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });

    const result = await caller.getAll();

    expect(result).toStrictEqual(defaultServerSettings);
  });
});

describe("saveSettings", () => {
  test("saveSettings should update settings and return true when it updated only one", async () => {
    const db = createDb();
    const caller = serverSettingsRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });

    await db.insert(serverSettings).values([
      {
        settingKey: defaultServerSettingsKeys[0],
        value: stringify(defaultServerSettings.analytics),
      },
    ]);

    await caller.saveSettings({
      settingsKey: "analytics",
      value: {
        enableGeneral: true,
      },
    });

    const dbSettings = await db.select().from(serverSettings);
    expect(dbSettings.filter(({ settingKey }) => settingKey === "analytics")).toStrictEqual([
      {
        settingKey: "analytics",
        value: stringify({
          enableGeneral: true,
          instanceId: null,
          lastSuccessfulSnapshotAt: null,
        }),
      },
    ]);
  });

  test("analytics settings cannot overwrite the installation ID or snapshot timestamp", async () => {
    const db = createDb();
    const caller = serverSettingsRouter.createCaller({ db, deviceType: undefined, session: defaultSession });
    const analyticsSettings = {
      enableGeneral: true,
      instanceId: createId(),
      lastSuccessfulSnapshotAt: "2026-09-25T00:00:00.000Z",
    };
    await db.insert(serverSettings).values({ settingKey: "analytics", value: stringify(analyticsSettings) });

    await expect(
      caller.saveSettings({
        settingsKey: "analytics",
        value: { enableGeneral: false, lastSuccessfulSnapshotAt: null },
      }),
    ).rejects.toThrow();

    await caller.saveSettings({ settingsKey: "analytics", value: { enableGeneral: false } });
    const saved = await db.query.serverSettings.findFirst({ where: eq(serverSettings.settingKey, "analytics") });
    expect(saved?.value).toBe(stringify({ ...analyticsSettings, enableGeneral: false }));
  });
});

describe("board settings API", () => {
  test("getBoardSettings should return board defaults", async () => {
    const db = createDb();
    const caller = serverSettingsRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });

    await expect(caller.getBoardSettings()).resolves.toStrictEqual(defaultServerSettings.board);
  });

  test("updateBoardSettings should insert settings when defaults are not persisted", async () => {
    const db = createDb();
    const caller = serverSettingsRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });
    const boardId = createId();
    await db.insert(boards).values({ id: boardId, name: "default", isPublic: true });

    const result = await caller.updateBoardSettings({
      homeBoardId: boardId,
      forceDisableStatus: true,
    });

    expect(result).toStrictEqual({
      ...defaultServerSettings.board,
      homeBoardId: boardId,
      forceDisableStatus: true,
    });
    const dbSettings = await db.select().from(serverSettings);
    expect(dbSettings.filter(({ settingKey }) => settingKey === "board")).toStrictEqual([
      {
        settingKey: "board",
        value: stringify(result),
      },
    ]);
  });

  test("updateBoardSettings should update existing settings", async () => {
    const db = createDb();
    const caller = serverSettingsRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });
    const boardId = createId();
    await db.insert(boards).values({ id: boardId, name: "default", isPublic: true });

    await caller.updateBoardSettings({ homeBoardId: boardId });
    const result = await caller.updateBoardSettings({
      mobileHomeBoardId: boardId,
      enableStatusByDefault: false,
    });

    expect(result).toStrictEqual({
      ...defaultServerSettings.board,
      homeBoardId: boardId,
      mobileHomeBoardId: boardId,
      enableStatusByDefault: false,
    });
    const dbSettings = await db.select().from(serverSettings);
    expect(dbSettings.filter(({ settingKey }) => settingKey === "board")).toStrictEqual([
      {
        settingKey: "board",
        value: stringify(result),
      },
    ]);
  });

  test("updateBoardSettings should reject private home boards", async () => {
    const db = createDb();
    const caller = serverSettingsRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });
    const boardId = createId();
    await db.insert(boards).values({ id: boardId, name: "private", isPublic: false });

    const actAsync = async () => await caller.updateBoardSettings({ homeBoardId: boardId });

    await expect(actAsync()).rejects.toThrow("must reference public boards");
  });
});

const createCaller = (session: Session | null) =>
  serverSettingsRouter.createCaller({ db: createDb(), deviceType: undefined, session });

describe("testOidcDiscovery", () => {
  beforeEach(() => {
    oidcMocks.env.AUTH_PROVIDERS = ["credentials", "oidc"];
    oidcMocks.fetch.mockImplementation(async () =>
      Response.json({
        issuer: "https://auth.example.com",
        authorization_endpoint: "https://auth.example.com/authorize",
        token_endpoint: "https://auth.example.com/token",
        userinfo_endpoint: "https://auth.example.com/userinfo",
      }),
    );
  });

  test("returns what the discovery document of the configured issuer contains without the client secret", async () => {
    const result = await createCaller(defaultSession).testOidcDiscovery();

    expect(result).toMatchObject({
      success: true,
      discoveryUrl: "https://auth.example.com/.well-known/openid-configuration",
      issuer: "https://auth.example.com",
    });
    expect(JSON.stringify(result)).not.toContain("client-secret");
  });

  test.each([
    ["anonymous users", "UNAUTHORIZED", null],
    [
      "users without admin permission",
      "FORBIDDEN",
      { ...defaultSession, user: { ...defaultSession.user, permissions: [] } },
    ],
  ])("rejects %s before requesting the identity provider", async (_description, code, session) => {
    await expect(createCaller(session).testOidcDiscovery()).rejects.toMatchObject({ code });
    expect(oidcMocks.fetch).not.toHaveBeenCalled();
  });

  test("rejects when the OIDC provider is not enabled", async () => {
    oidcMocks.env.AUTH_PROVIDERS = ["credentials"];

    await expect(createCaller(defaultSession).testOidcDiscovery()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(oidcMocks.fetch).not.toHaveBeenCalled();
  });
});
