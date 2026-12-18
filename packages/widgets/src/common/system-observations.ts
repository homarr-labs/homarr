import { replaceEqualDeep } from "@tanstack/react-query";

import type { RouterOutputs } from "@homarr/api";

export type SystemResults = RouterOutputs["widget"]["healthMonitoring"]["getSystemHealthStatus"];
type SystemResult = SystemResults[number];

const deliveries = new WeakMap<SystemResults, number>();

export function shareSystemResults(previous: unknown, incoming: unknown) {
  if (Array.isArray(previous) && Array.isArray(incoming) && incoming.some((result: SystemResult) => result.deferred)) {
    const retained = new Map(previous.map((result: SystemResult) => [result.integrationId, result]));
    incoming = incoming.map((result: SystemResult) => {
      if (!result.deferred) return result;
      const prior = retained.get(result.integrationId);
      if (!prior) return result;
      return { ...result, healthInfo: prior.healthInfo, updatedAt: prior.updatedAt };
    });
  }
  const results = replaceEqualDeep(previous, incoming);
  if (Array.isArray(results) && !deliveries.has(results)) {
    deliveries.set(results, performance.timeOrigin + performance.now());
  }
  return results;
}

interface SystemObservation<T> {
  current: SystemResult;
  supersededSample: SystemResult["supersededSample"];
  lastReadingAt: number;
  receivedAt: number;
  items: T[];
}

export type SystemObservations<T> = Record<string, SystemObservation<T>>;

function isNewObservation<T>(prior: SystemObservation<T>, result: SystemResult, time: number, receivedAt: number) {
  const { current, supersededSample } = prior;
  if (
    supersededSample &&
    result.sampleOrigin === supersededSample.origin &&
    result.sampleOrder !== undefined &&
    result.sampleOrder <= supersededSample.order
  )
    return false;
  if (result.sampleOrder !== undefined && current.sampleOrder !== undefined) {
    if (
      result.sampleOrigin !== undefined &&
      current.sampleOrigin !== undefined &&
      result.sampleOrigin !== current.sampleOrigin
    ) {
      if (receivedAt <= prior.receivedAt) return false;
      if (result.localFallback && (current.healthInfo !== null || result.sampleAgeMs === undefined)) return false;
      if (result.sampleAgeMs !== undefined) {
        const previousTime = prior.receivedAt - (current.sampleAgeMs ?? 0);
        return result.sampleAgeMs >= 0 && receivedAt - result.sampleAgeMs > previousTime;
      }
    }
    return result.sampleOrder > current.sampleOrder;
  }
  if (receivedAt < prior.receivedAt) return false;
  if (result.healthInfo === null) return !result.updatedAt || receivedAt > prior.receivedAt;
  if (current.healthInfo === null && current.updatedAt) {
    if (current.sampleOrder !== undefined) return receivedAt > prior.receivedAt && time !== prior.lastReadingAt;
    return time > current.updatedAt.getTime();
  }
  return time > prior.lastReadingAt;
}

export function reconcileSystemObservations<T>(
  previous: SystemObservations<T>,
  results: SystemResults | undefined,
  queryUpdatedAt: number,
  append: (
    source: SystemObservation<T> | undefined,
    health: SystemResult["healthInfo"],
    time: number,
    elapsed: number | undefined,
  ) => T[] | undefined,
): SystemObservations<T> {
  if (!results) return previous;
  const receivedAt = deliveries.get(results) ?? queryUpdatedAt;
  const next: SystemObservations<T> = {};
  let changed = false;
  for (const result of results) {
    const { integrationId, integrationName, healthInfo, updatedAt } = result;
    const prior = previous[integrationId];
    if (prior) {
      next[integrationId] = prior;
      if (updatedAt && prior.current === result) continue;
      if (prior.current.integrationName !== integrationName) {
        next[integrationId] = { ...prior, current: { ...prior.current, integrationName } };
        changed = true;
      }
    }
    if (result.deferred) continue;
    const time = new Date(updatedAt ?? 0).getTime();
    if (prior && !isNewObservation(prior, result, time, receivedAt)) continue;
    const failure = healthInfo === null;
    if (!Number.isFinite(time) || (!failure && time <= 0)) continue;
    let elapsed: number | undefined;
    if (prior?.current.sampleOrder !== undefined && result.sampleOrder !== undefined) {
      elapsed = result.sampleOrder - prior.current.sampleOrder;
      if (elapsed <= 0) elapsed = receivedAt - prior.receivedAt;
    }
    const items = append(prior, healthInfo, time, elapsed);
    if (!items || (items === prior?.items && (!failure || !updatedAt))) continue;
    next[integrationId] = {
      current: result,
      supersededSample: result.supersededSample ?? prior?.supersededSample,
      lastReadingAt: failure ? (prior?.lastReadingAt ?? 0) : time,
      receivedAt,
      items,
    };
    changed = true;
  }
  if (!changed && Object.keys(next).length === Object.keys(previous).length) return previous;
  return next;
}
