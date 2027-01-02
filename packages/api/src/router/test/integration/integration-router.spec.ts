/* eslint-disable @typescript-eslint/no-non-null-assertion */
import type { TRPCError } from "@trpc/server";
import { describe, expect, test, vi } from "vitest";

import type { Session } from "@homarr/auth";
import { createId, FlattenError } from "@homarr/common";
import { encryptSecret } from "@homarr/common/server";
import { apps, integrations, integrationSecrets, integrationUserPermissions, users } from "@homarr/db/schema";
import { createDb } from "@homarr/db/test";
import type { GroupPermissionKey } from "@homarr/definitions";
import type * as RedisPackage from "@homarr/redis";

import { integrationRouter } from "../../integration/integration-router";
import { testConnectionAsync } from "../../integration/integration-test-connection";
import type * as TestConnectionModule from "../../integration/integration-test-connection";
import { expectToBeDefined } from "../helper";

const defaultUserId = createId();
const defaultSessionWithPermissions = (permissions: GroupPermissionKey[] = []) =>
  ({
    user: {
      id: defaultUserId,
      permissions,
      colorScheme: "light",
    },
    expires: new Date().toISOString(),
  }) satisfies Session;

// Mock the auth module to return an empty session
vi.mock("@homarr/auth", () => ({ auth: () => ({}) as Session }));
// Tests run without Redis, so the widget cache cannot be invalidated
vi.mock("@homarr/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof RedisPackage>()),
  invalidateIntegrationCacheAsync: vi.fn(),
}));
vi.mock("../../integration/integration-test-connection", async (importOriginal) => ({
  ...(await importOriginal<typeof TestConnectionModule>()),
  testConnectionAsync: vi.fn(async () => await Promise.resolve({ success: true })),
}));

const mockFailedConnectionTest = () =>
  vi.mocked(testConnectionAsync).mockResolvedValueOnce({
    success: false,
    // Only the integrations package can create test connection errors
    error: {
      type: "authorization",
      name: "TestConnectionError",
      message: "Unable to connect to the integration",
      data: { statusCode: 401, reason: "unauthorized" },
    } as never,
  });

describe("all should return all integrations", () => {
  test("with integration full access should return all integrations", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });

    await db.insert(integrations).values([
      {
        id: "1",
        name: "Home assistant",
        kind: "homeAssistant",
        url: "http://homeassist.local",
      },
      {
        id: "2",
        name: "Home plex server",
        kind: "plex",
        url: "http://plex.local",
      },
    ]);

    const result = await caller.all();
    expect(result.length).toBe(2);
    expect(result[0]!.kind).toBe("plex");
    expect(result[1]!.kind).toBe("homeAssistant");
    expect(result.every(({ permissions }) => permissions.hasFullAccess && permissions.hasUseAccess)).toBe(true);
  });

  test("with integration full access and no per-integration rows should return all integrations with full access", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });

    await db.insert(integrations).values([
      {
        id: "1",
        name: "Home assistant",
        kind: "homeAssistant",
        url: "http://homeassist.local",
      },
      {
        id: "2",
        name: "Home plex server",
        kind: "plex",
        url: "http://plex.local",
      },
    ]);

    const result = await caller.all();
    expect(result).toHaveLength(2);
    for (const integration of result) {
      expect(integration.permissions.hasFullAccess).toBe(true);
    }
  });

  test("with integration use access should return all integrations", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-use-all"]),
    });

    await db.insert(integrations).values([
      {
        id: "1",
        name: "Home assistant",
        kind: "homeAssistant",
        url: "http://homeassist.local",
      },
      {
        id: "2",
        name: "Home plex server",
        kind: "plex",
        url: "http://plex.local",
      },
    ]);

    const result = await caller.all();
    expect(result.length).toBe(2);
  });

  test("without global integration access should only return integrations with use access", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(),
    });

    await db.insert(integrations).values([
      {
        id: "1",
        name: "Home assistant",
        kind: "homeAssistant",
        url: "http://homeassist.local",
      },
      {
        id: "2",
        name: "Home plex server",
        kind: "plex",
        url: "http://plex.local",
      },
    ]);
    await db.insert(users).values({ id: defaultUserId });
    await db.insert(integrationUserPermissions).values({
      integrationId: "1",
      userId: defaultUserId,
      permission: "use",
    });

    const result = await caller.all();
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("1");
    expect(result[0]!.permissions.hasUseAccess).toBe(true);
  });

  test("with a per-integration interact grant should return the integration with use access", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(),
    });

    await db.insert(integrations).values([
      {
        id: "1",
        name: "Home assistant",
        kind: "homeAssistant",
        url: "http://homeassist.local",
      },
      {
        id: "2",
        name: "Home plex server",
        kind: "plex",
        url: "http://plex.local",
      },
    ]);
    await db.insert(users).values({ id: defaultUserId });
    await db.insert(integrationUserPermissions).values({
      integrationId: "1",
      userId: defaultUserId,
      permission: "interact",
    });

    const result = await caller.all();
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("1");
    expect(result[0]!.permissions.hasUseAccess).toBe(true);
  });
});

describe("search should return accessible integrations", () => {
  test("without global integration access should only return integrations with use access as plain rows", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(),
    });

    await db.insert(integrations).values([
      {
        id: "1",
        name: "Home assistant",
        kind: "homeAssistant",
        url: "http://homeassist.local",
      },
      {
        id: "2",
        name: "Home plex server",
        kind: "plex",
        url: "http://plex.local",
      },
    ]);
    await db.insert(users).values({ id: defaultUserId });
    await db.insert(integrationUserPermissions).values({
      integrationId: "1",
      userId: defaultUserId,
      permission: "use",
    });

    const result = await caller.search({ query: "Home" });
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("1");
    expect(result[0]).not.toHaveProperty("userPermissions");
    expect(result[0]).not.toHaveProperty("groupPermissions");
  });
});

describe("mediaRequestSearchTargets should return accessible media search integrations", () => {
  test("with integration use access should only return media request search integrations", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-use-all"]),
    });

    await db.insert(integrations).values([
      {
        id: "1",
        name: "Jellyseerr",
        kind: "jellyseerr",
        url: "http://jellyseerr.local",
      },
      {
        id: "2",
        name: "Jellyfin",
        kind: "jellyfin",
        url: "http://jellyfin.local",
      },
    ]);

    const result = await caller.mediaRequestSearchTargets();

    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("1");
    expect(result[0]!.kind).toBe("jellyseerr");
  });

  test("without access should not return media request search integrations", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(),
    });

    await db.insert(integrations).values({
      id: "1",
      name: "Jellyseerr",
      kind: "jellyseerr",
      url: "http://jellyseerr.local",
    });

    const result = await caller.mediaRequestSearchTargets();

    expect(result).toHaveLength(0);
  });

  test("with direct integration use access should return media request search integrations", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(),
    });

    await db.insert(integrations).values({
      id: "1",
      name: "Jellyseerr",
      kind: "jellyseerr",
      url: "http://jellyseerr.local",
    });
    await db.insert(users).values({ id: defaultUserId });
    await db.insert(integrationUserPermissions).values({
      integrationId: "1",
      userId: defaultUserId,
      permission: "use",
    });

    const result = await caller.mediaRequestSearchTargets();

    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("1");
  });
});

describe("searchMediaRequests should validate scoped integrations", () => {
  test("with a non media search integration should throw not found", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-use-all"]),
    });

    await db.insert(integrations).values({
      id: "1",
      name: "Jellyfin",
      kind: "jellyfin",
      url: "http://jellyfin.local",
    });

    await expect(caller.searchMediaRequests({ query: "matrix", integrationIds: ["1"] })).rejects.toThrow(
      "One or more media request search integrations were not found",
    );
  });

  test("without query access to a scoped media search integration should throw forbidden", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(),
    });

    await db.insert(integrations).values({
      id: "1",
      name: "Jellyseerr",
      kind: "jellyseerr",
      url: "http://jellyseerr.local",
    });

    await expect(caller.searchMediaRequests({ query: "matrix", integrationIds: ["1"] })).rejects.toThrow(
      "User does not have permission to query one or more media request search integrations",
    );
  });
});

describe("byId should return an integration by id", () => {
  test("with full access should return an integration by id", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });

    await db.insert(integrations).values([
      {
        id: "1",
        name: "Home assistant",
        kind: "homeAssistant",
        url: "http://homeassist.local",
      },
      {
        id: "2",
        name: "Home plex server",
        kind: "plex",
        url: "http://plex.local",
      },
    ]);

    const result = await caller.byId({ id: "2" });
    expect(result.kind).toBe("plex");
  });

  test("with full access should throw an error if the integration does not exist", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });

    const actAsync = async () => await caller.byId({ id: "2" });
    await expect(actAsync()).rejects.toThrow("Integration not found");
  });

  test("with full access should only return the public secret values", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });

    await db.insert(integrations).values([
      {
        id: "1",
        name: "Home assistant",
        kind: "homeAssistant",
        url: "http://homeassist.local",
      },
    ]);
    await db.insert(integrationSecrets).values([
      {
        kind: "username",
        value: encryptSecret("musterUser"),
        integrationId: "1",
        updatedAt: new Date(),
      },
      {
        kind: "password",
        value: encryptSecret("Password123!"),
        integrationId: "1",
        updatedAt: new Date(),
      },
      {
        kind: "apiKey",
        value: encryptSecret("1234567890"),
        integrationId: "1",
        updatedAt: new Date(),
      },
    ]);

    const result = await caller.byId({ id: "1" });
    expect(result.secrets.length).toBe(3);
    const username = expectToBeDefined(result.secrets.find((secret) => secret.kind === "username"));
    expect(username.value).not.toBeNull();
    const password = expectToBeDefined(result.secrets.find((secret) => secret.kind === "password"));
    expect(password.value).toBeNull();
    const apiKey = expectToBeDefined(result.secrets.find((secret) => secret.kind === "apiKey"));
    expect(apiKey.value).toBeNull();
  });

  test("without full access should throw integration not found error", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-interact-all"]),
    });

    await db.insert(integrations).values([
      {
        id: "1",
        name: "Home assistant",
        kind: "homeAssistant",
        url: "http://homeassist.local",
      },
    ]);

    // Act
    const actAsync = async () => await caller.byId({ id: "1" });

    // Assert
    await expect(actAsync()).rejects.toThrow("Integration not found");
  });
});

describe("create should create a new integration", () => {
  test("with create integration access should create a new integration", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create"]),
    });
    const input = {
      name: "Jellyfin",
      kind: "jellyfin" as const,
      url: "http://jellyfin.local",
      secrets: [{ kind: "apiKey" as const, value: "1234567890" }],
    };

    const fakeNow = new Date("2023-07-01T00:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(fakeNow);
    const result = await caller.create(input);
    vi.useRealTimers();

    const dbIntegration = await db.query.integrations.findFirst();
    const dbSecret = await db.query.integrationSecrets.findFirst();
    expect(dbIntegration).toBeDefined();
    expect(dbIntegration!.name).toBe(input.name);
    expect(dbIntegration!.kind).toBe(input.kind);
    expect(dbIntegration!.url).toBe(input.url);

    expect(dbSecret!.integrationId).toBe(dbIntegration!.id);
    expect(dbSecret).toBeDefined();
    expect(dbSecret!.kind).toBe(input.secrets[0]!.kind);
    expect(dbSecret!.value).toMatch(/^[a-f0-9]+.[a-f0-9]+$/);
    expect(dbSecret!.updatedAt).toEqual(fakeNow);
    expect(result).toEqual({
      integration: {
        id: dbIntegration!.id,
        name: input.name,
        kind: input.kind,
        url: input.url,
      },
      appId: null,
    });
  });

  test("with create integration access should not create a search engine for media request search integrations", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create"]),
    });
    const input = {
      name: "Jellyseerr",
      kind: "jellyseerr" as const,
      url: "http://jellyseerr.local",
      secrets: [{ kind: "apiKey" as const, value: "1234567890" }],
    };

    const fakeNow = new Date("2023-07-01T00:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(fakeNow);
    const result = await caller.create(input);
    vi.useRealTimers();

    const dbIntegration = await db.query.integrations.findFirst();
    const dbSecret = await db.query.integrationSecrets.findFirst();
    const dbSearchEngine = await db.query.searchEngines.findFirst();
    expect(dbIntegration).toBeDefined();
    expect(dbIntegration!.name).toBe(input.name);
    expect(dbIntegration!.kind).toBe(input.kind);
    expect(dbIntegration!.url).toBe(input.url);

    expect(dbSecret!.integrationId).toBe(dbIntegration!.id);
    expect(dbSecret).toBeDefined();
    expect(dbSecret!.kind).toBe(input.secrets[0]!.kind);
    expect(dbSecret!.value).toMatch(/^[a-f0-9]+.[a-f0-9]+$/);
    expect(dbSecret!.updatedAt).toEqual(fakeNow);
    expect(result).toMatchObject({ appId: dbIntegration!.appId, integration: { id: dbIntegration!.id } });

    expect(dbSearchEngine).toBeUndefined();
  });

  test("with create integration access should create a new integration with new linked app", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create", "app-create"]),
    });
    const input = {
      name: "Jellyfin",
      kind: "jellyfin" as const,
      url: "http://jellyfin.local",
      secrets: [{ kind: "apiKey" as const, value: "1234567890" }],
      app: {
        name: "Jellyfin",
        description: null,
        pingUrl: "http://jellyfin.local",
        href: "https://jellyfin.home",
        iconUrl: "logo.png",
      },
    };

    const fakeNow = new Date("2023-07-01T00:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(fakeNow);
    await caller.create(input);
    vi.useRealTimers();

    const dbIntegration = await db.query.integrations.findFirst({
      with: {
        app: true,
      },
    });
    const dbSecret = await db.query.integrationSecrets.findFirst();
    expect(dbIntegration).toBeDefined();
    expect(dbIntegration!.name).toBe(input.name);
    expect(dbIntegration!.kind).toBe(input.kind);
    expect(dbIntegration!.url).toBe(input.url);
    expect(dbIntegration!.app!.name).toBe(input.app.name);
    expect(dbIntegration!.app!.pingUrl).toBe(input.app.pingUrl);
    expect(dbIntegration!.app!.href).toBe(input.app.href);
    expect(dbIntegration!.app!.iconUrl).toBe(input.app.iconUrl);

    expect(dbSecret!.integrationId).toBe(dbIntegration!.id);
    expect(dbSecret).toBeDefined();
    expect(dbSecret!.kind).toBe(input.secrets[0]!.kind);
    expect(dbSecret!.value).toMatch(/^[a-f0-9]+.[a-f0-9]+$/);
    expect(dbSecret!.updatedAt).toEqual(fakeNow);
  });

  test("with create integration access should create a new integration with existing linked app", async () => {
    const db = createDb();
    const appId = createId();
    await db.insert(apps).values({
      id: appId,
      name: "Existing Jellyfin",
      iconUrl: "logo.png",
    });

    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create"]),
    });
    const input = {
      name: "Jellyfin",
      kind: "jellyfin" as const,
      url: "http://jellyfin.local",
      secrets: [{ kind: "apiKey" as const, value: "1234567890" }],
      app: {
        id: appId,
      },
    };

    const fakeNow = new Date("2023-07-01T00:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(fakeNow);
    await caller.create(input);
    vi.useRealTimers();

    const dbIntegration = await db.query.integrations.findFirst();
    const dbSecret = await db.query.integrationSecrets.findFirst();
    expect(dbIntegration).toBeDefined();
    expect(dbIntegration!.name).toBe(input.name);
    expect(dbIntegration!.kind).toBe(input.kind);
    expect(dbIntegration!.url).toBe(input.url);
    expect(dbIntegration!.appId).toBe(appId);

    expect(dbSecret!.integrationId).toBe(dbIntegration!.id);
    expect(dbSecret).toBeDefined();
    expect(dbSecret!.kind).toBe(input.secrets[0]!.kind);
    expect(dbSecret!.value).toMatch(/^[a-f0-9]+.[a-f0-9]+$/);
    expect(dbSecret!.updatedAt).toEqual(fakeNow);
  });

  test("with a failed connection test should throw bad request with the test details and not create the integration", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create"]),
    });
    mockFailedConnectionTest();

    // Act
    const failure = await caller
      .create({
        name: "Jellyfin",
        kind: "jellyfin",
        url: "http://jellyfin.local",
        secrets: [{ kind: "apiKey", value: "1234567890" }],
      })
      .catch((error: unknown) => error);

    // Assert
    expect(failure).toMatchObject({ code: "BAD_REQUEST", message: "authorization" });
    // The error formatter passes flattened causes to the integration forms
    const { cause } = failure as TRPCError;
    expect(cause).toBeInstanceOf(FlattenError);
    expect((cause as FlattenError).flatten()).toMatchObject({ type: "authorization", data: { statusCode: 401 } });
    expect(await db.query.integrations.findFirst()).toBeUndefined();
  });

  test("with a failed connection test should only return the failure category to REST callers", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create"]),
      isOpenApiRequest: true,
    });
    mockFailedConnectionTest();

    // Act
    const failure = await caller
      .create({
        name: "Jellyfin",
        kind: "jellyfin",
        url: "http://jellyfin.local",
        secrets: [{ kind: "apiKey", value: "1234567890" }],
      })
      .catch((error: unknown) => error);

    // Assert
    expect(failure).toMatchObject({ code: "BAD_REQUEST", message: "authorization" });
    expect((failure as TRPCError).cause).toBeUndefined();
  });

  test("with a secret kind listed twice should throw bad request and not create the integration", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create"]),
    });

    // Act
    const actAsync = async () =>
      await caller.create({
        name: "Jellyfin",
        kind: "jellyfin",
        url: "http://jellyfin.local",
        secrets: [
          { kind: "apiKey", value: "1234567890" },
          { kind: "apiKey", value: "0987654321" },
        ],
        skipConnectionTest: true,
      });

    // Assert
    await expect(actAsync()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await db.query.integrations.findFirst()).toBeUndefined();
  });

  test("with skipConnectionTest should create the integration without testing the connection", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create"]),
    });

    // Act
    const result = await caller.create({
      name: "Jellyfin",
      kind: "jellyfin",
      url: "http://jellyfin.local",
      secrets: [{ kind: "apiKey", value: "1234567890" }],
      skipConnectionTest: true,
    });

    // Assert
    expect(testConnectionAsync).not.toHaveBeenCalled();
    const dbIntegration = await db.query.integrations.findFirst({ with: { secrets: true } });
    expect(dbIntegration?.id).toBe(result.integration.id);
    expect(dbIntegration?.secrets.map((secret) => secret.kind)).toEqual(["apiKey"]);
  });

  test("with skipConnectionTest should still require the secrets of the integration kind", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create"]),
    });

    // Act
    const actAsync = async () =>
      await caller.create({
        name: "Jellyfin",
        kind: "jellyfin",
        url: "http://jellyfin.local",
        secrets: [],
        skipConnectionTest: true,
      });

    // Assert
    await expect(actAsync()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await db.query.integrations.findFirst()).toBeUndefined();
  });

  test("with skipConnectionTest should reject extra secrets for a kind with auth modes like the connection test", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create"]),
    });
    // Tdarr accepts either no secret or exactly an API key
    const input = {
      name: "Tdarr",
      kind: "tdarr" as const,
      url: "http://tdarr.local",
      secrets: [
        { kind: "apiKey" as const, value: "1234567890" },
        { kind: "username" as const, value: "admin" },
      ],
    };
    const { testConnectionAsync: actualTestConnectionAsync } = await vi.importActual<typeof TestConnectionModule>(
      "../../integration/integration-test-connection",
    );
    vi.mocked(testConnectionAsync).mockImplementationOnce(actualTestConnectionAsync);

    // Act
    const skippedFailure = await caller.create({ ...input, skipConnectionTest: true }).catch((error: unknown) => error);
    const testedFailure = await caller.create(input).catch((error: unknown) => error);

    // Assert
    expect(skippedFailure).toMatchObject({
      code: "BAD_REQUEST",
      message: "Missing or invalid credentials for this integration",
    });
    expect(testedFailure).toMatchObject({
      code: "BAD_REQUEST",
      message: (skippedFailure as TRPCError).message,
    });
    expect(await db.query.integrations.findFirst()).toBeUndefined();
  });

  test.each([[[]], [[{ kind: "apiKey" as const, value: "1234567890" }]]])(
    "with skipConnectionTest should accept a secret set matching an auth mode exactly (%j)",
    async (secrets) => {
      // Arrange
      const db = createDb();
      const caller = integrationRouter.createCaller({
        db,
        deviceType: undefined,
        session: defaultSessionWithPermissions(["integration-create"]),
      });

      // Act
      await caller.create({
        name: "Tdarr",
        kind: "tdarr",
        url: "http://tdarr.local",
        secrets,
        skipConnectionTest: true,
      });

      // Assert
      expect(testConnectionAsync).not.toHaveBeenCalled();
      const dbIntegration = await db.query.integrations.findFirst({ with: { secrets: true } });
      expect(dbIntegration?.secrets.map((secret) => secret.kind)).toEqual(secrets.map((secret) => secret.kind));
    },
  );

  test("with an unknown linked app should throw app not found", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create"]),
    });

    // Act
    const actAsync = async () =>
      await caller.create({
        name: "Jellyfin",
        kind: "jellyfin",
        url: "http://jellyfin.local",
        secrets: [{ kind: "apiKey", value: "1234567890" }],
        app: { id: createId() },
      });

    // Assert
    await expect(actAsync()).rejects.toMatchObject({ code: "NOT_FOUND", message: "App not found" });
    expect(await db.query.integrations.findFirst()).toBeUndefined();
  });

  test("without create integration access should throw permission error", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-interact-all"]),
    });
    const input = {
      name: "Jellyfin",
      kind: "jellyfin" as const,
      url: "http://jellyfin.local",
      secrets: [{ kind: "apiKey" as const, value: "1234567890" }],
    };

    // Act
    const actAsync = async () => await caller.create(input);

    // Assert
    await expect(actAsync()).rejects.toThrow("Permission denied");
  });

  test("without create app access should throw permission error with new linked app", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-create"]),
    });
    const input = {
      name: "Jellyfin",
      kind: "jellyfin" as const,
      url: "http://jellyfin.local",
      secrets: [{ kind: "apiKey" as const, value: "1234567890" }],
      app: {
        name: "Jellyfin",
        description: null,
        href: "https://jellyfin.home",
        iconUrl: "logo.png",
        pingUrl: null,
      },
    };

    // Act
    const actAsync = async () => await caller.create(input);

    // Assert
    await expect(actAsync()).rejects.toThrow("Permission denied");
  });
});

describe("update should update an integration", () => {
  test("with full access should update an integration", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });

    const lastWeek = new Date("2023-06-24T00:00:00Z");
    const appId = createId();
    const integrationId = createId();
    const toInsert = {
      id: integrationId,
      name: "Pi Hole",
      kind: "piHole" as const,
      url: "http://hole.local",
    };

    await db.insert(apps).values({
      id: appId,
      name: "Previous",
      iconUrl: "logo.png",
    });
    await db.insert(integrations).values(toInsert);

    const usernameToInsert = {
      kind: "username" as const,
      value: encryptSecret("musterUser"),
      integrationId,
      updatedAt: lastWeek,
    };

    const passwordToInsert = {
      kind: "password" as const,
      value: encryptSecret("Password123!"),
      integrationId,
      updatedAt: lastWeek,
    };
    await db.insert(integrationSecrets).values([usernameToInsert, passwordToInsert]);

    const input = {
      id: integrationId,
      name: "Milky Way Pi Hole",
      kind: "piHole" as const,
      url: "http://hole.local/",
      secrets: [
        { kind: "username" as const, value: "newUser" },
        { kind: "password" as const, value: null },
        { kind: "apiKey" as const, value: "1234567890" },
      ],
      appId,
    };

    await expect(
      caller.update({ ...input, url: "http://milkyway.local", skipConnectionTest: true }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Only secrets already stored for the same integration URL can be kept",
    });
    expect(await db.query.integrations.findFirst()).toMatchObject({ url: toInsert.url });

    const fakeNow = new Date("2023-07-01T00:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(fakeNow);
    await caller.update(input);
    vi.useRealTimers();

    const dbIntegration = await db.query.integrations.findFirst();
    const dbSecrets = await db.query.integrationSecrets.findMany();

    expect(dbIntegration).toBeDefined();
    expect(dbIntegration!.name).toBe(input.name);
    expect(dbIntegration!.kind).toBe(input.kind);
    expect(dbIntegration!.url).toBe(input.url);
    expect(dbIntegration!.appId).toBe(appId);

    expect(dbSecrets.length).toBe(3);
    const username = expectToBeDefined(dbSecrets.find((secret) => secret.kind === "username"));
    const password = expectToBeDefined(dbSecrets.find((secret) => secret.kind === "password"));
    const apiKey = expectToBeDefined(dbSecrets.find((secret) => secret.kind === "apiKey"));
    expect(username.value).toMatch(/^[a-f0-9]+.[a-f0-9]+$/);
    expect(password.value).toMatch(/^[a-f0-9]+.[a-f0-9]+$/);
    expect(apiKey.value).toMatch(/^[a-f0-9]+.[a-f0-9]+$/);
    expect(username.updatedAt).toEqual(fakeNow);
    expect(password.updatedAt).toEqual(lastWeek);
    expect(apiKey.updatedAt).toEqual(fakeNow);
    expect(username.value).not.toEqual(usernameToInsert.value);
    expect(password.value).toEqual(passwordToInsert.value);
    expect(apiKey.value).not.toEqual(input.secrets[2]!.value);
  });

  test("with a failed connection test should throw bad request and keep the integration unchanged", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });
    const integrationId = createId();
    await db
      .insert(integrations)
      .values({ id: integrationId, name: "Sonarr", kind: "sonarr", url: "http://sonarr.local" });
    mockFailedConnectionTest();

    // Act
    const actAsync = async () =>
      await caller.update({
        id: integrationId,
        name: "Renamed Sonarr",
        url: "http://sonarr.local",
        secrets: [{ kind: "apiKey", value: "1234567890" }],
        appId: null,
      });

    // Assert
    await expect(actAsync()).rejects.toMatchObject({ code: "BAD_REQUEST", message: "authorization" });
    const dbIntegration = await db.query.integrations.findFirst({ with: { secrets: true } });
    expect(dbIntegration?.name).toBe("Sonarr");
    expect(dbIntegration?.secrets).toEqual([]);
  });

  test("a concurrent URL and secret change cannot be overwritten by an older update", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });
    const id = createId();
    const original = { id, name: "Sonarr", url: "http://sonarr.local" };
    await db.insert(integrations).values({ ...original, kind: "sonarr" });
    await db.insert(integrationSecrets).values({ integrationId: id, kind: "apiKey", value: encryptSecret("old") });
    const newUrl = "http://new-sonarr.local";
    vi.mocked(testConnectionAsync).mockImplementationOnce(async () => {
      await caller.update({
        ...original,
        url: newUrl,
        secrets: [{ kind: "apiKey", value: "new" }],
        appId: null,
        skipConnectionTest: true,
      });
      return { success: true };
    });

    await expect(
      caller.update({ ...original, secrets: [{ kind: "apiKey", value: null }], appId: null }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.query.integrations.findFirst()).toMatchObject({ url: newUrl });
  });

  test("with skipConnectionTest should reject secrets that leave the integration incomplete", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });
    const integrationId = createId();
    await db
      .insert(integrations)
      .values({ id: integrationId, name: "Sonarr", kind: "sonarr", url: "http://sonarr.local" });
    await db.insert(integrationSecrets).values({ kind: "apiKey", value: encryptSecret("1234567890"), integrationId });

    // Act
    const keepAsync = async () =>
      await caller.update({
        id: integrationId,
        name: "Sonarr",
        url: "http://sonarr.local",
        secrets: [{ kind: "apiKey", value: null }],
        appId: null,
        skipConnectionTest: true,
      });
    const removeAsync = async () =>
      await caller.update({
        id: integrationId,
        name: "Sonarr",
        url: "http://sonarr.local",
        secrets: [],
        appId: null,
        skipConnectionTest: true,
      });

    // Assert
    await expect(keepAsync()).resolves.toBeUndefined();
    await expect(removeAsync()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(testConnectionAsync).not.toHaveBeenCalled();
    const dbSecrets = await db.query.integrationSecrets.findMany();
    expect(dbSecrets.map((secret) => secret.kind)).toEqual(["apiKey"]);
  });

  test("with a connection test should reject secrets that leave the integration incomplete", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });
    const integrationId = createId();
    await db
      .insert(integrations)
      .values({ id: integrationId, name: "Sonarr", kind: "sonarr", url: "http://sonarr.local" });
    await db.insert(integrationSecrets).values({ kind: "apiKey", value: encryptSecret("1234567890"), integrationId });
    const { testConnectionAsync: actualTestConnectionAsync } = await vi.importActual<typeof TestConnectionModule>(
      "../../integration/integration-test-connection",
    );
    vi.mocked(testConnectionAsync).mockImplementationOnce(actualTestConnectionAsync);

    // Act
    const actAsync = async () =>
      await caller.update({
        id: integrationId,
        name: "Sonarr",
        url: "http://sonarr.local",
        secrets: [],
        appId: null,
      });

    // Assert
    await expect(actAsync()).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Missing or invalid credentials for this integration",
    });
    const dbSecrets = await db.query.integrationSecrets.findMany();
    expect(dbSecrets.map((secret) => secret.kind)).toEqual(["apiKey"]);
  });

  test("with an empty secret value should throw bad request and keep the stored secret", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });
    const integrationId = createId();
    await db
      .insert(integrations)
      .values({ id: integrationId, name: "Sonarr", kind: "sonarr", url: "http://sonarr.local" });
    const storedValue = encryptSecret("1234567890");
    await db.insert(integrationSecrets).values({ kind: "apiKey", value: storedValue, integrationId });

    // Act
    const actAsync = async () =>
      await caller.update({
        id: integrationId,
        name: "Sonarr",
        url: "http://sonarr.local",
        secrets: [{ kind: "apiKey", value: "" }],
        appId: null,
        skipConnectionTest: true,
      });

    // Assert
    await expect(actAsync()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await db.query.integrationSecrets.findFirst())?.value).toBe(storedValue);
  });

  test("with a non http url should throw bad request", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });
    const integrationId = createId();
    await db
      .insert(integrations)
      .values({ id: integrationId, name: "Sonarr", kind: "sonarr", url: "http://sonarr.local" });

    // Act
    const actAsync = async () =>
      await caller.update({
        id: integrationId,
        name: "Sonarr",
        url: "javascript:alert(1)",
        secrets: [],
        appId: null,
      });

    // Assert
    await expect(actAsync()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await db.query.integrations.findFirst())?.url).toBe("http://sonarr.local");
  });

  test("with full access should throw an error if the integration does not exist", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });

    const actAsync = async () =>
      await caller.update({
        id: createId(),
        name: "Pi Hole",
        url: "http://hole.local",
        secrets: [],
        appId: null,
      });
    await expect(actAsync()).rejects.toThrow("Integration not found");
  });

  test("without full access should throw permission error", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-interact-all"]),
    });

    // Act
    const actAsync = async () =>
      await caller.update({
        id: createId(),
        name: "Pi Hole",
        url: "http://hole.local",
        secrets: [],
        appId: null,
      });

    // Assert
    await expect(actAsync()).rejects.toThrow("Integration not found");
  });
});

describe("delete should delete an integration", () => {
  test("with full access should delete an integration", async () => {
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });

    const integrationId = createId();
    await db.insert(integrations).values({
      id: integrationId,
      name: "Home assistant",
      kind: "homeAssistant",
      url: "http://homeassist.local",
    });

    await db.insert(integrationSecrets).values([
      {
        kind: "username",
        value: encryptSecret("example"),
        integrationId,
        updatedAt: new Date(),
      },
    ]);

    await caller.delete({ id: integrationId });

    const dbIntegration = await db.query.integrations.findFirst();
    expect(dbIntegration).toBeUndefined();
    const dbSecrets = await db.query.integrationSecrets.findMany();
    expect(dbSecrets.length).toBe(0);
  });

  test("without full access should throw permission error", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-interact-all"]),
    });

    // Act
    const actAsync = async () => await caller.delete({ id: createId() });

    // Assert
    await expect(actAsync()).rejects.toThrow("Integration not found");
  });
});

describe("saveUserIntegrationPermissions should save user integration permissions", () => {
  test("should reject unknown users without replacing existing permissions", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });
    const userId = createId();
    await db.insert(users).values({ id: userId });
    const integrationId = createId();
    await db
      .insert(integrations)
      .values({ id: integrationId, name: "Sonarr", kind: "sonarr", url: "http://sonarr.local" });
    await db.insert(integrationUserPermissions).values({ userId, integrationId, permission: "use" });

    // Act
    const actAsync = async () =>
      await caller.saveUserIntegrationPermissions({
        entityId: integrationId,
        permissions: [{ principalId: createId(), permission: "full" }],
      });

    // Assert
    await expect(actAsync()).rejects.toMatchObject({ code: "NOT_FOUND", message: "User not found" });
    expect(await db.query.integrationUserPermissions.findMany()).toEqual([
      { userId, integrationId, permission: "use" },
    ]);
  });

  test("should reject a user listed more than once", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });
    const userId = createId();
    await db.insert(users).values({ id: userId });
    const integrationId = createId();
    await db
      .insert(integrations)
      .values({ id: integrationId, name: "Sonarr", kind: "sonarr", url: "http://sonarr.local" });

    // Act
    const actAsync = async () =>
      await caller.saveUserIntegrationPermissions({
        entityId: integrationId,
        permissions: [
          { principalId: userId, permission: "use" },
          { principalId: userId, permission: "full" },
        ],
      });

    // Assert
    await expect(actAsync()).rejects.toMatchObject({ code: "BAD_REQUEST", message: "Principal IDs must be unique" });
  });
});

describe("saveGroupIntegrationPermissions should save group integration permissions", () => {
  test("should reject unknown groups", async () => {
    // Arrange
    const db = createDb();
    const caller = integrationRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSessionWithPermissions(["integration-full-all"]),
    });
    const integrationId = createId();
    await db
      .insert(integrations)
      .values({ id: integrationId, name: "Sonarr", kind: "sonarr", url: "http://sonarr.local" });

    // Act
    const actAsync = async () =>
      await caller.saveGroupIntegrationPermissions({
        entityId: integrationId,
        permissions: [{ principalId: createId(), permission: "use" }],
      });

    // Assert
    await expect(actAsync()).rejects.toMatchObject({ code: "NOT_FOUND", message: "Group not found" });
    expect(await db.query.integrationGroupPermissions.findMany()).toEqual([]);
  });
});
