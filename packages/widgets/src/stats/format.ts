import type { StatsUnit, StatsValue } from "@homarr/integrations/stats";
import type { useByteFormatter } from "@homarr/settings";

export const formatStatsValue = (
  value: StatsValue | undefined,
  unit: StatsUnit,
  compact: boolean,
  bytes: Pick<ReturnType<typeof useByteFormatter>, "formatBytes" | "formatByteRate">,
) => {
  if (value === null || value === undefined) return "—";
  if (typeof value !== "number") return String(value);
  if (!Number.isFinite(value)) return "—";
  if (unit === "bytes") return bytes.formatBytes(value);
  if (unit === "bytesPerSecond") return bytes.formatByteRate(value);
  const options: Intl.NumberFormatOptions = { maximumFractionDigits: 2 };
  if (compact) options.notation = "compact";
  const formatted = new Intl.NumberFormat(undefined, options).format(value);
  if (unit === "percent") return `${formatted}%`;
  if (unit === "seconds") return `${formatted} s`;
  if (unit === "milliseconds") return `${formatted} ms`;
  if (unit === "grams") return `${formatted} g`;
  if (unit === "celsius") return `${formatted} °C`;
  if (unit === "watts") return `${formatted} W`;
  if (unit === "kilowattHours") return `${formatted} kWh`;
  return formatted;
};
