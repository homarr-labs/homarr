import type { RouterOutputs } from "@homarr/api";

export type SystemResults = RouterOutputs["widget"]["healthMonitoring"]["getSystemHealthStatus"];
type SystemResult = SystemResults[number];

interface SystemObservation<T> {
  current: SystemResult;
  lastReadingAt: number;
  receivedAt: number;
  items: T[];
}

export type SystemObservations<T> = Record<string, SystemObservation<T>>;

function isNewObservation<T>(prior: SystemObservation<T>, result: SystemResult, time: number, receivedAt: number) {
  const { current } = prior;
  if (result.sampleOrder !== undefined && current.sampleOrder !== undefined) {
    return result.sampleOrder > current.sampleOrder;
  }
  if (receivedAt < prior.receivedAt) return false;
  if (result.healthInfo === null) return !result.updatedAt || receivedAt > prior.receivedAt;
  if (current.healthInfo === null && current.updatedAt) return time > current.updatedAt.getTime();
  return time > prior.lastReadingAt;
}

export function reconcileSystemObservations<T>(
  previous: SystemObservations<T>,
  results: SystemResults | undefined,
  receivedAt: number,
  append: (
    source: SystemObservation<T> | undefined,
    health: SystemResult["healthInfo"],
    time: number,
  ) => T[] | undefined,
): SystemObservations<T> {
  if (!results) return previous;
  const next: SystemObservations<T> = {};
  let changed = false;
  for (const result of results) {
    const { integrationId, integrationName, healthInfo, updatedAt } = result;
    const prior = previous[integrationId];
    const time = new Date(updatedAt ?? 0).getTime();
    if (prior) {
      next[integrationId] = prior;
      if (updatedAt && prior.current === result) continue;
      if (prior.current.integrationName !== integrationName) {
        next[integrationId] = { ...prior, current: { ...prior.current, integrationName } };
        changed = true;
      }
      if (!isNewObservation(prior, result, time, receivedAt)) continue;
    }
    const failure = healthInfo === null;
    if (!Number.isFinite(time) || (!failure && time <= 0)) continue;
    const items = append(prior, healthInfo, time);
    if (!items || (items === prior?.items && (!failure || !updatedAt))) continue;
    next[integrationId] = {
      current: result,
      lastReadingAt: failure ? (prior?.lastReadingAt ?? 0) : time,
      receivedAt,
      items,
    };
    changed = true;
  }
  if (!changed && Object.keys(next).length === Object.keys(previous).length) return previous;
  return next;
}
