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
    if (prior) {
      next[integrationId] = prior;
      if (receivedAt < prior.receivedAt || (updatedAt && prior.current === result)) continue;
      if (prior.current.integrationName !== integrationName) {
        next[integrationId] = { ...prior, current: { ...prior.current, integrationName } };
        changed = true;
      }
    }
    const lastReadingAt = prior?.lastReadingAt ?? 0;
    const time = new Date(updatedAt ?? 0).getTime();
    if (!Number.isFinite(time)) continue;
    const failure = healthInfo === null;
    const undatedFailure = failure && !updatedAt;
    const newerResponse = Boolean(updatedAt) && receivedAt > (prior?.receivedAt ?? 0);
    const surfaced = failure && newerResponse;
    const failedAt = prior?.current.healthInfo === null ? prior.current.updatedAt?.getTime() : undefined;
    const resumed =
      newerResponse && !failure && failedAt !== undefined && (result.sampledDuringPoll ?? time > failedAt);
    if (!undatedFailure && !surfaced && !resumed && time <= Math.max(lastReadingAt, failedAt ?? 0)) continue;

    const items = append(prior, healthInfo, time);
    if (!items || (items === prior?.items && !surfaced)) continue;
    next[integrationId] = {
      current: result,
      lastReadingAt: failure ? lastReadingAt : time,
      receivedAt: Math.max(receivedAt, prior?.receivedAt ?? 0),
      items,
    };
    changed = true;
  }
  if (!changed && Object.keys(next).length === Object.keys(previous).length) return previous;
  return next;
}
