import { z } from "zod/v4";

import type { SystemHealthMonitoring } from "../interfaces/health-monitoring/health-monitoring-types";

// Only the fields the mapping reads are declared; anything else a box sends is ignored.
const list = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((value) => value ?? []);

export const recasaosSummarySchema = z.object({
  schema: z.literal(1),
  version: z.string().nullable(),
  update: z.object({ available: z.boolean() }).nullable(),
  uptime_seconds: z.number().nullable(),
  reboot_required: z.boolean(),
  load: z.object({ "1": z.number(), "5": z.number(), "15": z.number() }).nullable(),
  cpu: z
    .object({
      model: z.string().nullable(),
      percent: z.number(),
      cores: z.array(z.number()).nullable(),
      temperature: z.number().nullable(),
    })
    .nullable(),
  memory: z.object({ total: z.number(), used: z.number() }).nullable(),
  network: z.object({ up: z.number(), down: z.number() }).nullable(),
  gpu: list(
    z.object({
      id: z.string(),
      name: z.string(),
      load: z.number().nullable(),
      memory_used: z.number().nullable(),
      memory_total: z.number().nullable(),
      temperature: z.number().nullable(),
    }),
  ),
  volumes: list(
    z.object({
      name: z.string(),
      mount_point: z.string().nullish(),
      disk: z.string().nullish(),
      size: z.number(),
      used: z.number(),
      available: z.number(),
    }),
  ),
  disks: list(
    z.object({ name: z.string(), temperature: z.number().nullable(), smart: z.string(), healthy: z.boolean() }),
  ),
});

export type ReCasaOSSummary = z.infer<typeof recasaosSummarySchema>;

// The disk a partition-like name stands for, as the widgets read it (sda1 -> sda, nvme0n1p2 -> nvme0n1)
const partitionBaseName = (name: string) =>
  name.replace(
    /^(\/dev\/)?((?:sd|vd)[a-z]+)[0-9]+$|^(\/dev\/)?((?:nvme[0-9]+n[0-9]+|mmcblk[0-9]+))p[0-9]+$/,
    "$1$2$3$4",
  );

export const toSystemHealthMonitoring = (summary: ReCasaOSSummary): SystemHealthMonitoring => {
  const { cpu, memory } = summary;
  if (cpu === null || memory === null) {
    throw new Error("ReCasaOS could not read CPU and memory usage");
  }

  // The widgets join SMART to a file system by name and treat partitions of one disk as the same device
  // (sda1 and sda2 both mean sda). A name two volumes share, or a name that reads as a partition of the
  // same disk as a volume on another disk, gets each one's mount point. A generated name never takes a name
  // another volume already has.
  const names = summary.volumes.map((volume) => volume.name);
  const takenNames = new Set(names);
  const volumes = summary.volumes.map((volume, index) => {
    const isAmbiguous = summary.volumes.some(
      (other) =>
        other !== volume &&
        (other.name === volume.name ||
          (other.disk !== volume.disk && partitionBaseName(other.name) === partitionBaseName(volume.name))),
    );
    if (!isAmbiguous) {
      return { ...volume, deviceName: volume.name };
    }
    const generatedName = `${volume.name} (${volume.mount_point ?? index + 1})`;
    let deviceName = generatedName;
    for (let suffix = 2; takenNames.has(deviceName); suffix++) {
      deviceName = `${generatedName} ${suffix}`;
    }
    takenNames.add(deviceName);
    return { ...volume, deviceName };
  });

  return {
    version: summary.version ?? "",
    cpuModelName: cpu.model ?? "",
    cpuUtilization: cpu.percent,
    cpuCores: (cpu.cores ?? []).map((utilization, index) => ({ id: index, utilization })),
    memUsedInBytes: memory.used,
    memAvailableInBytes: Math.max(memory.total - memory.used, 0),
    uptime: summary.uptime_seconds ?? 0,
    network: summary.network,
    loadAverage: summary.load && { "1min": summary.load["1"], "5min": summary.load["5"], "15min": summary.load["15"] },
    rebootRequired: summary.reboot_required,
    // ReCasaOS reports whether an update exists, not a package count
    availablePkgUpdates: summary.update?.available ? 1 : 0,
    cpuTemp: cpu.temperature ?? undefined,
    fileSystem: volumes.map((volume) => ({
      deviceName: volume.deviceName,
      used: String(volume.used),
      available: String(volume.available),
      size: volume.size,
      percentage: volume.size > 0 ? (volume.used / volume.size) * 100 : 0,
    })),
    // Each SMART entry carries the device name of its volume's file system entry
    smart: volumes.flatMap((volume) => {
      const disk = summary.disks.find((candidate) => candidate.name === volume.disk);
      return disk
        ? [
            {
              deviceName: volume.deviceName,
              temperature: disk.temperature,
              overallStatus: disk.smart,
              healthy: disk.healthy,
            },
          ]
        : [];
    }),
    // A GPU with neither load nor memory figures is left out rather than shown as idle
    gpu: summary.gpu
      .filter((gpu) => gpu.load !== null || (gpu.memory_used !== null && (gpu.memory_total ?? 0) > 0))
      .map((gpu) => ({
        gpuId: gpu.id,
        name: gpu.name,
        processorUtilization: gpu.load ?? 0,
        memoryUtilization:
          gpu.memory_total !== null && gpu.memory_total > 0 ? ((gpu.memory_used ?? 0) / gpu.memory_total) * 100 : 0,
        temperature: gpu.temperature,
        fanSpeed: null,
      })),
  };
};
