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
    message: optionalTextSchema,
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

export const speedtestTrackerResultSchema = z
  .object({
    id: z.number().int(),
    ping: numberLikeSchema.nullable(),
    download_bits: z.number().int().nullish(),
    upload_bits: z.number().int().nullish(),
    healthy: z.boolean().nullable(),
    // completed, failed, skipped or one of the in progress states (started, checking, running, benchmarking, waiting)
    status: z.string().optional().catch(undefined),
    scheduled: z.boolean().nullish().catch(undefined),
    created_at: z.string(),
    data: resultDataSchema,
  })
  .transform(({ data, ...result }) => ({
    ...result,
    created_at: parseTimestamp(data?.timestamp ?? result.created_at),
    details: {
      jitter: data?.ping?.jitter,
      packetLoss: data?.packetLoss,
      isp: data?.isp,
      serverName: data?.server?.name,
      serverLocation: [data?.server?.location, data?.server?.country].filter(Boolean).join(", ") || undefined,
      resultUrl: data?.result?.url,
      message: data?.message,
    },
  }));

export type SpeedtestTrackerResult = z.infer<typeof speedtestTrackerResultSchema>;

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

export const speedtestTrackerResultsCollectionSchema = z.object({
  data: z.array(speedtestTrackerResultSchema),
});

export type SpeedtestTrackerResultsCollection = z.infer<typeof speedtestTrackerResultsCollectionSchema>;

export interface SpeedtestTrackerDashboardData {
  /** The newest completed test, so a running or failed test does not hide the last known values. */
  latestResult: SpeedtestTrackerResult | null;
  /** All-time statistics; null before the first test. */
  stats: SpeedtestTrackerStats | null;
  /** The newest tests of any status, newest first. */
  recentResults: SpeedtestTrackerResult[];
}
