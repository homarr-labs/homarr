import { getToken } from "@auth/core/jwt";
import type { Session } from "next-auth";

import { generateSecureRandomToken } from "@homarr/common/server";
import type { Database } from "@homarr/db";

import { getCurrentUserPermissionsAsync } from "./callbacks";
import { env } from "./env";
import { isOidcSessionRevokedAsync } from "./oidc-session";

// Prefixed (AUTH_COOKIE_PREFIX, default "homarr") to avoid cookie collisions
// with other Auth.js apps on the same host. See https://github.com/homarr-labs/homarr/issues/5773
export const sessionTokenCookieName = `${env.AUTH_COOKIE_PREFIX}.session-token`;

export const getSessionTokenFromCookiesAsync = (cookies: string) =>
  getToken({ req: { headers: new Headers({ cookie: cookies }) }, cookieName: sessionTokenCookieName, raw: true });

export const expireDateAfter = (seconds: number) => {
  return new Date(Date.now() + seconds * 1000);
};

export const generateSessionToken = () => {
  return generateSecureRandomToken(48);
};

export const getSessionFromTokenAsync = async (db: Database, token: string | undefined): Promise<Session | null> => {
  if (!token) {
    return null;
  }

  const session = await db.query.sessions.findFirst({
    where: ({ sessionToken }, { eq }) => eq(sessionToken, token),
    columns: {
      expires: true,
      oidcSessionKey: true,
    },
    with: {
      user: {
        columns: {
          id: true,
          name: true,
          email: true,
          image: true,
          colorScheme: true,
        },
      },
    },
  });

  if (
    !session ||
    session.expires.getTime() <= Date.now() ||
    (await isOidcSessionRevokedAsync(db, session.oidcSessionKey))
  ) {
    return null;
  }

  return {
    user: {
      ...session.user,
      permissions: await getCurrentUserPermissionsAsync(db, session.user.id),
    },
    expires: session.expires.toISOString(),
  };
};

type SessionEndReason = "invalid" | "lookup-failed";

export const watchSessionValidity = (
  db: Database,
  sessionToken: string,
  onEnded: (reason: SessionEndReason) => void,
) => {
  const recheckIntervalMs = 15_000;
  let stopped = false;

  const stop = () => {
    stopped = true;
    clearTimeout(timer);
  };
  const end = (reason: SessionEndReason) => {
    if (stopped) return;
    stop();
    onEnded(reason);
  };
  const recheck = () => {
    void getSessionFromTokenAsync(db, sessionToken).then(
      (session) => {
        if (!session) {
          end("invalid");
        } else if (!stopped) {
          timer = setTimeout(recheck, recheckIntervalMs);
        }
      },
      () => end("lookup-failed"),
    );
  };

  let timer = setTimeout(recheck, recheckIntervalMs);
  return stop;
};
