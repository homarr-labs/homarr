import { TRPCError } from "@trpc/server";

import { isRecord } from "@homarr/common";
import type { TestConnectionErrorType } from "@homarr/integrations/test-connection";

const asErrorRecord = (value: unknown): Record<string, unknown> | undefined => (isRecord(value) ? value : undefined);

const getErrorChain = (error: unknown) => {
  const chain: Record<string, unknown>[] = [];
  let current = asErrorRecord(error);
  while (current && chain.length < 8 && !chain.includes(current)) {
    chain.push(current);
    current = asErrorRecord(current.cause);
  }
  return chain;
};

export const getAssistantToolErrorCode = (error: unknown): string => {
  const chain = getErrorChain(error);
  for (const candidate of chain) {
    if (candidate instanceof TRPCError) return candidate.code;
    if (candidate.name === "ZodError") return "BAD_REQUEST";
  }
  return "INTERNAL_SERVER_ERROR";
};

const sanitizeValidationText = (value: string) =>
  value
    .replace(/https?:\/\/\S+/giu, "[URL]")
    .replace(/\b(Bearer|Basic)\s+\S+/giu, "$1 [REDACTED]")
    .replace(/\b(api[_ -]?key|authorization|password|token)\s*[:=]\s*\S+/giu, "$1=[REDACTED]")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 240);

const getCustomWidgetValidationDetails = (chain: Record<string, unknown>[]) => {
  const details = chain
    .flatMap((candidate) => (Array.isArray(candidate.issues) ? candidate.issues : []))
    .flatMap((issue) => {
      const record = asErrorRecord(issue);
      if (!record || typeof record.message !== "string") return [];
      const path = Array.isArray(record.path)
        ? record.path
            .filter((segment): segment is string | number => typeof segment === "string" || typeof segment === "number")
            .map(String)
            .join(".")
        : "";
      const message = sanitizeValidationText(record.message);
      return message ? [`${path || "widget"}: ${message}`] : [];
    })
    .slice(0, 6);
  if (details.length > 0) return details.join("; ");

  const safeMessage = chain
    .map((candidate) => (typeof candidate.message === "string" ? sanitizeValidationText(candidate.message) : ""))
    .find(
      (message) =>
        message.length > 0 &&
        !["BAD_REQUEST", "Invalid input", "Invalid request parameters"].includes(message) &&
        !message.startsWith("[") &&
        !message.startsWith("{"),
    );
  return safeMessage;
};

export const getCustomWidgetConfigurationStatusRecovery = (toolName: string, input: unknown, safeError: string) => {
  if (
    toolName !== "customWidget_configurationRequestUser" ||
    !isRecord(input) ||
    typeof input.requestId !== "string" ||
    safeError !== "The requested resource was not found or is not compatible with this tool."
  ) {
    return null;
  }
  return {
    error: safeError,
    requestId: input.requestId,
    status: "expired" as const,
    recovery: {
      recoverable: true,
      kind: "expired-source-configuration-request",
      requiredNextTool: "customWidget_configurationRequestUser",
    },
    nextStep:
      "This source-configuration request is no longer available. Create a replacement request with the original previewSessionId and sourceId; do not reuse this requestId.",
  };
};

// Keyed by the union so a new test connection error type fails to compile until it is listed here.
const connectionTestFailureCategoryMap = {
  authorization: true,
  certificate: true,
  request: true,
  statusCode: true,
  parse: true,
  credentialVerificationUnavailable: true,
  unknown: true,
  openmediavault: true,
  frigate: true,
} satisfies Record<TestConnectionErrorType, true>;
const connectionTestFailureCategories: readonly string[] = Object.keys(connectionTestFailureCategoryMap);

export const getConnectionTestFailureMessage = (error: unknown, toolName: string | undefined) => {
  if (toolName !== "integration_create") return null;
  const category = getErrorChain(error).find((candidate) => candidate.code === "BAD_REQUEST")?.message;
  if (typeof category !== "string" || !connectionTestFailureCategories.includes(category)) return null;
  return `The integration connection test failed (${category}), so nothing was saved. Check the URL and secrets with the user before retrying.`;
};

export const getSafeAssistantToolError = (error: unknown, options?: { toolName?: string }) => {
  const chain = getErrorChain(error);
  const isCustomWidgetTool = options?.toolName?.startsWith("customWidget_") === true;
  if (
    chain.some(
      (candidate) =>
        candidate.code === "ERR_OSSL_BAD_DECRYPT" ||
        (typeof candidate.message === "string" && /bad decrypt|unable to decrypt/iu.test(candidate.message)),
    )
  ) {
    return "Homarr could not read this integration's saved credentials. Re-save the integration credentials in Management, then try again.";
  }

  const code = chain.find((candidate) => typeof candidate.code === "string")?.code;
  switch (code) {
    case "UNAUTHORIZED":
    case "FORBIDDEN":
      return "You do not have permission to perform this action.";
    case "NOT_FOUND":
      return "The requested resource was not found or is not compatible with this tool.";
    case "BAD_REQUEST":
      if (isCustomWidgetTool) {
        if (
          options?.toolName === "customWidget_updateFromPreview" &&
          chain.some(
            (candidate) =>
              typeof candidate.message === "string" && /Unacknowledged removals:/iu.test(candidate.message),
          )
        ) {
          return "Unacknowledged removals: restore the original JSX with customWidget_previewReviseTemplate, or supply acknowledgedRemovals to customWidget_updateFromPreview only for user-authorized keys from the complete removedFromSaved list. If that list is missing or incomplete, restore the loaded original JSX and make a narrower change; never guess acknowledgement keys.";
        }
        const details = getCustomWidgetValidationDetails(chain);
        if (details) return `The custom widget input was invalid: ${details}`;
      }
      return getConnectionTestFailureMessage(error, options?.toolName) ?? "The tool input was not valid.";
    case "BAD_GATEWAY":
      if (options?.toolName === "integration_request") {
        return "The saved integration could not complete the HTTP request. Check service reachability and connection settings; this does not establish that the API path is wrong. A write may have completed before the connection failed: check state before retrying it.";
      }
      if (isCustomWidgetTool) {
        const details = getCustomWidgetValidationDetails(chain);
        return details
          ? `The custom widget data source could not complete the preview request: ${details}`
          : "The custom widget data source could not complete the preview request.";
      }
      break;
    case "PAYLOAD_TOO_LARGE":
      if (isCustomWidgetTool) {
        const details = getCustomWidgetValidationDetails(chain);
        return details
          ? `The custom widget preview exceeded a safety limit: ${details}`
          : "The custom widget preview exceeded a response or request size safety limit.";
      }
      break;
    case "CONFLICT":
      if (isCustomWidgetTool) {
        const details = getCustomWidgetValidationDetails(chain);
        return details
          ? `The custom widget preview changed while this request was running: ${details}`
          : "The custom widget preview changed while this request was running. Retry the preview step.";
      }
      break;
    case "PRECONDITION_FAILED":
      return "The requested resource is not ready for this operation. Check its configuration and try again.";
    case "TOO_MANY_REQUESTS":
      return "The operation is rate limited. Try again later.";
  }
  return "The Homarr tool could not complete this request.";
};
