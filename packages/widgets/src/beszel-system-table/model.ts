import type { SystemHealthMonitoring, BeszelSystemRow } from "@homarr/integrations/types";
import type { HealthSystemSnapshot } from "../health-monitoring/model";
import { projectHealthSystem } from "../health-monitoring/model";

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
  statusLabel?: string;
  statusColor?: string;
  networkUp?: number | null;
  networkDown?: number | null;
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
  snapshot?: HealthSystemSnapshot,
): SystemTableRow {
  const projected =
    snapshot ??
    projectHealthSystem({
      id: integrationId,
      name,
      kind: "mock",
      health,
      history: [],
    });
  const load = health?.loadAverage;
  let loadAvg: [number, number, number] | null = null;
  const oneMinute = reading(load?.["1min"]);
  const fiveMinutes = reading(load?.["5min"]);
  const fifteenMinutes = reading(load?.["15min"]);
  if (oneMinute !== null && fiveMinutes !== null && fifteenMinutes !== null) {
    loadAvg = [oneMinute, fiveMinutes, fifteenMinutes];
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
    gpu: percent(health?.gpu.find((gpu) => gpu.processorUtilization !== null)?.processorUtilization),
    loadAvg,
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
