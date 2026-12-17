import type { IntegrationKind } from "@homarr/definitions";
import { getIntegrationName } from "@homarr/definitions";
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
  | "reportedMetrics"
> & {
  rowKey: string;
  integrationId: string;
  integrationKind: IntegrationKind;
  integrationName: string;
  sourceLabel?: string;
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
  statusDetail?: string;
  statusColor?: string;
  networkUp?: number | null;
  networkDown?: number | null;
};

const reading = (value: number | null | undefined): number | null => {
  if (value == null || !Number.isFinite(value) || value < 0) return null;
  return value;
};

function beszelReading(value: number, reported: boolean | undefined) {
  // Older summaries used zero when the provider omitted the measurement.
  if (reported === false || (reported === undefined && value === 0)) return null;
  return reading(value);
}

export function beszelSystemTableRow(
  integrationId: string,
  integrationName: string,
  system: BeszelSystemRow,
  integrationKind: IntegrationKind = "beszel",
): SystemTableRow {
  const { reportedMetrics, ...readings } = system;
  const row: SystemTableRow = {
    ...readings,
    rowKey: `${integrationId}:${system.id}`,
    integrationId,
    integrationKind,
    integrationName,
    cores: reportedMetrics?.cores === false ? null : system.cores,
    gpu: beszelReading(system.gpu, reportedMetrics?.gpu),
    netBytes: beszelReading(system.netBytes, reportedMetrics?.netBytes),
    services: beszelReading(system.services, reportedMetrics?.services),
    beszel: system,
    loadUnit: "load",
  };
  if (reportedMetrics?.sample !== false) return row;
  return {
    ...row,
    cpu: null,
    memory: null,
    disk: null,
    gpu: null,
    loadAvg: null,
    netBytes: null,
    temp: null,
    battery: null,
    services: null,
    uptime: null,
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
    integrationKind: projected.system.kind,
    integrationName,
    name,
    status: health ? "up" : "down",
    cpu: projected.cpuPercent,
    memory: projected.memory?.percent ?? null,
    memoryTotal: reading(health?.memTotalInBytes) || projected.memory?.total || null,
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
    cores: health?.cpuCoreCount === undefined ? health?.cpuCores?.length || null : health.cpuCoreCount,
    beszel: null,
  };
}

export function labelDuplicateSystemTableRows(rows: SystemTableRow[]): SystemTableRow[] {
  const groups = new Map<string, SystemTableRow[]>();
  for (const row of rows) {
    const group = groups.get(row.name);
    if (group) group.push(row);
    else groups.set(row.name, [row]);
  }

  const labels = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const sourceCounts = new Map<string, number>();
    const detailCounts = new Map<string, number>();
    for (const row of group) {
      sourceCounts.set(row.integrationName, (sourceCounts.get(row.integrationName) ?? 0) + 1);
    }
    for (const row of group) {
      let label = row.integrationName;
      if ((sourceCounts.get(label) ?? 0) > 1) {
        label += ` · ${getIntegrationName(row.integrationKind)}`;
        if (row.hostname && row.hostname !== row.name) label += ` · ${row.hostname}`;
      }
      labels.set(row.rowKey, label);
      detailCounts.set(label, (detailCounts.get(label) ?? 0) + 1);
    }
    for (const row of group) {
      const label = labels.get(row.rowKey);
      if (label && (detailCounts.get(label) ?? 0) > 1) labels.set(row.rowKey, `${label} · ${row.rowKey}`);
    }
  }

  return rows.map((row) => {
    const sourceLabel = labels.get(row.rowKey);
    if (sourceLabel) return { ...row, sourceLabel };
    return row;
  });
}
