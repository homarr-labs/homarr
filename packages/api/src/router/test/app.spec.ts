/* eslint-disable @typescript-eslint/no-non-null-assertion */
import { describe, expect, test, vi } from "vitest";

import type { Session } from "@homarr/auth";
import { createId } from "@homarr/common";
import { apps } from "@homarr/db/schema";
import { createDb } from "@homarr/db/test";
import type { GroupPermissionKey } from "@homarr/definitions";
import type * as IconsModule from "@homarr/icons";

import { appRouter } from "../app";
import * as appAccessControl from "../app/app-access-control";

// Mock the auth module to return an empty session
vi.mock("@homarr/auth", () => ({ auth: () => ({}) as Session }));

const { fetchWebsiteMetadataAsyncMock } = vi.hoisted(() => ({
  fetchWebsiteMetadataAsyncMock: vi.fn(),
}));

// getIconForName keeps its real implementation, so only the network-dependent part is mocked
vi.mock("@homarr/icons", async (importOriginal) => ({
  ...(await importOriginal<typeof IconsModule>()),
  fetchWebsiteMetadataAsync: fetchWebsiteMetadataAsyncMock,
}));

const createFakeAccessControl = (canAccess: boolean) =>
  vi.fn(
    class {
      canUserSeeAppAsync = async (_: string) => await Promise.resolve(canAccess);
      canUserSeeAppsAsync = async (_: string[]) => await Promise.resolve(canAccess);
    } as unknown as typeof appAccessControl.AppAccessControl,
  );

const createDefaultSession = (permissions: GroupPermissionKey[] = []): Session => ({
  user: { id: createId(), permissions, colorScheme: "light" },
  expires: new Date().toISOString(),
});

describe("all should return all apps", () => {
  test("should return all apps with session", async () => {
    // Arrange
    const db = createDb();
    const caller = appRouter.createCaller({
      db,
      deviceType: undefined,
      session: createDefaultSession(["app-modify-all"]),
    });

    await db.insert(apps).values([
      {
        id: "2",
        name: "Mantine",
        description: "React components and hooks library",
        iconUrl: "https://mantine.dev/favicon.svg",
        href: "https://mantine.dev",
      },
      {
        id: "1",
        name: "Tabler Icons",
        iconUrl: "https://tabler.io/favicon.ico",
      },
    ]);

    const result = await caller.all();
    expect(result.length).toBe(2);
    expect(result[0]!.id).toBe("2");
    expect(result[1]!.id).toBe("1");
    expect(result[0]!.href).toBeDefined();
    expect(result[0]!.description).toBeDefined();
    expect(result[1]!.href).toBeNull();
    expect(result[1]!.description).toBeNull();
  });
  test("should throw UNAUTHORIZED if the user is not authenticated", async () => {
    // Arrange
    const caller = appRouter.createCaller({
      db: createDb(),
      deviceType: undefined,
      session: null,
    });

    // Act
    const actAsync = async () => await caller.all();

    // Assert
    await expect(actAsync()).rejects.toThrow("UNAUTHORIZED");
  });
  test("should throw FORBIDDEN without app-modify-all permission", async () => {
    // Arrange
    const caller = appRouter.createCaller({
      db: createDb(),
      deviceType: undefined,
      session: createDefaultSession(),
    });

    // Act
    const actAsync = async () => await caller.all();

    // Assert
    await expect(actAsync()).rejects.toThrow("Permission denied");
  });
});

describe("app name search", () => {
  const createSearchCallerAsync = async (names: string[]) => {
    const db = createDb();
    await db.insert(apps).values(names.map((name) => ({ id: createId(), name, iconUrl: "/logo/homarr.svg" })));
    return appRouter.createCaller({
      db,
      deviceType: undefined,
      session: createDefaultSession(["app-modify-all"]),
    });
  };

  test("matches case before ordering, counting and limiting results", async () => {
    const caller = await createSearchCallerAsync([
      "Repro Grafana",
      "Repro Überwachung",
      "Repro Ærø Wiki",
      "Second überwachung",
      "lowercase",
    ]);

    await expect(caller.search({ query: "gRaFaNa" })).resolves.toMatchObject([{ name: "Repro Grafana" }]);
    await expect(caller.search({ query: "ærø" })).resolves.toMatchObject([{ name: "Repro Ærø Wiki" }]);
    await expect(caller.search({ query: "überwachung", limit: 1 })).resolves.toMatchObject([
      { name: "Repro Überwachung" },
    ]);
    await expect(caller.search({ query: "lowercase" })).resolves.toMatchObject([{ name: "lowercase" }]);
    await expect(caller.search({ query: " Grafana " })).resolves.toEqual([]);
    await expect(caller.getPaginated({ search: "  üBerwachung ", page: 2, pageSize: 1 })).resolves.toMatchObject({
      totalCount: 2,
      items: [{ name: "Second überwachung" }],
    });
    await expect(caller.getPaginated({ search: "", pageSize: 1 })).resolves.toMatchObject({ totalCount: 5 });
  });

  test("preserves LIKE wildcards and treats glob syntax literally in non-ASCII queries", async () => {
    const caller = await createSearchCallerAsync(["Ærø [*?]", "Ærø *", "Ærø [other]"]);

    await expect(caller.search({ query: "æ_ø%[*?]" })).resolves.toMatchObject([{ name: "Ærø [*?]" }]);
  });

  test.each(["ßẞ", "Σσς", "KkK", "Ssſ", "ÅåÅ", "Ǆǅǆ"])(
    "matches every case variant of %s in both directions",
    async (group) => {
      const names = Array.from(group);
      const caller = await createSearchCallerAsync(names);

      for (const query of names) {
        const matches = await caller.search({ query });
        expect(matches.map((app) => app.name).toSorted()).toEqual(names.toSorted());
      }
    },
  );

  test("does not expand characters into several letters or apply Turkic case mappings", async () => {
    const caller = await createSearchCallerAsync(["Straße", "Status", "STRASSE", "I", "ı"]);

    await expect(caller.search({ query: "ß" })).resolves.toMatchObject([{ name: "Straße" }]);
    await expect(caller.search({ query: "ı" })).resolves.toMatchObject([{ name: "ı" }]);
  });
});

describe("getPaginated should return apps to authenticated users", () => {
  test("should throw UNAUTHORIZED without a session", async () => {
    const caller = appRouter.createCaller({
      db: createDb(),
      deviceType: undefined,
      session: null,
    });

    await expect(caller.getPaginated({ page: 1, pageSize: 10 })).rejects.toThrow("UNAUTHORIZED");
  });

  test("should return apps with app-modify-all permission", async () => {
    const db = createDb();
    const caller = appRouter.createCaller({
      db,
      deviceType: undefined,
      session: createDefaultSession(["app-modify-all"]),
    });
    await db.insert(apps).values({ id: "1", name: "Homarr", iconUrl: "https://homarr.dev/icon.svg" });

    await expect(caller.getPaginated({ page: 1, pageSize: 10 })).resolves.toMatchObject({
      totalCount: 1,
      items: [{ id: "1" }],
    });
  });

  test("should throw FORBIDDEN without app-modify-all permission", async () => {
    const caller = appRouter.createCaller({
      db: createDb(),
      deviceType: undefined,
      session: createDefaultSession(),
    });

    await expect(caller.getPaginated({ page: 1, pageSize: 10 })).rejects.toThrow("Permission denied");
  });
});

describe("search should require app-modify-all or board-modify-all permission", () => {
  test("should throw FORBIDDEN without app-modify-all or board-modify-all permission", async () => {
    const caller = appRouter.createCaller({
      db: createDb(),
      deviceType: undefined,
      session: createDefaultSession(),
    });

    await expect(caller.search({ query: "Homarr" })).rejects.toThrow("Permission denied");
  });

  test("should return apps with board-modify-all permission", async () => {
    const db = createDb();
    const caller = appRouter.createCaller({
      db,
      deviceType: undefined,
      session: createDefaultSession(["board-modify-all"]),
    });
    await db.insert(apps).values({ id: "1", name: "Homarr", iconUrl: "https://homarr.dev/icon.svg" });

    const result = await caller.search({ query: "Homarr" });

    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("1");
  });
});

describe("byId should return an app by id", () => {
  test("should return an app by id when canUserSeeAppAsync returns true", async () => {
    // Arrange
    const db = createDb();
    const caller = appRouter.createCaller({
      db,
      deviceType: undefined,
      session: null,
    });
    vi.spyOn(appAccessControl, "AppAccessControl").mockImplementation(createFakeAccessControl(true));

    await db.insert(apps).values([
      {
        id: "2",
        name: "Mantine",
        description: "React components and hooks library",
        iconUrl: "https://mantine.dev/favicon.svg",
        href: "https://mantine.dev",
      },
      {
        id: "1",
        name: "Tabler Icons",
        iconUrl: "https://tabler.io/favicon.ico",
      },
    ]);

    // Act
    const result = await caller.byId({ id: "2" });

    // Assert
    expect(result.name).toBe("Mantine");
  });

  test("should throw NOT_FOUND error when canUserSeeAppAsync returns false", async () => {
    // Arrange
    const db = createDb();
    const caller = appRouter.createCaller({
      db,
      deviceType: undefined,
      session: null,
    });
    await db.insert(apps).values([
      {
        id: "2",
        name: "Mantine",
        description: "React components and hooks library",
        iconUrl: "https://mantine.dev/favicon.svg",
        href: "https://mantine.dev",
      },
    ]);
    vi.spyOn(appAccessControl, "AppAccessControl").mockImplementation(createFakeAccessControl(false));

    // Act
    const actAsync = async () => await caller.byId({ id: "2" });

    // Assert
    await expect(actAsync()).rejects.toThrow("App not found");
  });

  test("should throw an error if the app does not exist", async () => {
    // Arrange
    const db = createDb();
    const caller = appRouter.createCaller({
      db,
      deviceType: undefined,
      session: null,
    });

    // Act
    const actAsync = async () => await caller.byId({ id: "2" });

    // Assert
    await expect(actAsync()).rejects.toThrow("App not found");
  });
});

describe("create should create a new app with all arguments", () => {
  test("should create a new app", async () => {
    // Arrange
    const db = createDb();
    const caller = appRouter.createCaller({
      db,
      deviceType: undefined,
      session: createDefaultSession(["app-create"]),
    });
    const input = {
      name: "Mantine",
      description: "React components and hooks library",
      iconUrl: "https://mantine.dev/favicon.svg",
      href: "https://mantine.dev",
      pingUrl: "https://mantine.dev/a",
    };

    // Act
    await caller.create(input);

    // Assert
    const dbApp = await db.query.apps.findFirst();
    expect(dbApp).toBeDefined();
    expect(dbApp!.name).toBe(input.name);
    expect(dbApp!.description).toBe(input.description);
    expect(dbApp!.iconUrl).toBe(input.iconUrl);
    expect(dbApp!.href).toBe(input.href);
    expect(dbApp!.pingUrl).toBe(input.pingUrl);
  });

  test("should create a new app only with required arguments", async () => {
    // Arrange
    const db = createDb();
    const caller = appRouter.createCaller({
      db,
      deviceType: undefined,
      session: createDefaultSession(["app-create"]),
    });
    const input = {
      name: "Mantine",
      description: null,
      iconUrl: "https://mantine.dev/favicon.svg",
      href: null,
      pingUrl: "",
    };

    // Act
    await caller.create(input);

    // Assert
    const dbApp = await db.query.apps.findFirst();
    expect(dbApp).toBeDefined();
    expect(dbApp!.name).toBe(input.name);
    expect(dbApp!.description).toBe(input.description);
    expect(dbApp!.iconUrl).toBe(input.iconUrl);
    expect(dbApp!.href).toBe(input.href);
    expect(dbApp!.pingUrl).toBe(null);
  });
});

describe("update should update an app", () => {
  test("should update an app", async () => {
    // Arrange
    const db = createDb();
    const caller = appRouter.createCaller({
      db,
      deviceType: undefined,
      session: createDefaultSession(["app-modify-all"]),
    });

    const appId = createId();
    const toInsert = {
      id: appId,
      name: "Mantine",
      iconUrl: "https://mantine.dev/favicon.svg",
    };

    await db.insert(apps).values(toInsert);

    const input = {
      id: appId,
      name: "Mantine2",
      description: "React components and hooks library",
      iconUrl: "https://mantine.dev/favicon.svg2",
      href: "https://mantine.dev",
      pingUrl: "https://mantine.dev/a",
    };

    // Act
    await caller.update(input);

    // Assert
    const dbApp = await db.query.apps.findFirst();

    expect(dbApp).toBeDefined();
    expect(dbApp!.name).toBe(input.name);
    expect(dbApp!.description).toBe(input.description);
    expect(dbApp!.iconUrl).toBe(input.iconUrl);
    expect(dbApp!.href).toBe(input.href);
  });

  test("should throw an error if the app does not exist", async () => {
    // Arrange
    const db = createDb();
    const caller = appRouter.createCaller({
      db,
      deviceType: undefined,
      session: createDefaultSession(["app-modify-all"]),
    });

    // Act
    const actAsync = async () =>
      await caller.update({
        id: createId(),
        name: "Mantine",
        iconUrl: "https://mantine.dev/favicon.svg",
        description: null,
        href: null,
        pingUrl: "",
      });

    // Assert
    await expect(actAsync()).rejects.toThrow("App not found");
  });
});

describe("delete should delete an app", () => {
  test("should delete an app", async () => {
    // Arrange
    const db = createDb();
    const caller = appRouter.createCaller({
      db,
      deviceType: undefined,
      session: createDefaultSession(["app-full-all"]),
    });

    const appId = createId();
    await db.insert(apps).values({
      id: appId,
      name: "Mantine",
      iconUrl: "https://mantine.dev/favicon.svg",
    });

    // Act
    await caller.delete({ id: appId });

    // Assert
    const dbApp = await db.query.apps.findFirst();
    expect(dbApp).toBeUndefined();
  });
});

describe("detectMetadata", () => {
  test("refuses a user who may not create apps without detecting anything", async () => {
    // Arrange
    const caller = appRouter.createCaller({ db: createDb(), deviceType: undefined, session: createDefaultSession([]) });

    // Act & Assert
    await expect(caller.detectMetadata({ href: "https://app.example.com" })).rejects.toThrow("Permission denied");
    expect(fetchWebsiteMetadataAsyncMock).not.toHaveBeenCalled();
  });

  test("returns the detected icon URL without registering a server-side fetch", async () => {
    // Arrange
    fetchWebsiteMetadataAsyncMock.mockResolvedValueOnce({
      title: "Example App",
      iconUrl: "https://app.example.com/favicon.ico",
    });
    const caller = appRouter.createCaller({
      db: createDb(),
      deviceType: undefined,
      session: createDefaultSession(["app-create"]),
    });

    // Act
    const result = await caller.detectMetadata({ href: "https://app.example.com" });

    // Assert
    expect(result).toEqual({ name: "Example App", iconUrl: "https://app.example.com/favicon.ico" });
  });

  test("leaves page-declared LAN icon requests to the browser", async () => {
    // Arrange
    fetchWebsiteMetadataAsyncMock.mockResolvedValueOnce({
      title: "Example App",
      iconUrl: "http://192.168.1.10/private",
    });
    const caller = appRouter.createCaller({
      db: createDb(),
      deviceType: undefined,
      session: createDefaultSession(["app-create"]),
    });

    // Act
    const result = await caller.detectMetadata({ href: "https://app.example.com" });

    // Assert
    expect(result).toEqual({ name: "Example App", iconUrl: "http://192.168.1.10/private" });
  });

  test("uses the hostname when no title was detected", async () => {
    // Arrange
    fetchWebsiteMetadataAsyncMock.mockResolvedValueOnce({ title: null, iconUrl: null });
    const caller = appRouter.createCaller({
      db: createDb(),
      deviceType: undefined,
      session: createDefaultSession(["app-create"]),
    });

    // Act
    const result = await caller.detectMetadata({ href: "https://app.example.com" });

    // Assert
    expect(result.name).toBe("app.example.com");
  });
});
