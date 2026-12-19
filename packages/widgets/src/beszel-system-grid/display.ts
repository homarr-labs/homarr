import type { BeszelSystemRow } from "../beszel/_shared/types";

export const isBeszelGridMetricVisible = (configured: boolean, isAdvanced: boolean, applicable = true) =>
  applicable && (isAdvanced || configured);

/**
 * Whether the system actually reported a GPU metric. Beszel summaries default a missing
 * GPU to 0, so the raw value alone cannot distinguish "GPU idle at 0%" from "no GPU".
 * Rows without reportedMetrics (older cache entries) fall back to the raw value.
 */
export const isBeszelGpuMetricApplicable = (system: Pick<BeszelSystemRow, "gpu" | "reportedMetrics">): boolean =>
  system.reportedMetrics?.gpu ?? system.gpu > 0;
