import type { IntegrationKind } from "@homarr/definitions";
import type { SystemHealthMonitoring, BeszelSystemRow } from "@homarr/integrations/types";
import type { HealthSystemSnapshot } from "../health-monitoring/model";
import { peakGpuUtilization, projectHealthSystem } from "../health-monitoring/model";

/** The same accessors are used for Beszel and system-health providers. */
export type SystemTableRow = Omit<
  BeszelSystemRow,
  | "status"
  | "cpu"
  | "memory"
  | "disk"
  | "gpu"
  | "netBytes"
  | "services"
  | "uptime"
  | "cores"
  | "memoryTotal"
  | "loadAvg"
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
  loadUnit: "load" | "percent" | "none";
  loadAvg: [number | null, number | null, number | null] | null;
  statusLabel?: string;
  statusColor?: string;
  networkUp?: number | null;
  networkDown?: number | null;
};

const reading = (value: number | null | undefined): number | null => {
  if (value == null || !Number.isFinite(value) || value < 0) return null;
  return value;
};

export function beszelSystemTableRow(
  integrationId: string,
  integrationName: string,
  system: BeszelSystemRow,
): SystemTableRow {
  return {
    ...system,
    rowKey: `${integrationId}:${system.id}`,
    integrationId,
    integrationName,
    beszel: system,
    loadUnit: "load",
  };
}

export function healthSystemTableRow(
  integrationId: string,
  integrationName: string,
  health: SystemHealthMonitoring | null,
  name = integrationName,
  snapshot?: HealthSystemSnapshot,
  kind: IntegrationKind = "mock",
): SystemTableRow {
  const projected =
    snapshot ??
    projectHealthSystem({
      id: integrationId,
      name,
      kind,
      health,
      history: [],
    });
  const load = health?.loadAverage;
  let loadAvg: SystemTableRow["loadAvg"] = null;
  if (load && projected.capabilities.loadUnit !== "none") {
    const values: [number | null, number | null, number | null] = [
      reading(load["1min"]),
      reading(load["5min"]),
      reading(load["15min"]),
    ];
    if (projected.capabilities.loadUnit === "percent") {
      for (const [index, value] of values.entries()) {
        if (value !== null && value > 100) values[index] = null;
      }
    }
    if (values.some((value) => value !== null)) loadAvg = values;
  }
  const up = reading(health?.network?.up);
  const down = reading(health?.network?.down);
  let netBytes: number | null = null;
  if (up !== null || down !== null) netBytes = (up ?? 0) + (down ?? 0);
  return {
    id: integrationId,
    rowKey: integrationId,
    integrationId,
    integrationName,
    name,
    status: health ? "up" : "down",
    cpu: projected.cpuPercent,
    memory: projected.memory?.percent ?? null,
    memoryTotal: projected.memory?.total ?? null,
    disk: projected.fullestVolume?.percent ?? null,
    extraFilesystems: {},
    gpu: peakGpuUtilization(health?.gpu ?? [])?.utilization ?? null,
    loadAvg,
    loadUnit: projected.capabilities.loadUnit,
    netBytes,
    networkUp: up,
    networkDown: down,
    temp: projected.temperature,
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
