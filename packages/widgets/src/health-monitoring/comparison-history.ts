import { toPreferredTemperature } from "../common/temperature";
import { historyWindowSeconds } from "./display";
import type { HealthOptions } from "./display";
import { finiteReading } from "./model";
import type { HealthSystemSnapshot } from "./model";

export type HistoryMetric = "cpu" | "memory" | "networkDown" | "networkUp" | "temperature";

export type HistoryPoint = { time: number; rawTime: string } & Record<string, number | string | null>;

export function hasHistoryReading(snapshot: HealthSystemSnapshot, metric: HistoryMetric, cutoff = 0) {
  return snapshot.system.history.some(
    (sample) => sample.time >= cutoff && Number.isFinite(sample.time) && finiteReading(sample[metric]) !== null,
  );
}

export function comparisonTimeDomain(
  snapshots: HealthSystemSnapshot[],
  window: HealthOptions["historyWindow"],
): [number, number] {
  let latest = 0;
  for (const snapshot of snapshots) latest = Math.max(latest, snapshot.system.history.at(-1)?.time ?? 0);
  return [latest - historyWindowSeconds(window) * 1000, latest];
}

export function comparisonHistory(
  snapshots: HealthSystemSnapshot[],
  metric: HistoryMetric,
  cutoff: number,
  fahrenheit: boolean,
) {
  const byTime = new Map<number, HistoryPoint>();
  let mostReadings = 0;
  for (const { system } of snapshots) {
    let readingCount = 0;
    for (const sample of system.history) {
      if (sample.time < cutoff || !Number.isFinite(sample.time)) continue;
      let point = byTime.get(sample.time);
      if (!point) {
        point = { time: sample.time, rawTime: new Date(sample.recordedAt ?? sample.time).toISOString() };
        byTime.set(sample.time, point);
      }
      const reading =
        metric === "temperature"
          ? toPreferredTemperature(sample.temperature, fahrenheit)
          : finiteReading(sample[metric]);
      if (reading !== null) readingCount++;
      point[system.id] = reading;
    }
    mostReadings = Math.max(mostReadings, readingCount);
  }
  return { data: [...byTime.values()].toSorted((left, right) => left.time - right.time), mostReadings };
}
