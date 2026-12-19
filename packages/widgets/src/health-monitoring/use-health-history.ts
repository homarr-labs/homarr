"use client";

import { useEffect, useState } from "react";

import { isRecord } from "@homarr/common";

import { reconcileSystemObservations } from "../common/system-observations";
import type { SystemObservations, SystemResults } from "../common/system-observations";
import type { WidgetComponentProps } from "../definition";
import { appendHealthSample, createHealthSample } from "./model";
import type { HealthSample } from "./model";

function shiftSamples(items: HealthSample[], offset: number) {
  return items.map((sample) => ({
    ...sample,
    recordedAt: sample.recordedAt ?? sample.time,
    time: sample.time + offset,
  }));
}

export function useHealthHistory(
  results: SystemResults | undefined,
  queryUpdatedAt: number,
  widgetStateRef: WidgetComponentProps<"healthMonitoring">["widgetStateRef"],
  refreshInterval: number,
) {
  const [previous, setObservations] = useState<SystemObservations<HealthSample>>(() => {
    const stored = widgetStateRef?.current?.healthMonitoringObservations;
    if (isRecord(stored)) return stored as SystemObservations<HealthSample>;
    return {};
  });

  let shift = 0;
  let latest: number | undefined;
  const reconcile = (history: SystemObservations<HealthSample>) =>
    reconcileSystemObservations(history, results, queryUpdatedAt, (source, health, time, elapsed) => {
      const timestamp = time || queryUpdatedAt;
      if (!Number.isFinite(timestamp) || timestamp <= 0) return;
      let items = source?.items ?? [];
      const last = items.at(-1);
      if (last && timestamp <= last.time) {
        latest ??= Math.max(...Object.values(previous).map((entry) => entry.items.at(-1)?.time ?? 0));
        const interval = elapsed && elapsed > 0 ? elapsed : refreshInterval * 1000;
        shift = Math.max(shift, Math.max(last.time + interval, latest + 1) - timestamp);
        return;
      }
      if (last?.recordedAt !== undefined && elapsed && timestamp > last.recordedAt) {
        const correction = Math.min(last.recordedAt, timestamp - elapsed) - last.time;
        if (correction > 0) items = shiftSamples(items, correction);
      }
      return appendHealthSample(items, createHealthSample(timestamp, health), refreshInterval);
    });

  let observations = reconcile(previous);
  if (shift > 0) {
    const shifted: SystemObservations<HealthSample> = {};
    for (const [id, source] of Object.entries(previous)) {
      shifted[id] = { ...source, items: shiftSamples(source.items, -shift) };
    }
    observations = reconcile(shifted);
  }
  if (observations !== previous) setObservations(observations);

  useEffect(() => {
    if (!widgetStateRef) return;
    widgetStateRef.current ??= {};
    widgetStateRef.current.healthMonitoringObservations = observations;
  }, [observations, widgetStateRef]);

  return observations;
}
