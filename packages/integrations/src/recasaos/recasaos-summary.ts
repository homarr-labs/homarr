import { z } from "zod/v4";

import { storageDeviceNamesMatch, withoutDevicePrefix } from "@homarr/common/storage";

import type { SystemHealthMonitoring } from "../interfaces/health-monitoring/health-monitoring-types";

// Only the fields the mapping reads are declared; anything else a box sends is ignored.
const list = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((value) => value ?? []);

const nonNegative = z.number().nonnegative().nullish();
const percentage = z.number().min(0).max(100).nullish();

export const recasaosSummarySchema = z.object({
  schema: z.literal(1),
  version: z.string().nullish(),
  update: z.object({ available: z.boolean().nullish() }).nullish(),
  uptime_seconds: nonNegative,
  reboot_required: z.boolean().nullish(),
  load: z.object({ "1": nonNegative, "5": nonNegative, "15": nonNegative }).nullish(),
  cpu: z
    .object({
      model: z.string().nullish(),
      percent: percentage,
      cores: list(percentage),
      temperature: z.number().nullish(),
    })
    .nullish(),
  memory: z.object({ total: nonNegative, used: nonNegative }).nullish(),
  network: z.object({ up: nonNegative, down: nonNegative }).nullish(),
  gpu: list(
    z.object({
      id: z.string(),
      name: z.string(),
      load: percentage,
      memory_used: nonNegative,
      memory_total: nonNegative,
      temperature: z.number().nullish(),
    }),
  ),
  volumes: list(
    z.object({
      name: z.string(),
      mount_point: z.string().nullish(),
      disk: z.string().nullish(),
      size: nonNegative,
      used: nonNegative,
      available: nonNegative,
    }),
  ),
  disks: list(
    z.object({
      name: z.string().min(1),
      temperature: z.number().nullish(),
      smart: z.string().nullish(),
      healthy: z.boolean().nullish(),
    }),
  ),
});

export type ReCasaOSSummary = z.infer<typeof recasaosSummarySchema>;

type Disk = ReCasaOSSummary["disks"][number];

function smartReading(disk: Disk, deviceName: string) {
  const overallStatus = disk.smart?.trim() ?? "";
  const verdict = overallStatus.toLowerCase();
  let healthy: boolean | null = null;
  if (verdict === "passed") healthy = disk.healthy ?? null;
  if (verdict === "failed") healthy = false;
  return {
    deviceName,
    physicalDeviceName: disk.name,
    temperature: disk.temperature ?? null,
    overallStatus,
    healthy,
  };
}

function mapStorage(summary: ReCasaOSSummary) {
  const disks = new Map(summary.disks.map((disk) => [withoutDevicePrefix(disk.name), disk]));
  const volumes = summary.volumes.flatMap(({ name, disk, mount_point, size, used, available }) => {
    if (size == null || used == null || available == null) return [];
    return [{ name, disk: withoutDevicePrefix(disk ?? ""), mountPoint: mount_point, size, used, available }];
  });
  const mounted = new Set(volumes.map((volume) => volume.disk));
  const standalone = summary.disks.filter((disk) => !mounted.has(withoutDevicePrefix(disk.name)));
  const reserved = new Set([...volumes, ...standalone].map(({ name }) => withoutDevicePrefix(name)));
  const smart: SystemHealthMonitoring["smart"] = [];

  const fileSystem = volumes.map((volume, index) => {
    const ambiguous = volumes.some(
      (other) =>
        other !== volume &&
        (other.name === volume.name ||
          (other.disk !== volume.disk && storageDeviceNamesMatch(other.name, volume.name))),
    );
    let deviceName = volume.name;
    if (ambiguous || standalone.some((disk) => storageDeviceNamesMatch(disk.name, volume.name))) {
      const base = `${volume.name} (${volume.mountPoint || index + 1})`;
      deviceName = base;
      for (let suffix = 2; reserved.has(withoutDevicePrefix(deviceName)); suffix++) {
        deviceName = `${base} ${suffix}`;
      }
      reserved.add(withoutDevicePrefix(deviceName));
    }
    const disk = disks.get(volume.disk);
    if (disk) smart.push(smartReading(disk, deviceName));
    return {
      deviceName,
      hasMatchingDisk: disk !== undefined,
      used: String(volume.used),
      available: String(volume.available),
      size: volume.size,
      percentage: volume.size > 0 ? (volume.used / volume.size) * 100 : 0,
    };
  });
  for (const disk of standalone) smart.push(smartReading(disk, disk.name));
  return { fileSystem, smart };
}

export const toSystemHealthMonitoring = (summary: ReCasaOSSummary): SystemHealthMonitoring => {
  const { cpu, memory, network, load, update } = summary;
  let memAvailableInBytes = null;
  if (memory?.total != null && memory.used != null) memAvailableInBytes = Math.max(memory.total - memory.used, 0);
  return {
    version: summary.version ?? "",
    cpuModelName: cpu?.model ?? "",
    cpuUtilization: cpu?.percent ?? null,
    cpuCores: (cpu?.cores ?? []).flatMap((utilization, id) => (utilization == null ? [] : [{ id, utilization }])),
    memUsedInBytes: memory?.used ?? null,
    memAvailableInBytes,
    memTotalInBytes: memory?.total ?? undefined,
    uptime: summary.uptime_seconds ?? null,
    network: network?.up != null && network.down != null ? { up: network.up, down: network.down } : null,
    loadAverage: load ? { "1min": load["1"] ?? null, "5min": load["5"] ?? null, "15min": load["15"] ?? null } : null,
    rebootRequired: summary.reboot_required ?? null,
    // ReCasaOS reports whether an update exists, not a package count
    availablePkgUpdates: update?.available == null ? null : Number(update.available),
    cpuTemp: cpu?.temperature ?? undefined,
    ...mapStorage(summary),
    gpu: summary.gpu.flatMap((gpu) => {
      let memoryUtilization = null;
      if (gpu.memory_used != null && gpu.memory_total != null && gpu.memory_total > 0) {
        memoryUtilization = (gpu.memory_used / gpu.memory_total) * 100;
      }
      if (gpu.load == null && memoryUtilization === null && gpu.temperature == null) return [];
      return [
        {
          gpuId: gpu.id,
          name: gpu.name,
          processorUtilization: gpu.load ?? null,
          memoryUtilization,
          temperature: gpu.temperature ?? null,
          fanSpeed: null,
        },
      ];
    }),
  };
};
