import { userAgent } from "next/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

import { appRouter, createTRPCContext } from "@homarr/api";
import { trpcPath } from "@homarr/api/shared";
import { API_KEY_HEADER_NAME, getSessionFromApiKeyAsync } from "@homarr/auth/api-key";
import { env as authEnv } from "@homarr/auth/env";
import { auth } from "@homarr/auth/next";
import { getSessionTokenFromCookiesAsync, watchSessionValidity } from "@homarr/auth/server";
import { ipAddressFromHeaders } from "@homarr/common/server";
import { createLogger } from "@homarr/core/infrastructure/logs";
import { ErrorWithMetadata } from "@homarr/core/infrastructure/logs/error";
import { db } from "@homarr/db";

const logger = createLogger({ module: "trpcRoute" });

/**
 * Configure basic CORS headers
 * You should extend this to match your needs
 */
function setCorsHeaders(res: Response) {
  res.headers.set("Access-Control-Allow-Origin", "*");
  res.headers.set("Access-Control-Request-Method", "*");
  res.headers.set("Access-Control-Allow-Methods", "OPTIONS, GET, POST");
  res.headers.set("Access-Control-Allow-Headers", "*");
}

export function OPTIONS() {
  const response = new Response(null, {
    status: 204,
  });
  setCorsHeaders(response);
  return response;
}

const handler = auth(async (req) => {
  const apiKeyHeader = req.headers.get(API_KEY_HEADER_NAME);
  const ipAddress = ipAddressFromHeaders(req.headers);

  const { ua } = userAgent(req);

  const apiKeySession = await getSessionFromApiKeyAsync(db, apiKeyHeader, ipAddress, ua);
  if (apiKeyHeader !== null && !apiKeySession) {
    const response = Response.json({ error: "UNAUTHORIZED" }, { status: 401 });
    setCorsHeaders(response);
    return response;
  }
  const session = apiKeySession ?? req.auth;
  const sessionToken =
    authEnv.AUTH_OIDC_KEYCLOAK_BACKCHANNEL_LOGOUT && req.auth && !apiKeySession
      ? await getSessionTokenFromCookiesAsync(req.headers.get("cookie") ?? "")
      : null;
  const abortController = sessionToken ? new AbortController() : null;
  // mcp-handler globally augments Request with `auth?: AuthInfo`, conflicting with NextAuth's `auth: Session | null`
  const request = req as unknown as Request;
  const trpcRequest = abortController
    ? new Request(request, { signal: AbortSignal.any([request.signal, abortController.signal]) })
    : request;

  const response = await fetchRequestHandler({
    endpoint: trpcPath,
    router: appRouter,
    allowMethodOverride: true,
    req: trpcRequest,
    createContext: () => createTRPCContext({ session, headers: req.headers }),
    onError({ error, path, type }) {
      logger.error(new ErrorWithMetadata("tRPC Error occured", { path, type }, { cause: error }));
    },
  });

  setCorsHeaders(response);

  const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (sessionToken && abortController && response.body && contentType === "text/event-stream") {
    const stop = watchSessionValidity(db, sessionToken, (reason) => {
      if (reason === "lookup-failed") logger.error("Could not recheck the HTTP subscription session");
      abortController.abort();
    });
    const stream = new TransformStream<Uint8Array, Uint8Array>();
    // Abort the tRPC request and the response pipe together. The pipe also stops
    // the poll when the stream ends naturally or the client disconnects.
    void response.body.pipeTo(stream.writable, { signal: trpcRequest.signal }).then(stop, stop);
    return new Response(stream.readable, response);
  }

  return response;
});

export { handler as GET, handler as POST };
