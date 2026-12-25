import { describe, expect, it, test, vi } from "vitest";

import type { Session } from "@homarr/auth";
import { createId } from "@homarr/common";
import type { Database } from "@homarr/db";
import { eq } from "@homarr/db";
import { accounts, apiKeys, groupMembers, groups, invites, onboarding, sessions, users } from "@homarr/db/schema";
import { createDb } from "@homarr/db/test";
import type { GroupPermissionKey, OnboardingStep } from "@homarr/definitions";

import { claimOnboardingAsync } from "../../onboarding-claim";
import { userRouter } from "../user";

const defaultOwnerId = createId();
const createSession = (permissions: GroupPermissionKey[]) =>
  ({
    user: {
      id: defaultOwnerId,
      permissions,
      colorScheme: "light",
    },
    expires: new Date().toISOString(),
  }) satisfies Session;
const defaultSession = createSession([]);

// Mock the auth module to return an empty session
vi.mock("@homarr/auth", async () => {
  const mod = await import("@homarr/auth/security");
  return { ...mod, auth: () => ({}) as Session };
});

// Mock the env module to return the credentials provider
vi.mock("@homarr/auth/env", () => {
  return {
    env: {
      AUTH_PROVIDERS: ["credentials"],
    },
  };
});

describe("initUser should initialize the first user", () => {
  it("should create a user if none exists", async () => {
    const db = createDb();
    const onboardingClaimToken = await createOnboardingStepAsync(db, "user");
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: null,
      onboardingClaimToken,
    });

    await caller.initUser({
      username: "test",
      password: "123ABCdef+/-",
      confirmPassword: "123ABCdef+/-",
    });

    const user = await db.query.users.findFirst({
      columns: {
        id: true,
      },
    });

    expect(user).toBeDefined();
  });

  it("should not create a user if the password and confirmPassword do not match", async () => {
    const db = createDb();
    const onboardingClaimToken = await createOnboardingStepAsync(db, "user");
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: null,
      onboardingClaimToken,
    });

    const actAsync = async () =>
      await caller.initUser({
        username: "test",
        password: "123ABCdef+/-",
        confirmPassword: "456ABCdef+/-",
      });

    await expect(actAsync()).rejects.toThrow("passwordsDoNotMatch");
  });

  it.each([["aB2%"], ["short"]])("should reject passwords shorter than 8 characters for '%s'", async (password) => {
    const db = createDb();
    const onboardingClaimToken = await createOnboardingStepAsync(db, "user");
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: null,
      onboardingClaimToken,
    });

    const actAsync = async () =>
      await caller.initUser({
        username: "test",
        password,
        confirmPassword: password,
      });

    await expect(actAsync()).rejects.toThrow();
  });

  it("should accept passwords without complexity requirements", async () => {
    const db = createDb();
    const onboardingClaimToken = await createOnboardingStepAsync(db, "user");
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: null,
      onboardingClaimToken,
    });

    await caller.initUser({
      username: "test",
      password: "abc123DEF",
      confirmPassword: "abc123DEF",
    });

    const user = await db.query.users.findFirst({
      columns: {
        id: true,
      },
    });

    expect(user).toBeDefined();
  });

  it("should accept passwords with special characters like LoveHomarr<3", async () => {
    const db = createDb();
    const onboardingClaimToken = await createOnboardingStepAsync(db, "user");
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: null,
      onboardingClaimToken,
    });

    await caller.initUser({
      username: "test",
      password: "LoveHomarr<3",
      confirmPassword: "LoveHomarr<3",
    });

    const user = await db.query.users.findFirst({
      columns: {
        id: true,
      },
    });

    expect(user).toBeDefined();
  });
});

describe("register should create a user with valid invitation", () => {
  test("register should create a user with valid invitation", async () => {
    // Arrange
    const db = createDb();
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: null,
    });

    const userId = createId();
    const inviteId = createId();
    const inviteToken = "123";
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2024, 0, 3));

    await db.insert(users).values({
      id: userId,
    });
    await db.insert(invites).values({
      id: inviteId,
      token: inviteToken,
      creatorId: userId,
      expirationDate: new Date(2024, 0, 5),
    });

    // Act
    await caller.register({
      inviteId,
      token: inviteToken,
      username: "test",
      password: "123ABCdef+/-",
      confirmPassword: "123ABCdef+/-",
    });

    // Assert
    const user = await db.query.users.findMany({
      columns: {
        name: true,
      },
    });
    const invite = await db.query.invites.findMany({
      columns: {
        id: true,
      },
    });

    expect(user).toHaveLength(2);
    expect(invite).toHaveLength(0);
  });

  test.each([
    [{ token: "fakeToken" }, new Date(2024, 0, 3)],
    [{ inviteId: "fakeInviteId" }, new Date(2024, 0, 3)],
    [{}, new Date(2024, 0, 5, 0, 0, 1)],
  ])(
    "register should throw an error with input %s and date %s if the invitation is invalid",
    async (partialInput, systemTime) => {
      // Arrange
      const db = createDb();
      const caller = userRouter.createCaller({
        db,
        deviceType: undefined,
        session: null,
      });

      const userId = createId();
      const inviteId = createId();
      const inviteToken = "123";
      vi.useFakeTimers();
      vi.setSystemTime(systemTime);

      await db.insert(users).values({
        id: userId,
      });
      await db.insert(invites).values({
        id: inviteId,
        token: inviteToken,
        creatorId: userId,
        expirationDate: new Date(2024, 0, 5),
      });

      // Act
      const actAsync = async () =>
        await caller.register({
          inviteId,
          token: inviteToken,
          username: "test",
          password: "123ABCdef+/-",
          confirmPassword: "123ABCdef+/-",
          ...partialInput,
        });

      // Assert
      await expect(actAsync()).rejects.toThrow("Invalid invite");
    },
  );
});

describe("editProfile shoud update user", () => {
  test("editProfile should update users and not update emailVerified when email not dirty", async () => {
    // arrange
    const db = createDb();
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });

    const emailVerified = new Date(2024, 0, 5);

    await db.insert(users).values({
      id: defaultOwnerId,
      name: "TEST 1",
      email: "abc@gmail.com",
      emailVerified,
    });

    // act
    await caller.editProfile({
      id: defaultOwnerId,
      name: "ABC",
      email: "",
    });

    // assert
    const user = await db.select().from(users).where(eq(users.id, defaultOwnerId));

    expect(user).toHaveLength(1);
    expect(user[0]).containSubset({
      id: defaultOwnerId,
      name: "abc",
      email: "abc@gmail.com",
      emailVerified,
    });
  });

  test("editProfile should update users and update emailVerified when email dirty", async () => {
    // arrange
    const db = createDb();
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });

    await db.insert(users).values({
      id: defaultOwnerId,
      name: "TEST 1",
      email: "abc@gmail.com",
      emailVerified: new Date(2024, 0, 5),
    });

    // act
    await caller.editProfile({
      id: defaultOwnerId,
      name: "ABC",
      email: "myNewEmail@gmail.com",
    });

    // assert
    const user = await db.select().from(users).where(eq(users.id, defaultOwnerId));

    expect(user).toHaveLength(1);
    expect(user[0]).containSubset({
      id: defaultOwnerId,
      name: "abc",
      email: "myNewEmail@gmail.com",
      emailVerified: null,
    });
  });
});

describe("getSignInInformation should return safe authentication details", () => {
  test.each(["oidc", "credentials"] as const)(
    "a user with primary provider %s can read their OIDC details",
    async (provider) => {
      const db = createDb();
      const caller = userRouter.createCaller({
        db,
        deviceType: undefined,
        session: defaultSession,
      });
      const groupId = createId();

      await db.insert(users).values({
        id: defaultOwnerId,
        name: "owner",
        email: "owner@example.com",
        provider,
      });
      await db.insert(accounts).values({
        userId: defaultOwnerId,
        type: "oidc",
        provider: "oidc",
        providerAccountId: "oidc-subject",
        id_token: "secret-id-token",
        access_token: "secret-access-token",
        refresh_token: "secret-refresh-token",
      });
      await db.insert(groups).values({ id: groupId, name: "admins", position: 0 });
      await db.insert(groupMembers).values({ groupId, userId: defaultOwnerId });

      const result = await caller.getSignInInformation({ userId: defaultOwnerId });

      expect(result).toEqual({
        provider: "oidc",
        email: "owner@example.com",
        subject: "oidc-subject",
        homarrGroups: [{ id: groupId, name: "admins" }],
      });
      expect(JSON.stringify(result)).not.toContain("secret-");
    },
  );

  test("a non-admin cannot read another user's sign-in information", async () => {
    const db = createDb();
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });
    const otherUserId = createId();

    await db.insert(users).values([
      { id: defaultOwnerId, name: "owner" },
      { id: otherUserId, name: "other", email: "other@example.com", provider: "oidc" },
    ]);

    await expect(caller.getSignInInformation({ userId: otherUserId })).rejects.toThrow(
      "You are not allowed to view other users details",
    );
  });

  test("an admin can read another user's sign-in information", async () => {
    const db = createDb();
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: createSession(["admin"]),
    });
    const otherUserId = createId();

    await db.insert(users).values([
      { id: defaultOwnerId, name: "admin" },
      { id: otherUserId, name: "other", email: "other@example.com", provider: "ldap" },
    ]);
    await db.insert(accounts).values({
      userId: otherUserId,
      type: "oauth",
      provider: "unrelated",
      providerAccountId: "unrelated-subject",
    });

    const result = await caller.getSignInInformation({ userId: otherUserId });

    expect(result).toEqual({
      provider: "ldap",
      email: "other@example.com",
      subject: null,
      homarrGroups: [],
    });
  });
});

describe("delete should delete user", () => {
  test("delete should delete user", async () => {
    const db = createDb();
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });

    const initialUsers = [
      {
        id: createId(),
        name: "User 1",
      },
      {
        id: defaultOwnerId,
        name: "User 2",
      },
      {
        id: createId(),
        name: "User 3",
      },
    ];

    await db.insert(users).values(initialUsers);

    await caller.delete({ userId: defaultOwnerId });

    const usersInDb = await db.select().from(users);
    expect(usersInDb).toHaveLength(2);
    expect(usersInDb[0]).containSubset(initialUsers[0]);
    expect(usersInDb[1]).containSubset(initialUsers[2]);
  });
});

describe("changeEnableRightClickOnWidgets should toggle the right-click preference", () => {
  test("non-admin can toggle their own preference", async () => {
    const db = createDb();
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });

    await db.insert(users).values({
      id: defaultOwnerId,
      name: "owner",
    });

    await caller.changeEnableRightClickOnWidgets({ id: defaultOwnerId, enableRightClickOnWidgets: false });

    const updated = await db.query.users.findFirst({
      where: eq(users.id, defaultOwnerId),
      columns: { enableRightClickOnWidgets: true },
    });
    expect(updated?.enableRightClickOnWidgets).toBe(false);

    await caller.changeEnableRightClickOnWidgets({ id: defaultOwnerId, enableRightClickOnWidgets: true });

    const restored = await db.query.users.findFirst({
      where: eq(users.id, defaultOwnerId),
      columns: { enableRightClickOnWidgets: true },
    });
    expect(restored?.enableRightClickOnWidgets).toBe(true);
  });

  test("non-admin cannot toggle another user's preference", async () => {
    const db = createDb();
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: defaultSession,
    });

    const otherUserId = createId();
    await db.insert(users).values({ id: defaultOwnerId });
    await db.insert(users).values({ id: otherUserId, name: "other" });

    await expect(
      caller.changeEnableRightClickOnWidgets({ id: otherUserId, enableRightClickOnWidgets: false }),
    ).rejects.toThrow("User not found");

    const other = await db.query.users.findFirst({
      where: eq(users.id, otherUserId),
      columns: { enableRightClickOnWidgets: true },
    });
    expect(other?.enableRightClickOnWidgets).toBe(true);
  });

  test("admin can toggle another user's preference", async () => {
    const db = createDb();
    const adminSession = createSession(["admin"]);
    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: adminSession,
    });

    const targetUserId = createId();
    await db.insert(users).values({ id: defaultOwnerId });
    await db.insert(users).values({ id: targetUserId, name: "target" });

    await caller.changeEnableRightClickOnWidgets({ id: targetUserId, enableRightClickOnWidgets: false });

    const target = await db.query.users.findFirst({
      where: eq(users.id, targetUserId),
      columns: { enableRightClickOnWidgets: true },
    });
    expect(target?.enableRightClickOnWidgets).toBe(false);
  });
});

describe("changePassword should revoke sessions and API keys", () => {
  test("admin reset deletes target sessions and API keys but not other users'", async () => {
    const db = createDb();
    const { hashPasswordAsync } = await import("@homarr/auth/security");
    const targetUserId = createId();
    await db.insert(users).values([
      { id: defaultOwnerId, name: "admin" },
      {
        id: targetUserId,
        name: "target",
        provider: "credentials",
        password: await hashPasswordAsync("123ABCdef+/-"),
      },
    ]);
    await db.insert(sessions).values([
      { sessionToken: "target-session", userId: targetUserId, expires: new Date("2099-01-01") },
      { sessionToken: "admin-session", userId: defaultOwnerId, expires: new Date("2099-01-01") },
    ]);
    await db.insert(apiKeys).values([
      { id: "target-key", apiKey: "hashed", userId: targetUserId },
      { id: "admin-key", apiKey: "hashed", userId: defaultOwnerId },
    ]);

    const caller = userRouter.createCaller({
      db,
      deviceType: undefined,
      session: createSession(["admin"]),
    });
    await caller.changePassword({
      userId: targetUserId,
      previousPassword: "unused-for-admin-reset",
      password: "456DEFghi+/-",
      confirmPassword: "456DEFghi+/-",
    });

    expect(await db.select().from(sessions)).toEqual([
      expect.objectContaining({ sessionToken: "admin-session" }),
    ]);
    expect(await db.select().from(apiKeys)).toEqual([expect.objectContaining({ id: "admin-key" })]);
  });
});

const createOnboardingStepAsync = async (db: Database, step: OnboardingStep) => {
  await db.insert(onboarding).values({
    id: createId(),
    step,
  });
  const claim = await claimOnboardingAsync(db);
  if (claim.status !== "issued") throw new Error("Expected an onboarding claim");
  return claim.token;
};
