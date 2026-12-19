import { replaceEqualDeep } from "@tanstack/react-query";

import type { RouterOutputs } from "@homarr/api";

export type SystemResults = RouterOutputs["widget"]["healthMonitoring"]["getSystemHealthStatus"];
type SystemResult = SystemResults[number];

interface Delivery {
  requestedAt: number;
  receivedAt: number;
}

const deliveries = new WeakMap<SystemResults, Delivery>();
const accepted = new WeakMap<SystemResults, SystemObservations<never>>();
const legacySystemCacheLifetimeMs = 10_000;

export function isFirstReadingPending(result: SystemResult) {
  return result.deferred && !result.healthInfo && result.sampleOrder === undefined;
}

export function recordSystemDelivery(results: SystemResults, requestedAt: number) {
  deliveries.set(results, { requestedAt, receivedAt: performance.timeOrigin + performance.now() });
  return results;
}

export function shareSystemResults(previous: unknown, incoming: unknown) {
  if (!Array.isArray(incoming)) return replaceEqualDeep(previous, incoming);
  const prior = Array.isArray(previous) ? accepted.get(previous) : undefined;
  const sources = reconcileSystemObservations<never>(prior ?? {}, incoming, 0, () => []);
  const current = incoming.map((result: SystemResult) => sources[result.integrationId]?.current ?? result);
  const results = replaceEqualDeep(previous, current);
  accepted.set(results, sources);
  return results;
}

interface SystemObservation<T> extends Delivery {
  current: SystemResult;
  supersededSample: SystemResult["supersededSample"];
  lastReadingAt: number;
  items: T[];
}

export type SystemObservations<T> = Record<string, SystemObservation<T>>;

function isNewObservation<T>(prior: SystemObservation<T>, result: SystemResult, time: number, delivery: Delivery) {
  const { requestedAt, receivedAt } = delivery;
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
      if (result.localFallback && (current.healthInfo !== null || result.sampleOffsetMs === undefined)) return false;
      const latestPriorCollection = prior.receivedAt - Math.max(0, current.sampleAgeMs ?? 0);
      if (result.sampleOffsetMs !== undefined) return requestedAt + result.sampleOffsetMs > latestPriorCollection;
      return result.cacheLifetimeMs !== undefined && requestedAt - result.cacheLifetimeMs >= latestPriorCollection;
    }
    return result.sampleOrder > current.sampleOrder;
  }
  if (receivedAt < prior.receivedAt) return false;
  if (result.healthInfo === null) return !result.updatedAt || receivedAt > prior.receivedAt;
  if (current.sampleOrder !== undefined) {
    return requestedAt - prior.receivedAt >= (current.cacheLifetimeMs ?? legacySystemCacheLifetimeMs);
  }
  if (current.healthInfo === null && current.updatedAt) {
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
  const batch = deliveries.get(results) ?? { requestedAt: queryUpdatedAt, receivedAt: queryUpdatedAt };
  const sources = accepted.get(results);
  const next: SystemObservations<T> = {};
  let changed = false;
  for (const result of results) {
    const { integrationId, integrationName, healthInfo, updatedAt } = result;
    const prior = previous[integrationId];
    if (prior) {
      next[integrationId] = prior;
      if (updatedAt && prior.current === result) continue;
      if (prior.current.integrationName !== integrationName || (result.deferred && !prior.current.deferred)) {
        const current = { ...prior.current, integrationName };
        if (result.deferred) {
          current.deferred = true;
          current.error = result.error;
        }
        next[integrationId] = { ...prior, current };
        changed = true;
      }
    }
    if (result.deferred && (prior || !sources?.[integrationId])) continue;
    const time = new Date(updatedAt ?? 0).getTime();
    const delivery = sources?.[integrationId] ?? batch;
    if (prior && !isNewObservation(prior, result, time, delivery)) continue;
    const failure = healthInfo === null;
    if (!Number.isFinite(time) || (!failure && time <= 0)) continue;
    let elapsed: number | undefined;
    if (prior?.current.sampleOrder !== undefined && result.sampleOrder !== undefined) {
      elapsed = result.sampleOrder - prior.current.sampleOrder;
      if (elapsed <= 0) elapsed = delivery.receivedAt - prior.receivedAt;
    }
    const items = append(prior, healthInfo, time, elapsed);
    if (!items || (items === prior?.items && (!failure || !updatedAt))) continue;
    next[integrationId] = {
      current: result,
      supersededSample: result.supersededSample ?? prior?.supersededSample,
      lastReadingAt: failure ? (prior?.lastReadingAt ?? 0) : time,
      requestedAt: delivery.requestedAt,
      receivedAt: delivery.receivedAt,
      items,
    };
    changed = true;
  }
  if (!changed && Object.keys(next).length === Object.keys(previous).length) return previous;
  return next;
}
