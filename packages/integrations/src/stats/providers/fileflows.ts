import { z } from "zod";

import type { StatsProvider } from "../types";

const fileCount = z.number().finite().int().nonnegative();

const fenrusDashboardSchema = z.object({
  Unprocessed: fileCount,
  Processing: fileCount,
  Processed: fileCount,
});

const fileflowsStatusSchema = z.object({
  queue: fileCount,
  processing: fileCount,
  processed: fileCount,
  time: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
});

export const fileflowsStatsProvider = {
  metrics: [
    { key: "queue", label: "Queued", unit: "count" },
    { key: "processing", label: "Processing", unit: "count" },
    { key: "processed", label: "Processed", unit: "count" },
    { key: "time", label: "Processing time", unit: "text" },
  ],
  async fetchAsync(context) {
    if (context.hasSecret("fenrusDashboardToken")) {
      const response = await context.requestAsync("/webhook/fenrus", { signal: context.signal });
      const dashboard = fenrusDashboardSchema.parse(response);
      return {
        queue: dashboard.Unprocessed,
        processing: dashboard.Processing,
        processed: dashboard.Processed,
        time: null,
      };
    }

    const response = await context.requestAsync("/api/status", { signal: context.signal });
    return fileflowsStatusSchema.parse(response);
  },
} satisfies StatsProvider;
