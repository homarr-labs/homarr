import type { BeszelMetricOptions } from "@homarr/definitions/beszel";
import { beszelMetricOptionKeys } from "@homarr/definitions/beszel";

import { loadAvgColor, thresholdColor } from "../beszel/_shared/colors";
import type { SystemTableRow } from "./model";

export const beszelTableMetricOptionKeys = beszelMetricOptionKeys;

export const normalizeBeszelTableOptions = (options: Record<string, unknown>): Record<string, unknown> => {
  if (Array.isArray(options.columns)) return options;

  return {
    ...options,
    columns: beszelTableMetricOptionKeys.filter((key) => options[key] !== false),
  };
};

export const getBeszelTableVisibleMetricKeys = (
  options: Partial<BeszelMetricOptions> & { columns?: readonly string[] },
  width: number,
  isAdvanced: boolean,
) => {
  let enabled: readonly string[] = beszelTableMetricOptionKeys;
  if (!isAdvanced && options.columns) {
    enabled = [...new Set(options.columns)].filter((key) =>
      beszelTableMetricOptionKeys.some((allowed) => allowed === key),
    );
  } else if (!isAdvanced) {
    enabled = beszelTableMetricOptionKeys.filter((key) => options[key] !== false);
  }
  let budget = enabled.length;
  if (!isAdvanced) {
    if (width < 360) budget = 1;
    else if (width < 560) budget = 2;
    else if (width < 760) budget = 4;
  }

  return new Set(enabled.slice(0, budget));
};

// Compare different providers on the same utilization scale when core counts are known.
export function loadSortValue(row: SystemTableRow): number | null {
  const value = row.loadAvg?.[0];
  if (value == null) return null;
  if (row.loadUnit === "percent") return value;
  const capacity = row.threads ?? row.cores;
  if (row.loadUnit === "load" && capacity && capacity > 0) return (value / capacity) * 100;
  return null;
}

export function loadColor(row: SystemTableRow): string {
  const value = row.loadAvg?.[0];
  if (value == null) return "gray";
  if (row.loadUnit === "percent") return thresholdColor(value);
  const capacity = row.threads ?? row.cores;
  if (row.loadUnit === "load" && capacity && capacity > 0) return loadAvgColor(value, capacity);
  return "gray";
}

export function formatTableLoad(row: SystemTableRow): string {
  if (!row.loadAvg || row.loadUnit === "none") return "—";
  return row.loadAvg
    .map((value) => {
      if (value === null) return "—";
      if (row.loadUnit === "percent") return `${value.toFixed(1)}%`;
      return value.toFixed(2);
    })
    .join(" ");
}
