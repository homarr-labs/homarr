import { cancelBodyAsync, fetchWithTrustedCertificatesAsync } from "@homarr/core/infrastructure/http";
import { createLogger } from "@homarr/core/infrastructure/logs";

import { env } from "../../env";

const logger = createLogger({ module: "oidcDiscovery" });

const discoveryTimeoutMs = 10_000;

// Auth.js rejects a sign-in when the discovery document lacks any of these
const requiredEndpoints = ["authorization_endpoint", "token_endpoint", "userinfo_endpoint"] as const;
type RequiredEndpoint = (typeof requiredEndpoints)[number];

type OidcDiscoveryFailure =
  | { reason: "timeout" }
  | { reason: "requestFailed"; details: string | null }
  | { reason: "unexpectedStatus"; status: number }
  | { reason: "invalidDocument" }
  | { reason: "issuerMismatch"; expectedIssuer: string; actualIssuer: string }
  | { reason: "missingEndpoints"; endpoints: RequiredEndpoint[] };

export type OidcDiscoveryResult = { discoveryUrl: string } & (
  | { success: true; issuer: string; endpoints: Record<RequiredEndpoint, string> }
  | ({ success: false } & OidcDiscoveryFailure)
);

/**
 * Fetches the discovery document of the configured issuer and applies the same checks as the sign-in,
 * so that a successful result means the sign-in accepts the document too.
 */
export const testOidcDiscoveryAsync = async (): Promise<OidcDiscoveryResult> => {
  const issuer = new URL(env.AUTH_OIDC_ISSUER);
  const discoveryUrl = createDiscoveryUrl(issuer);

  let body: string;
  try {
    const response = await fetchDiscoveryDocumentAsync(discoveryUrl);
    if (response.status !== 200) {
      await cancelBodyAsync(response);
      return { success: false, discoveryUrl, reason: "unexpectedStatus", status: response.status };
    }
    body = await response.text();
  } catch (error) {
    logger.warn(new Error("Failed to fetch the OIDC discovery document", { cause: error }));
    if (error instanceof Error && error.name === "TimeoutError") {
      return { success: false, discoveryUrl, reason: "timeout" };
    }
    return { success: false, discoveryUrl, reason: "requestFailed", details: extractFailureDetails(error) };
  }

  const document = parseDocument(body);
  if (!document || typeof document.issuer !== "string" || document.issuer === "") {
    return { success: false, discoveryUrl, reason: "invalidDocument" };
  }

  if (!URL.canParse(document.issuer) || new URL(document.issuer).href !== issuer.href) {
    return {
      success: false,
      discoveryUrl,
      reason: "issuerMismatch",
      expectedIssuer: env.AUTH_OIDC_ISSUER,
      actualIssuer: document.issuer,
    };
  }

  const missingEndpoints = requiredEndpoints.filter((endpoint) => !isHttpUrl(document[endpoint]));
  if (missingEndpoints.length > 0) {
    return { success: false, discoveryUrl, reason: "missingEndpoints", endpoints: missingEndpoints };
  }

  return {
    success: true,
    discoveryUrl,
    issuer: document.issuer,
    endpoints: {
      authorization_endpoint: String(document.authorization_endpoint),
      token_endpoint: String(document.token_endpoint),
      userinfo_endpoint: String(document.userinfo_endpoint),
    },
  };
};

/** Builds the url identically to the discovery request of Auth.js (oauth4webapi) */
const createDiscoveryUrl = (issuer: URL): string => {
  const url = new URL(issuer.href);
  url.pathname = `${url.pathname}/.well-known/openid-configuration`.replace("//", "/");
  return url.href;
};

const fetchDiscoveryDocumentAsync = async (discoveryUrl: string) =>
  await fetchWithTrustedCertificatesAsync(discoveryUrl, {
    headers: { accept: "application/json" },
    // The sign-in does not follow redirects either
    redirect: "manual",
    // In contrast to the timeout option, the signal also covers reading the body
    signal: AbortSignal.timeout(discoveryTimeoutMs),
  });

/** Fetch only throws a generic "fetch failed", the reason (DNS, TLS, refused connection) is in the cause */
const extractFailureDetails = (error: unknown): string | null => {
  if (!(error instanceof Error) || !(error.cause instanceof Error)) return null;
  if (error.cause.message) return error.cause.message;
  // Connection attempts to multiple addresses result in an AggregateError without message
  if ("code" in error.cause && typeof error.cause.code === "string") return error.cause.code;
  return null;
};

const parseDocument = (body: string): Record<string, unknown> | null => {
  try {
    const document: unknown = JSON.parse(body);
    if (typeof document !== "object" || document === null || Array.isArray(document)) return null;
    return document as Record<string, unknown>;
  } catch (error) {
    logger.warn(new Error("The OIDC discovery document is not valid JSON", { cause: error }));
    return null;
  }
};

const isHttpUrl = (value: unknown): value is string =>
  typeof value === "string" && URL.canParse(value) && ["http:", "https:"].includes(new URL(value).protocol);
