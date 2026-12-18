"use client";

import { useEffect, useState } from "react";

import { isRecord } from "@homarr/common";

import { reconcileSystemObservations } from "../common/system-observations";
import type { SystemObservations, SystemResults } from "../common/system-observations";
import type { WidgetComponentProps } from "../definition";
import { appendHealthSample, createHealthSample } from "./model";
import type { HealthSample } from "./model";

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

  const observations = reconcileSystemObservations(
    previous,
    results,
    queryUpdatedAt,
    (source, health, time, elapsed) => {
      const timestamp = time || queryUpdatedAt;
      if (!Number.isFinite(timestamp) || timestamp <= 0) return;
      let history = source?.items ?? [];
      const last = history.at(-1);
      if (last && timestamp <= last.time) {
        const interval = elapsed && elapsed > 0 ? elapsed : refreshInterval * 1000;
        const shift = last.time - timestamp + interval;
        history = history.map((sample) => ({
          ...sample,
          recordedAt: sample.recordedAt ?? sample.time,
          time: sample.time - shift,
        }));
      }
      return appendHealthSample(history, createHealthSample(timestamp, health), refreshInterval);
    },
  );
  if (observations !== previous) setObservations(observations);

  useEffect(() => {
    if (!widgetStateRef) return;
    widgetStateRef.current ??= {};
    widgetStateRef.current.healthMonitoringObservations = observations;
  }, [observations, widgetStateRef]);

  return observations;
}
