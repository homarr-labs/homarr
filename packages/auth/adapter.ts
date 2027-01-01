import type { Adapter } from "@auth/core/adapters";
import { DrizzleAdapter } from "@auth/drizzle-adapter";

import type { Database } from "@homarr/db";
import { and, eq } from "@homarr/db";
import { accounts, sessions, users } from "@homarr/db/schema";
import type { SupportedAuthProvider } from "@homarr/definitions";

import { isOidcSessionRevokedAsync } from "./oidc-session";

export const createAdapter = (
  db: Database,
  provider: SupportedAuthProvider | "unknown",
  enableDangerousCredentialsLinking = false,
  getOidcSessionKey: () => string | undefined = () => undefined,
): Adapter => {
  const drizzleAdapter = DrizzleAdapter(db, { usersTable: users, sessionsTable: sessions, accountsTable: accounts });

  return {
    ...drizzleAdapter,
    createSession: async (session) => {
      const oidcSessionKey = getOidcSessionKey();
      if (!oidcSessionKey && drizzleAdapter.createSession) {
        return await drizzleAdapter.createSession(session);
      }

      await db.insert(sessions).values({ ...session, oidcSessionKey });
      return session;
    },
    getSessionAndUser: async (sessionToken) => {
      const result = await drizzleAdapter.getSessionAndUser?.(sessionToken);
      if (!result) return null;

      // DrizzleAdapter selects all columns of the supplied sessions table.
      const oidcSessionKey =
        "oidcSessionKey" in result.session && typeof result.session.oidcSessionKey === "string"
          ? result.session.oidcSessionKey
          : null;
      const currentKey = getOidcSessionKey();
      if (currentKey && oidcSessionKey !== currentKey) return null;
      if (await isOidcSessionRevokedAsync(db, oidcSessionKey)) return null;
      return result;
    },
    // Keep users isolated by their primary provider. The explicit credentials-linking
    // opt-in is the only exception and keeps credentials as the primary provider.
    // eslint-disable-next-line no-restricted-syntax
    getUserByEmail: async (email) => {
      if (provider === "unknown") {
        throw new Error("Unable to get user by email for unknown provider");
      }

      let user = await db.query.users.findFirst({
        where: and(eq(users.email, email), eq(users.provider, provider)),
        columns: {
          id: true,
          name: true,
          email: true,
          emailVerified: true,
          image: true,
        },
      });

      if (!user && provider === "oidc" && enableDangerousCredentialsLinking) {
        // Credentials accounts do not have an email-verification flow, so their
        // Auth.js emailVerified field is always null. The OIDC profile's strict
        // email_verified check is the security boundary for this opt-in.
        user = await db.query.users.findFirst({
          where: and(eq(users.email, email), eq(users.provider, "credentials")),
          columns: {
            id: true,
            name: true,
            email: true,
            emailVerified: true,
            image: true,
          },
        });
      }

      if (!user) {
        return null;
      }

      return {
        ...user,
        // We allow null as email for credentials provider
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        email: user.email!,
      };
    },
  };
};
