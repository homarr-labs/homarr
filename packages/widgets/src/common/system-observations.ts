import { replaceEqualDeep } from "@tanstack/react-query";

import type { RouterOutputs } from "@homarr/api";

export type SystemResults = RouterOutputs["widget"]["healthMonitoring"]["getSystemHealthStatus"];
type SystemResult = SystemResults[number];

interface Delivery {
  requestedAt: number;
  receivedAt: number;
}

const deliveries = new WeakMap<SystemResults, Delivery>();

export function recordSystemDelivery(results: SystemResults, requestedAt: number) {
  deliveries.set(results, { requestedAt, receivedAt: performance.timeOrigin + performance.now() });
  return results;
}

export function shareSystemResults(previous: unknown, incoming: unknown) {
  const delivery = Array.isArray(incoming) && deliveries.get(incoming);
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
  if (delivery && Array.isArray(results) && !deliveries.has(results)) deliveries.set(results, delivery);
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
      if (result.sampleOffsetMs !== undefined) {
        const latestPriorCollection = prior.receivedAt - (current.sampleAgeMs ?? 0);
        const earliestCollection = requestedAt + result.sampleOffsetMs;
        return earliestCollection > latestPriorCollection;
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
  const delivery = deliveries.get(results) ?? { requestedAt: queryUpdatedAt, receivedAt: queryUpdatedAt };
  const { receivedAt } = delivery;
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
    if (prior && !isNewObservation(prior, result, time, delivery)) continue;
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
