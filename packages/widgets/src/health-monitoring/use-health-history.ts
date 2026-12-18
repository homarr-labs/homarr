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

  const observations = reconcileSystemObservations(previous, results, queryUpdatedAt, (source, health, time) => {
    const timestamp = time || queryUpdatedAt;
    if (!Number.isFinite(timestamp) || timestamp <= 0) return;
    let history = source?.items ?? [];
    if (time > 0 && time <= (source?.lastReadingAt ?? 0)) {
      const last = history.at(-1);
      history = history.filter((sample) => sample.time < time || (health && sample === last && sample.unavailable));
    }
    return appendHealthSample(history, createHealthSample(timestamp, health), refreshInterval);
  });
  if (observations !== previous) setObservations(observations);

  useEffect(() => {
    if (!widgetStateRef) return;
    widgetStateRef.current ??= {};
    widgetStateRef.current.healthMonitoringObservations = observations;
  }, [observations, widgetStateRef]);

  return observations;
}
