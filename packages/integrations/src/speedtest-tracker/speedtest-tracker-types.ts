import { z } from "zod/v4";

const createEnvelopeSchema = <T extends z.ZodType>(dataSchema: T) => z.object({ data: dataSchema });

const parseTimestamp = (timestamp: string): Date => new Date(timestamp.replace(" ", "T"));

// Speedtest Tracker does not cast its float columns, so some databases (for example PostgreSQL) return them as strings
const numberLikeSchema = z.union([
  z.number(),
  z
    .string()
    .trim()
    .regex(/^-?\d+(\.\d+)?$/)
    .transform(Number),
]);

const optionalBandwidthSchema = numberLikeSchema.pipe(z.number().nonnegative()).nullish().catch(undefined);
const optionalNumberSchema = z.number().optional().catch(undefined);
const optionalTextSchema = z.string().trim().min(1).optional().catch(undefined);

/**
 * The parts of the raw speedtest output the widget shows. Everything else is dropped on purpose: the output also
 * contains the internal and external IP and MAC address of the machine running the tests.
 */
const resultDataSchema = z
  .object({
    timestamp: z.iso.datetime({ offset: true }).optional().catch(undefined),
    isp: optionalTextSchema,
    packetLoss: optionalNumberSchema,
    ping: z.object({ jitter: optionalNumberSchema }).optional().catch(undefined),
    server: z
      .object({ name: optionalTextSchema, location: optionalTextSchema, country: optionalTextSchema })
      .optional()
      .catch(undefined),
    result: z
      .object({
        url: z
          .url({ protocol: /^https?$/ })
          .optional()
          .catch(undefined),
      })
      .optional()
      .catch(undefined),
  })
  .optional()
  .catch(undefined);

const rawResultSchema = z.object({
  id: z.number().int(),
  ping: numberLikeSchema.nullable(),
  download: optionalBandwidthSchema,
  upload: optionalBandwidthSchema,
  download_bits: z.number().int().nullish(),
  upload_bits: z.number().int().nullish(),
  healthy: z.boolean().nullable(),
  // completed, failed, skipped or one of the in progress states (started, checking, running, benchmarking, waiting)
  status: z.string().optional().catch(undefined),
  scheduled: z.boolean().nullish().catch(undefined),
  created_at: z.string(),
  data: resultDataSchema,
});

type RawSpeedtestTrackerResult = z.infer<typeof rawResultSchema>;

const TIME_ZONE_OFFSET_STEP_MS = 15 * 60 * 1000;

const parseWallTimeAsUtc = (timestamp: string) => new Date(`${timestamp.replace(" ", "T")}Z`).getTime();

const getUpstreamUtcOffsetMs = (results: readonly RawSpeedtestTrackerResult[]): number | null => {
  const reference = results.find((result) => result.data?.timestamp !== undefined);
  if (!reference?.data?.timestamp) return null;
  const offset = parseWallTimeAsUtc(reference.created_at) - new Date(reference.data.timestamp).getTime();
  if (!Number.isFinite(offset)) return null;
  return Math.round(offset / TIME_ZONE_OFFSET_STEP_MS) * TIME_ZONE_OFFSET_STEP_MS;
};

const parseCreatedAt = (result: RawSpeedtestTrackerResult, upstreamUtcOffsetMs: number | null): Date => {
  if (result.data?.timestamp) return new Date(result.data.timestamp);
  if (upstreamUtcOffsetMs === null) return parseTimestamp(result.created_at);
  return new Date(parseWallTimeAsUtc(result.created_at) - upstreamUtcOffsetMs);
};

const toSpeedtestTrackerResult = (result: RawSpeedtestTrackerResult, upstreamUtcOffsetMs: number | null) => {
  const { data, download, upload, ...fields } = result;
  if (download != null) fields.download_bits ??= Math.round(download * 8);
  if (upload != null) fields.upload_bits ??= Math.round(upload * 8);

  return {
    ...fields,
    created_at: parseCreatedAt(result, upstreamUtcOffsetMs),
    details: {
      jitter: data?.ping?.jitter,
      packetLoss: data?.packetLoss,
      isp: data?.isp,
      serverName: data?.server?.name,
      serverLocation: [data?.server?.location, data?.server?.country].filter(Boolean).join(", ") || undefined,
      resultUrl: data?.result?.url,
    },
  };
};

export const speedtestTrackerResultSchema = rawResultSchema.transform((result) =>
  toSpeedtestTrackerResult(result, null),
);

export type SpeedtestTrackerResult = z.infer<typeof speedtestTrackerResultSchema>;

export const speedtestTrackerLatestResultEnvelopeSchema = createEnvelopeSchema(speedtestTrackerResultSchema);

/** Tests without a status come from versions that only stored completed tests. */
export const isCompletedSpeedtestResult = (result: Pick<SpeedtestTrackerResult, "status" | "download_bits">) =>
  result.status === undefined ? result.download_bits != null : result.status === "completed";

export const speedtestTrackerStatsBandwidthSchema = z.object({
  avg: z.number(),
  avg_bits: z.number().optional(),
  min: z.number(),
  max: z.number(),
});

export const speedtestTrackerStatsSchema = z.object({
  ping: z.object({
    avg: z.number(),
    min: z.number(),
    max: z.number(),
  }),
  download: speedtestTrackerStatsBandwidthSchema,
  upload: speedtestTrackerStatsBandwidthSchema,
  total_results: z.number().int(),
});

export type SpeedtestTrackerStats = z.infer<typeof speedtestTrackerStatsSchema>;

export const speedtestTrackerStatsEnvelopeSchema = createEnvelopeSchema(speedtestTrackerStatsSchema);

export const speedtestTrackerResultsCollectionSchema = z
  .object({ data: z.array(rawResultSchema) })
  .transform(({ data }) => {
    const upstreamUtcOffsetMs = getUpstreamUtcOffsetMs(data);
    return { data: data.map((result) => toSpeedtestTrackerResult(result, upstreamUtcOffsetMs)) };
  });

export type SpeedtestTrackerResultsCollection = z.infer<typeof speedtestTrackerResultsCollectionSchema>;

export interface SpeedtestTrackerDashboardData {
  /** The newest completed test, so a running or failed test does not hide the last known values. */
  latestResult: SpeedtestTrackerResult | null;
  /** All-time statistics; null before the first test. */
  stats: SpeedtestTrackerStats | null;
  /** The newest tests of any status, newest first. */
  recentResults: SpeedtestTrackerResult[];
  isPartial?: boolean;
}
