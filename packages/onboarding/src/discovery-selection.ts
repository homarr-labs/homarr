import type { IntegrationKind } from "@homarr/definitions";
import { getDefaultServiceProtocol } from "@homarr/definitions";

export const takeNewSourceIds = (sourceIds: string[], seenSourceIds: Set<string>) =>
  sourceIds.filter((sourceId) => {
    if (seenSourceIds.has(sourceId)) return false;
    seenSourceIds.add(sourceId);
    return true;
  });

export const resolveDiscoveredAppUrl = (
  override: string | undefined,
  suggestedUrl: string | null,
  generatedUrl: string | null,
  serverAddressEdited = false,
) => {
  if (override !== undefined) return override;
  if (serverAddressEdited && generatedUrl) return generatedUrl;
  return suggestedUrl || generatedUrl || "";
};

export const resolveIntegrationDraftUrl = ({
  currentUrl,
  overridden,
  serverUrl,
  fallbackUrl,
}: {
  currentUrl: string;
  overridden: boolean;
  serverUrl: string | null;
  fallbackUrl: string | null;
}) => (overridden ? currentUrl : serverUrl || fallbackUrl || "");

export const normalizeServiceUrl = (value: string, kind?: IntegrationKind) => {
  try {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const url = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `${getDefaultServiceProtocol(kind)}//${trimmed}`,
    );
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname || /[\s%]/u.test(url.hostname)) return null;
    return url.toString().replace(/\/$/u, "");
  } catch {
    return null;
  }
};

export const isHttpUrl = (value: string) => normalizeServiceUrl(value) !== null;
