import type { MantineColor } from "@mantine/core";

import type { ContainerState } from ".";

export const containerStateColorMap = {
  created: "cyan",
  running: "green",
  paused: "yellow",
  restarting: "orange",
  exited: "red",
  removing: "pink",
  dead: "dark",
} satisfies Record<ContainerState, MantineColor>;

const percentageColor = (percentage: number): MantineColor => {
  if (percentage < 40) return "green";
  if (percentage < 60) return "yellow";
  if (percentage < 90) return "orange";
  return "red";
};

/**
 * Colors memory usage by its share of the container's memory limit.
 * Docker reports the host's total memory as the limit when the container has no cap.
 * Runtimes that report no limit (limit of 0) fall back to fixed MiB thresholds.
 */
export const memoryUsageColor = (usageBytes: number, limitBytes: number, state: string): MantineColor => {
  if (usageBytes === 0 && state !== "running") return "red";
  if (limitBytes > 0) return percentageColor((usageBytes / limitBytes) * 100);

  const mebibyteUsage = usageBytes / 1024 / 1024;
  if (mebibyteUsage < 128) return "green";
  if (mebibyteUsage < 256) return "yellow";
  if (mebibyteUsage < 512) return "orange";
  return "red";
};

export const cpuUsageColor = (number: number, state: string): MantineColor => {
  if (number === 0 && state !== "running") return "red";
  return percentageColor(number);
};

export const safeValue = (value?: number, fallback = 0): number =>
  value !== undefined && !isNaN(value) ? value : fallback;
