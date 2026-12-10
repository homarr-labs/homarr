import { z } from "zod/v4";

import { fetchWithTrustedCertificatesAsync } from "@homarr/core/infrastructure/http";

import { createWidgetRequestHandler } from "./lib/widget-request-handler";

export const minecraftServerStatusProviders = ["mcsrvstat", "mcapi"] as const;
export type MinecraftServerStatusProvider = (typeof minecraftServerStatusProviders)[number];

export interface MinecraftServerStatusInput extends Record<string, unknown> {
  domain: string;
  isBedrockServer: boolean;
  provider: MinecraftServerStatusProvider;
}

export interface MinecraftServerHistoryInput extends Record<string, unknown> {
  domain: string;
  isBedrockServer: boolean;
}

export type MinecraftServerStatus =
  | { online: false }
  | {
      online: true;
      players: { online: number; max: number };
      icon?: string;
      version?: string;
      motd?: string[];
      /** Measured from the status API, not from the Homarr host. */
      latencyMs?: number;
    };

/** Average players per hour over the last 24 hours, oldest first. `null` where no player count was observed. */
export type MinecraftServerHistory = { time: number; players: number | null }[];

export const requestMinecraftServerStatusAsync = async (
  input: MinecraftServerStatusInput,
  signal: AbortSignal,
): Promise<MinecraftServerStatus> => {
  if (input.provider === "mcapi") return await requestMcApiAsync(input, signal);
  return await requestMcSrvStatAsync(input, signal);
};

export const minecraftServerStatusRequestHandler = createWidgetRequestHandler({
  // Domains are supplied through a public procedure and form an unbounded key space.
  requestTimeoutMs: 10_000,
  requestAsync: requestMinecraftServerStatusAsync,
});

const requestMcSrvStatAsync = async (
  input: MinecraftServerStatusInput,
  signal: AbortSignal,
): Promise<MinecraftServerStatus> => {
  const path = `${input.isBedrockServer ? "/bedrock" : ""}/3/${input.domain}`;

  const response = await fetchWithTrustedCertificatesAsync(`https://api.mcsrvstat.us${path}`, { signal });
  return mcSrvStatResponseSchema.parse(await response.json());
};

const requestMcApiAsync = async (
  input: MinecraftServerStatusInput,
  signal: AbortSignal,
): Promise<MinecraftServerStatus> => {
  const response = await fetchWithTrustedCertificatesAsync(
    `https://mcapi.tr/api/v1/status/${encodeURIComponent(input.domain)}?bedrock=${input.isBedrockServer}`,
    { signal },
  );
  // An unreachable server is answered with a 404 and a regular status body.
  if (!response.ok && response.status !== 404) throw new Error(`MCAPI.TR returned HTTP status ${response.status}`);

  const status = mcApiStatusResponseSchema.parse(await response.json());
  if (!status.online) return { online: false };

  return {
    online: true,
    players: status.players,
    icon: status.favicon ?? undefined,
    version: status.version?.name ?? undefined,
    motd: status.motd?.clean_lines.map((line) => line.trim()).filter((line) => line.length > 0),
    latencyMs: status.roundTripLatency ?? undefined,
  };
};

export const requestMinecraftServerHistoryAsync = async (
  input: MinecraftServerHistoryInput,
  signal: AbortSignal,
): Promise<MinecraftServerHistory> => {
  const response = await fetchWithTrustedCertificatesAsync(
    `https://mcapi.tr/api/v1/history/${encodeURIComponent(input.domain)}?period=24h&bedrock=${input.isBedrockServer}`,
    { signal },
  );
  // Servers MCAPI.TR has not recorded yet have no history.
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`MCAPI.TR returned HTTP status ${response.status}`);

  const { data } = mcApiHistoryResponseSchema.parse(await response.json());
  return data.points.map((point) => ({ time: Date.parse(point.timestamp), players: point.average_players }));
};

export const minecraftServerHistoryRequestHandler = createWidgetRequestHandler({
  // The history is made of hourly averages, so it changes slowly and stays useful when a request fails.
  cacheTtlMs: 5 * 60_000,
  fallbackToStaleOnError: true,
  staleIfErrorTtlMs: 60 * 60_000,
  requestTimeoutMs: 10_000,
  requestAsync: requestMinecraftServerHistoryAsync,
});

const playersSchema = z.object({
  online: z.number(),
  max: z.number(),
});

const mcSrvStatResponseSchema = z
  .object({
    online: z.literal(false),
  })
  .or(
    z.object({
      online: z.literal(true),
      players: playersSchema,
      icon: z.string().optional(),
    }),
  );

const mcApiStatusResponseSchema = z.discriminatedUnion("online", [
  z.object({
    online: z.literal(false),
  }),
  z.object({
    online: z.literal(true),
    players: playersSchema,
    favicon: z.string().nullish(),
    version: z.object({ name: z.string().nullish() }).nullish(),
    motd: z.object({ clean_lines: z.array(z.string()) }).nullish(),
    roundTripLatency: z.number().nullish(),
  }),
]);

const mcApiHistoryResponseSchema = z.object({
  data: z.object({
    points: z.array(z.object({ timestamp: z.iso.datetime(), average_players: z.number().nullable() })),
  }),
});
