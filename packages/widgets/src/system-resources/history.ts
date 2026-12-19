import type { SystemHealthMonitoring } from "@homarr/integrations";

import { reconcileSystemObservations } from "../common/system-observations";
import type { SystemObservations, SystemResults } from "../common/system-observations";
import type { DiskSample } from "./chart/disk-chart";

export type ChartItem = {
  cpu: number | null;
  cpuCores: NonNullable<SystemHealthMonitoring["cpuCores"]>;
  memory: number | null;
  gpu: number | null;
  network: { up: number; down: number } | null;
  disks: DiskSample[];
};

export const toChartItem = (
  healthInfo: {
    cpuUtilization: number | null;
    cpuCores?: SystemHealthMonitoring["cpuCores"];
    memUsedInBytes: number | null;
    gpu: { processorUtilization: number | null }[];
    network: { up: number; down: number } | null;
    fileSystem?: DiskSample[];
  } | null,
): ChartItem => {
  if (healthInfo === null) return { cpu: null, cpuCores: [], memory: null, gpu: null, network: null, disks: [] };
  const gpuSamples = healthInfo.gpu
    .map(({ processorUtilization }) => processorUtilization)
    .filter((value) => value !== null);
  let gpu = null;
  if (gpuSamples.length > 0) gpu = gpuSamples.reduce((sum, usage) => sum + usage, 0) / gpuSamples.length;
  return {
    cpu: healthInfo.cpuUtilization,
    cpuCores: (healthInfo.cpuCores ?? [])
      .filter((core) => Number.isFinite(core.utilization))
      .map((core) => ({ ...core, utilization: Math.min(100, Math.max(0, core.utilization)) })),
    memory: healthInfo.memUsedInBytes,
    gpu,
    network: healthInfo.network,
    disks: [
      ...new Map(
        (healthInfo.fileSystem ?? [])
          .filter((disk) => Number.isFinite(disk.percentage))
          .map((disk) => [disk.deviceName, disk] as const),
      ).values(),
    ],
  };
};

export const appendBoundedHistory = (history: ChartItem[], item: ChartItem, limit: number): ChartItem[] =>
  [...history, item].slice(-limit);

export const getNetworkHistory = (items: readonly ChartItem[]) => items.map((item) => item.network);

export interface ResourceHistories {
  selectionKey: string;
  sources: SystemObservations<ChartItem>;
}

export function updateResourceHistories(
  previous: ResourceHistories,
  selectionKey: string,
  results: SystemResults | undefined,
  receivedAt: number,
  limit: number,
): ResourceHistories {
  const prior = selectionKey === previous.selectionKey ? previous.sources : {};
  const sources = reconcileSystemObservations(prior, results, receivedAt, (source, health) => {
    if (source?.current.healthInfo === null && health === null) return source.items;
    return appendBoundedHistory(source?.items ?? [], toChartItem(health), limit);
  });
  if (sources === previous.sources) return previous;
  return { selectionKey, sources };
}
