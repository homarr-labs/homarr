import type { IntegrationKind } from "@homarr/definitions";
import type { SystemHealthMonitoring } from "@homarr/integrations/types";

import {
  canSelectStorageVolumes,
  filterStorageVolumes,
  isSameStorageDevice,
  storageDeviceNamesMatch,
  storageVolumeNamesMatch,
} from "../filter-storage-volumes";

export interface HealthSystem {
  id: string;
  name: string;
  kind: IntegrationKind;
  health: SystemHealthMonitoring | null;
  updatedAt?: number;
  /** Configured sampling interval in seconds. */
  refreshInterval?: number;
  error?: string;
}

export interface SystemCapabilities {
  loadUnit: "load" | "percent" | "none";
  healthScope: "disk" | "pool" | "volume" | "none";
  updates: boolean;
  reboot: boolean;
}

export type HealthVerdict = "healthy" | "attention" | "unknown";

export interface HealthVolume {
  id: string;
  name: string;
  percent: number | null;
  used: number | null;
  free: number | null;
  total: number | null;
  health: HealthVerdict;
  temperature: number | null;
  fileSystem?: SystemHealthMonitoring["fileSystem"][number];
  smart?: SystemHealthMonitoring["smart"][number];
}

export interface HealthAlert {
  type: "reboot" | "updates" | "storage" | "cpu" | "memory" | "capacity";
  count: number;
}

export interface HealthSystemSnapshot {
  system: HealthSystem;
  displayName: string;
  capabilities: SystemCapabilities;
  available: boolean;
  cpuPercent: number | null;
  memory: { used: number; total: number; available: number; percent: number } | null;
  temperature: number | null;
  network: { up: number | null; down: number | null } | null;
  volumes: HealthVolume[];
  fullestVolume: HealthVolume | null;
  storageHealth: HealthVerdict;
  alerts: HealthAlert[];
}

const capabilities: Partial<Record<IntegrationKind, SystemCapabilities>> = {
  openmediavault: { loadUnit: "load", healthScope: "disk", updates: true, reboot: true },
  dashDot: { loadUnit: "percent", healthScope: "none", updates: false, reboot: false },
  truenas: { loadUnit: "none", healthScope: "pool", updates: false, reboot: false },
  unraid: { loadUnit: "none", healthScope: "disk", updates: false, reboot: false },
  glances: { loadUnit: "none", healthScope: "disk", updates: false, reboot: false },
  synology: { loadUnit: "load", healthScope: "volume", updates: true, reboot: true },
  mock: { loadUnit: "load", healthScope: "disk", updates: true, reboot: true },
};
const unknownCapabilities: SystemCapabilities = {
  loadUnit: "none",
  healthScope: "none",
  updates: false,
  reboot: false,
};

export function getSystemCapabilities(kind: IntegrationKind): SystemCapabilities {
  return capabilities[kind] ?? unknownCapabilities;
}

export function finiteReading(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function nonNegativeReading(value: number | null | undefined): number | null {
  const reading = finiteReading(value);
  if (reading === null || reading < 0) return null;
  return reading;
}

function percentageReading(value: number | null | undefined): number | null {
  const reading = nonNegativeReading(value);
  if (reading === null || reading > 100) return null;
  return reading;
}

/** Highest valid utilization represents a system with multiple GPUs. */
export function peakGpuUtilization(devices: SystemHealthMonitoring["gpu"]) {
  let peak: { utilization: number; name: string } | null = null;
  for (const device of devices) {
    const utilization = percentageReading(device.processorUtilization);
    if (utilization === null) continue;
    if (peak === null || utilization > peak.utilization) peak = { utilization, name: device.name };
  }
  return peak;
}

function byteReading(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  return nonNegativeReading(Number(value));
}

function memoryReading(health: SystemHealthMonitoring | null): HealthSystemSnapshot["memory"] {
  const used = nonNegativeReading(health?.memUsedInBytes);
  const available = nonNegativeReading(health?.memAvailableInBytes);
  if (used === null || available === null) return null;
  const total = used + available;
  if (!Number.isFinite(total) || total <= 0) return null;
  return { used, available, total, percent: (used / total) * 100 };
}

function healthVerdict(smart: HealthVolume["smart"]): HealthVerdict {
  if (smart?.healthy === true) return "healthy";
  if (smart?.healthy === false) return "attention";
  return "unknown";
}

function projectVolume(id: string, fileSystem: HealthVolume["fileSystem"], smart: HealthVolume["smart"]): HealthVolume {
  let name = smart?.deviceName ?? "";
  if (fileSystem) {
    name = fileSystem.deviceName;
    if (smart && isSameStorageDevice(smart.deviceName, fileSystem.deviceName)) name = smart.deviceName;
  }
  const used = byteReading(fileSystem?.used);
  const free = byteReading(fileSystem?.available);
  let total = nonNegativeReading(fileSystem?.size);
  if (total === null && used !== null && free !== null && Number.isFinite(used + free) && used + free > 0)
    total = used + free;
  return {
    id,
    name,
    percent: percentageReading(fileSystem?.percentage),
    used,
    free,
    total,
    health: healthVerdict(smart),
    temperature: finiteReading(smart?.temperature),
    fileSystem,
    smart,
  };
}

/** A view of one observation; missing metrics and unsupported verdicts remain unknown. */
export function projectHealthSystem(
  system: HealthSystem,
  visibleStorageVolumes?: string[],
  cpuThreshold = 90,
  memoryThreshold = 90,
  storageThreshold = 90,
  displayName = system.name,
): HealthSystemSnapshot {
  const health = system.health;
  const providerCapabilities = getSystemCapabilities(system.kind);
  const selection = canSelectStorageVolumes(system.kind) ? visibleStorageVolumes : undefined;
  const diskHealth = providerCapabilities.healthScope === "disk";
  const matchesFileSystem = diskHealth ? storageVolumeNamesMatch : Object.is;
  const matchesSmart = diskHealth ? storageDeviceNamesMatch : Object.is;
  const fileSystems = filterStorageVolumes(health?.fileSystem ?? [], selection, system.id, matchesFileSystem);
  const smartDevices = filterStorageVolumes(health?.smart ?? [], selection, system.id, matchesSmart);
  const matchedSmart = new Set<NonNullable<HealthVolume["smart"]>>();
  const volumes = fileSystems.map((fileSystem, index) => {
    const smart = smartDevices.find((device) => matchesSmart(device.deviceName, fileSystem.deviceName));
    if (smart) matchedSmart.add(smart);
    return projectVolume(`filesystem:${fileSystem.deviceName}:${index}`, fileSystem, smart);
  });
  for (const [index, smart] of smartDevices.entries()) {
    if (matchedSmart.has(smart)) continue;
    volumes.push(projectVolume(`smart:${smart.deviceName}:${index}`, undefined, smart));
  }
  let fullestVolume: HealthVolume | null = null;
  for (const volume of volumes) {
    if (volume.percent === null) continue;
    if (fullestVolume === null || volume.percent > (fullestVolume.percent ?? 0)) fullestVolume = volume;
  }
  const unhealthyDevices = smartDevices.filter((device) => device.healthy === false).length;
  let storageHealth: HealthVerdict = "unknown";
  if (unhealthyDevices > 0) storageHealth = "attention";
  else if (volumes.length > 0 && volumes.every((volume) => volume.health === "healthy")) storageHealth = "healthy";
  const cpuPercent = percentageReading(health?.cpuUtilization);
  const memory = memoryReading(health);
  let network: HealthSystemSnapshot["network"] = null;
  const up = nonNegativeReading(health?.network?.up);
  const down = nonNegativeReading(health?.network?.down);
  if (up !== null || down !== null) network = { up, down };
  const alerts: HealthAlert[] = [];
  if (providerCapabilities.reboot && health?.rebootRequired) alerts.push({ type: "reboot", count: 1 });
  const updates = nonNegativeReading(health?.availablePkgUpdates);
  if (providerCapabilities.updates && updates !== null && updates > 0) alerts.push({ type: "updates", count: updates });
  // Count reported devices, not namespace rows which may share one SMART controller.
  const fullVolumes = volumes.filter(
    (volume) => volume.health !== "attention" && isVolumeFull(volume, storageThreshold),
  );
  if (unhealthyDevices > 0) alerts.push({ type: "storage", count: unhealthyDevices });
  if (fullVolumes.length > 0) alerts.push({ type: "capacity", count: fullVolumes.length });
  if (cpuPercent !== null && cpuPercent >= cpuThreshold) alerts.push({ type: "cpu", count: 1 });
  if (memory && memory.percent >= memoryThreshold) alerts.push({ type: "memory", count: 1 });
  return {
    system,
    displayName,
    capabilities: providerCapabilities,
    available: health !== null,
    cpuPercent,
    memory,
    temperature: finiteReading(health?.cpuTemp),
    network,
    volumes,
    fullestVolume,
    storageHealth,
    alerts,
  };
}

export function isVolumeFull(volume: HealthVolume, threshold: number) {
  return volume.percent !== null && volume.percent >= threshold;
}
