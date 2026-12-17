import { removeTrailingSlash } from "@homarr/common";

import { integrationIconSlugs } from "./docker-integration-match";
import type { IntegrationKind } from "./integration";
import { getIntegrationDefaultPort } from "./integration";

export type UrlTemplateMode = "hostPort" | "subdomain" | "path";

export const getDefaultServiceProtocol = (kind?: IntegrationKind) => (kind === "recasaos" ? "https:" : "http:");

export const getDockerIntegrationSuggestion = (url: string, kind?: IntegrationKind) =>
  url.replace(/^http:/u, getDefaultServiceProtocol(kind));

const normalizeBaseHost = (value: string, kind?: IntegrationKind) => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = trimmed.includes("://") ? trimmed : `${getDefaultServiceProtocol(kind)}//${trimmed}`;
    const authority = url
      .match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/iu)?.[1]
      ?.split("@")
      .at(-1);
    const explicitPort = authority?.match(/^(?:\[[^\]]+\]|[^:]+):(\d+)$/u)?.[1];
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port ? Number(parsed.port) : explicitPort ? Number(explicitPort) : undefined,
      pathname: parsed.pathname.replace(/\/+$/, ""),
    };
  } catch {
    return null;
  }
};

const buildUrl = (
  slug: string,
  rawHost: string,
  mode: UrlTemplateMode,
  dockerPort?: number,
  kind?: IntegrationKind,
): string => {
  const base = normalizeBaseHost(rawHost, kind);
  if (!base) return "";
  let port = dockerPort;
  let protocol: string | undefined;
  if (kind === "recasaos") {
    protocol = getDefaultServiceProtocol(kind);
  } else {
    port ??= kind && getIntegrationDefaultPort(kind);
    port ??= base.port;
  }
  const modeBuilders: Record<UrlTemplateMode, () => string> = {
    subdomain: () => (base.hostname.startsWith("[") ? "" : `https://${slug}.${base.hostname}`),
    hostPort: () => `${protocol ?? "http:"}//${base.hostname}${port ? `:${port}` : ""}`,
    path: () =>
      `${protocol ?? base.protocol}//${base.hostname}${base.port ? `:${base.port}` : ""}${base.pathname}/${slug}`,
  };
  return modeBuilders[mode]();
};

export const buildIntegrationUrl = (
  kind: IntegrationKind,
  baseHost: string,
  mode: UrlTemplateMode,
  dockerPort?: number,
): string => {
  const host = removeTrailingSlash(baseHost.trim());
  return buildUrl(integrationIconSlugs[kind], host, mode, dockerPort, kind);
};

export const buildAppUrl = (
  containerName: string,
  baseHost: string,
  mode: UrlTemplateMode,
  dockerPort?: number,
): string => {
  const host = removeTrailingSlash(baseHost.trim());
  const slug = containerName.toLowerCase().replace(/[^a-z0-9-]/g, "-");
  return buildUrl(slug, host, mode, dockerPort);
};
