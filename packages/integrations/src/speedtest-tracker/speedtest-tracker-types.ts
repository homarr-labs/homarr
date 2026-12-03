import { z } from "zod/v4";

const createEnvelopeSchema = <T extends z.ZodType>(dataSchema: T) => z.object({ data: dataSchema });

const parseTimestamp = (timestamp: string): Date => new Date(timestamp.replace(" ", "T"));

export const speedtestTrackerResultSchema = z
  .object({
    id: z.number().int(),
    ping: z.number().nullable(),
    download_bits: z.number().int().nullish(),
    upload_bits: z.number().int().nullish(),
    healthy: z.boolean().nullable(),
    created_at: z.string(),
    data: z
      .object({ timestamp: z.iso.datetime({ offset: true }) })
      .optional()
      .catch(undefined),
  })
  .transform(({ data, ...result }) => ({
    ...result,
    created_at: parseTimestamp(data?.timestamp ?? result.created_at),
  }));

export type SpeedtestTrackerResult = z.infer<typeof speedtestTrackerResultSchema>;

export const speedtestTrackerLatestResultEnvelopeSchema = createEnvelopeSchema(speedtestTrackerResultSchema);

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
  meta: z.object({
    current_page: z.number().int(),
    last_page: z.number().int(),
    total: z.number().int(),
    per_page: z.number().int().optional(),
  }),
});

export type SpeedtestTrackerResultsCollection = z.infer<typeof speedtestTrackerResultsCollectionSchema>;

export interface SpeedtestTrackerDashboardData {
  latestResult: SpeedtestTrackerResult | null;
  stats: SpeedtestTrackerStats | null;
  recentResults: SpeedtestTrackerResult[];
}
