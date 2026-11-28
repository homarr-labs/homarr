import type { SystemHealthMonitoring, BeszelSystemRow } from "@homarr/integrations/types";

/** The same accessors are used for Beszel and system-health providers. */
export type SystemTableRow = Omit<
  BeszelSystemRow,
  "status" | "cpu" | "memory" | "disk" | "gpu" | "netBytes" | "services" | "uptime" | "cores" | "memoryTotal"
> & {
  rowKey: string;
  integrationId: string;
  integrationName: string;
  status: BeszelSystemRow["status"] | null;
  cpu: number | null;
  memory: number | null;
  disk: number | null;
  gpu: number | null;
  netBytes: number | null;
  services: number | null;
  uptime: number | null;
  cores: number | null;
  memoryTotal: number | null;
  beszel: BeszelSystemRow | null;
};

const reading = (value: number | null | undefined): number | null => {
  if (value == null || !Number.isFinite(value) || value < 0) return null;
  return value;
};
const percent = (value: number | null | undefined): number | null => {
  const result = reading(value);
  if (result === null || result > 100) return null;
  return result;
};

export function beszelSystemTableRow(
  integrationId: string,
  integrationName: string,
  system: BeszelSystemRow,
): SystemTableRow {
  return { ...system, rowKey: `${integrationId}:${system.id}`, integrationId, integrationName, beszel: system };
}

export function healthSystemTableRow(
  integrationId: string,
  integrationName: string,
  health: SystemHealthMonitoring | null,
  name = integrationName,
): SystemTableRow {
  const used = reading(health?.memUsedInBytes);
  const available = reading(health?.memAvailableInBytes);
  let memoryTotal: number | null = null;
  let memory: number | null = null;
  if (used !== null && available !== null && used + available > 0 && Number.isFinite(used + available)) {
    memoryTotal = used + available;
    memory = (used / memoryTotal) * 100;
  }
  const volumes = (health?.fileSystem ?? [])
    .map((volume) => percent(volume.percentage))
    .filter((value): value is number => value !== null);
  const load = health?.loadAverage;
  let loadAvg: [number, number, number] | null = null;
  if (load && reading(load["1min"]) !== null && reading(load["5min"]) !== null && reading(load["15min"]) !== null) {
    loadAvg = [load["1min"]!, load["5min"]!, load["15min"]!];
  }
  const up = reading(health?.network?.up);
  const down = reading(health?.network?.down);
  let netBytes: number | null = null;
  if (up !== null && down !== null) netBytes = up + down;
  return {
    id: integrationId,
    rowKey: integrationId,
    integrationId,
    integrationName,
    name,
    status: null,
    cpu: percent(health?.cpuUtilization),
    memory,
    memoryTotal,
    disk: volumes.length ? Math.max(...volumes) : null,
    extraFilesystems: {},
    gpu: percent(health?.gpu.find((gpu) => gpu.processorUtilization !== null)?.processorUtilization),
    loadAvg,
    netBytes,
    temp: health?.cpuTemp != null && Number.isFinite(health.cpuTemp) ? health.cpuTemp : null,
    battery: null,
    services: null,
    uptime: reading(health?.uptime),
    agentVersion: "",
    hostname: "",
    osName: "",
    cpuModel: health?.cpuModelName ?? "",
    cores: health?.cpuCores?.length ?? null,
    beszel: null,
  };
}
