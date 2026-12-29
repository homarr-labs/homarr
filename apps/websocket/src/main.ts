import { applyWSSHandler } from "@trpc/server/adapters/ws";
import { TRPCError } from "@trpc/server";
import { WebSocketServer } from "ws";

import { appRouter, createTRPCContext } from "@homarr/api/websocket";
import { getSessionFromToken, sessionTokenCookieName } from "@homarr/auth";
import { env as authEnv } from "@homarr/auth/env";
import { parseCookies } from "@homarr/common";
import { createLogger } from "@homarr/core/infrastructure/logs";
import { db } from "@homarr/db";

const logger = createLogger({ module: "websocketMain" });

const wss = new WebSocketServer({
  port: 3001,
});
wss.on("error", (error) => {
  logger.error(new Error("WebSocket server error", { cause: error }));
});

export const startupPromise = new Promise<void>((resolve, reject) => {
  const onListening = () => {
    wss.off("error", onError);
    logger.info("✅ WebSocket Server listening on ws://localhost:3001");
    resolve();
  };
  const onError = (error: Error) => {
    wss.off("listening", onListening);
    reject(error);
  };

  wss.once("listening", onListening);
  wss.once("error", onError);
});

const handler = applyWSSHandler({
  wss,
  router: appRouter,
  // ignore error on next line because the createContext must be set with this name
  // eslint-disable-next-line no-restricted-syntax
  createContext: async ({ req }) => {
    if (req.headers.apikey !== undefined) {
      throw new TRPCError({ code: "UNAUTHORIZED", message: "API keys are not supported over WebSockets" });
    }
    try {
      const headers = Object.entries(req.headers).map(
        ([key, value]) => [key, typeof value === "string" ? value : value?.[0]] as [string, string],
      );
      const nextHeaders = new Headers(headers);

      const store = parseCookies(nextHeaders.get("cookie") ?? "");
      const sessionToken = store[sessionTokenCookieName];

      const session = await getSessionFromToken(db, sessionToken);

      return createTRPCContext({
        headers: nextHeaders,
        session,
      });
    } catch (error) {
      logger.error(error);
      return createTRPCContext({
        headers: new Headers(),
        session: null,
      });
    }
  },
  // Enable heartbeat messages to keep connection open (disabled by default)
  keepAlive: {
    enabled: true,
    // server ping message interval in milliseconds
    pingMs: 30000,
    // connection is terminated if pong message is not received in this many milliseconds
    pongWaitMs: 5000,
  },
});

wss.on("connection", (websocket, incomingMessage) => {
  logger.info(`➕ Connection (${wss.clients.size}) ${incomingMessage.method} ${incomingMessage.url}`);
  const sessionToken = parseCookies(incomingMessage.headers.cookie ?? "")[sessionTokenCookieName];
  if (authEnv.AUTH_OIDC_KEYCLOAK_BACKCHANNEL_LOGOUT && sessionToken) {
    // tRPC retains the authenticated context for the lifetime of a subscription.
    const checkSession = () => {
      void getSessionFromToken(db, sessionToken)
        .then((session) => {
          if (websocket.readyState !== websocket.OPEN) return;
          if (!session) {
            websocket.close(1008, "Session ended");
            return;
          }
          timer = setTimeout(checkSession, 15_000);
        })
        .catch(() => {
          logger.error("Could not recheck the WebSocket session");
          websocket.close(1011, "Session check failed");
        });
    };
    let timer = setTimeout(checkSession, 15_000);
    websocket.once("close", () => clearTimeout(timer));
  }

  websocket.once("close", (code, reason) => {
    logger.info(`➖ Connection (${wss.clients.size}) ${code} ${reason.toString()}`);
  });
});

process.on("SIGTERM", () => {
  logger.info("SIGTERM");
  handler.broadcastReconnectNotification();
  wss.close();
});
