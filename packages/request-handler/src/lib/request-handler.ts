interface Options<TData, TInput extends Record<string, unknown>> {
  requestAsync: (input: TInput, signal: AbortSignal) => Promise<TData>;
  getCacheKey?: (input: TInput) => string;
  cacheTtlMs?: number | ((data: TData) => number);
  getSampleOrder?: () => number;
  fallbackToStaleOnError?: boolean;
  mergeWithStale?: (data: TData, stale: Readonly<CacheEntry<TData>>) => TData;
  staleIfErrorTtlMs?: number;
  requestTimeoutMs?: number;
  getSharedCacheAsync?: (input: TInput, cacheIdentity: string) => Promise<SharedCacheAdapter<TData>>;
}

export interface CacheEntry<TData> {
  data: TData;
  timestamp: Date;
  sampleOrder?: number;
  sampleOrigin?: number;
  expiresAt: number;
  staleUntil: number;
  retryAt?: number;
}

export class SampleRefreshError extends Error {
  constructor(
    readonly supersededSample: { origin: number; order: number },
    cause: unknown,
  ) {
    super("Failed to refresh cached sample", { cause });
  }
}

export interface SharedCacheAdapter<TData> {
  generation: string;
  isShared: boolean;
  sampleRetentionReserveMs?: number;
  getAsync: () => Promise<CacheEntry<TData> | null | undefined>;
  setAsync: (entry: CacheEntry<TData>, refreshLockToken: string) => Promise<boolean | "deadline-exceeded" | void>;
  acquireRefreshLockAsync: () => Promise<string | null | undefined>;
  renewRefreshLockAsync: (token: string) => Promise<boolean | undefined>;
  releaseRefreshLockAsync: (token: string) => Promise<void>;
}

const MAX_CACHE_SIZE = 1000;
const MAX_INFLIGHT_REQUESTS = 100;
const MAX_UPSTREAM_SETTLEMENT_GRACE_MS = 60_000;
const DEFAULT_TTL_MS = 10_000;

const resolveTtlMs = <TData>(ttl: number | ((data: TData) => number), data: TData) => {
  if (typeof ttl === "function") return ttl(data);
  return ttl;
};
const DEFAULT_STALE_IF_ERROR_TTL_MS = 5 * 60_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
const SHARED_REFRESH_POLL_MS = 100;
const SHARED_REFRESH_LOCK_RETRY_MS = 1_000;
const SHARED_REFRESH_STALE_WAIT_MS = 15_000;
const SHARED_REFRESH_MAX_WAIT_MS = 30_000;
// Must remain comfortably below REFRESH_LOCK_TTL_SECONDS in shared-cache.ts.
const SHARED_REFRESH_LOCK_RENEW_MS = 5_000;

export class RequestHandlerTimeoutError extends Error {
  constructor() {
    super("Request handler deadline exceeded");
    this.name = RequestHandlerTimeoutError.name;
  }
}

export class RequestHandlerOverloadedError extends Error {
  constructor() {
    super("Request handler concurrency limit exceeded");
    this.name = RequestHandlerOverloadedError.name;
  }
}

const shareLookupAsync = <T>(pending: Map<string, Promise<T>>, key: string, lookupAsync: () => Promise<T>) => {
  const existing = pending.get(key);
  if (existing) return existing;
  if (pending.size >= MAX_INFLIGHT_REQUESTS) return undefined;

  const promise = lookupAsync().finally(() => pending.delete(key));
  pending.set(key, promise);
  return promise;
};

const throwIfDeadlineExceeded = (deadlineAt: number) => {
  if (Date.now() >= deadlineAt) throw new RequestHandlerTimeoutError();
};

const delayAsync = async (durationMs: number, deadlineAt: number) => {
  throwIfDeadlineExceeded(deadlineAt);
  const remainingMs = deadlineAt - Date.now();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, Math.min(durationMs, remainingMs));
    timer.unref?.();
  });
  throwIfDeadlineExceeded(deadlineAt);
};

const waitForSettlementGraceAsync = async (settledAsync: Promise<void>, durationMs: number) => {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, durationMs);
    timer.unref?.();
    void settledAsync.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
};

const startRefreshLockRenewal = <TData>(sharedCache: SharedCacheAdapter<TData>, token: string) => {
  let isOwned = true;
  let isStopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = () => {
    timer = setTimeout(() => {
      void sharedCache.renewRefreshLockAsync(token).then(
        (renewed) => {
          if (renewed !== true) {
            isOwned = false;
            return;
          }
          if (!isStopped) schedule();
        },
        () => {
          isOwned = false;
        },
      );
    }, SHARED_REFRESH_LOCK_RENEW_MS);
    timer.unref?.();
  };

  schedule();
  return {
    isOwned: () => isOwned,
    stop: () => {
      isStopped = true;
      if (timer) clearTimeout(timer);
    },
  };
};

export const createRequestHandler = <TData, TInput extends Record<string, unknown>>(
  options: Options<TData, TInput>,
) => {
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new Error("Request timeout must be a positive finite duration");
  }

  const cache = new Map<string, CacheEntry<TData>>();
  const unpublished = new WeakMap<CacheEntry<TData>, Pick<CacheEntry<TData>, "sampleOrigin" | "sampleOrder">>();
  type RequestResult = { entry: CacheEntry<TData>; cacheHit: boolean };
  const inflight = new Map<string, Promise<RequestResult>>();
  const sharedCacheResolutions = new Map<string, Promise<SharedCacheAdapter<TData>>>();
  const sharedReads = new Map<
    string,
    Promise<{ adapter: SharedCacheAdapter<TData>; entry: CacheEntry<TData> | null | undefined }>
  >();
  const upstreamSettlements = new Map<string, Promise<void>>();
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let expiryTimerAt: number | undefined;
  let generation = 0;

  const cacheNow = options.getSampleOrder ?? (() => Date.now());
  const memoryExpiry = (entry: CacheEntry<TData>, now: number) => {
    if (!options.getSampleOrder) return entry.staleUntil;
    if (entry.sampleOrigin === performance.timeOrigin && entry.sampleOrder !== undefined) {
      return entry.sampleOrder + (entry.staleUntil - entry.timestamp.getTime());
    }
    return now + (entry.staleUntil - Date.now());
  };

  const preferLocalSample = (
    key: string,
    local: CacheEntry<TData>,
    shared: CacheEntry<TData> | undefined,
    reserveMs: number,
    canReuse: (entry: CacheEntry<TData>, isLiveShared?: boolean) => boolean,
  ) => {
    const replaced = unpublished.get(local);
    if (replaced) {
      if (!canReuse(local)) return false;
      if (!shared || !canReuse(shared, true)) return true;
      if (shared.sampleOrigin === local.sampleOrigin) return (shared.sampleOrder ?? 0) < (local.sampleOrder ?? 0);
      return shared.sampleOrigin === replaced.sampleOrigin && (shared.sampleOrder ?? 0) <= (replaced.sampleOrder ?? 0);
    }

    if (shared) return false;
    const now = cacheNow();
    if (local.sampleOrigin === performance.timeOrigin && now >= memoryExpiry(local, now) - reserveMs) {
      return canReuse(local);
    }
    cache.delete(key);
    return false;
  };

  const evictExpired = () => {
    const now = cacheNow();
    cache.forEach((entry, key) => {
      if (now >= memoryExpiry(entry, now)) cache.delete(key);
    });
  };

  const storeInMemory = (key: string, entry: CacheEntry<TData>, requestGeneration: number) => {
    const now = cacheNow();
    const expiresAt = memoryExpiry(entry, now);
    if (generation !== requestGeneration || now >= expiresAt) return;
    // The expiry timer is armed no later than the earliest staleUntil in the cache (see
    // scheduleExpiry), so while it has not come due nothing in the cache can be expired
    // and evictExpired would only walk 1000 entries to prove it. The scan is kept for when
    // the timer is overdue: a busy event loop, or a shared entry whose deadline passed
    // between timer slots.
    if (expiryTimerAt !== undefined && now >= expiryTimerAt) evictExpired();
    cache.delete(key);
    if (cache.size >= MAX_CACHE_SIZE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, entry);
    scheduleExpiry(expiresAt);
  };

  const getFromMemory = (key: string) => {
    const entry = cache.get(key);
    if (!entry) return undefined;
    cache.delete(key);
    cache.set(key, entry);
    return entry;
  };

  const startRequestWithDeadline = (input: TInput, deadlineAt: number, upstreamKey: string) => {
    throwIfDeadlineExceeded(deadlineAt);
    if (upstreamSettlements.has(upstreamKey) || upstreamSettlements.size >= MAX_INFLIGHT_REQUESTS) {
      throw new RequestHandlerOverloadedError();
    }

    const controller = new AbortController();
    const timeoutError = new RequestHandlerTimeoutError();
    const remainingMs = deadlineAt - Date.now();
    let upstreamRequest: Promise<TData>;
    try {
      upstreamRequest = Promise.resolve(options.requestAsync(input, controller.signal));
    } catch (error) {
      upstreamRequest = Promise.reject(error);
    }
    const settledAsync = upstreamRequest.then(
      () => undefined,
      () => undefined,
    );
    upstreamSettlements.set(upstreamKey, settledAsync);
    void settledAsync.then(() => {
      if (upstreamSettlements.get(upstreamKey) === settledAsync) upstreamSettlements.delete(upstreamKey);
    });

    const resultAsync = new Promise<TData>((resolve, reject) => {
      const timer = setTimeout(() => {
        controller.abort(timeoutError);
        reject(timeoutError);
      }, remainingMs);
      timer.unref?.();

      void upstreamRequest.then(resolve, reject).finally(() => clearTimeout(timer));
    });

    return { resultAsync, settledAsync };
  };

  const resolveSharedCacheAsync = (input: TInput, cacheIdentity: string, requestGeneration: number) => {
    const { getSharedCacheAsync } = options;
    if (!getSharedCacheAsync) return undefined;

    const resolutionKey = `${requestGeneration}:${cacheIdentity}`;
    const pending = shareLookupAsync(sharedCacheResolutions, resolutionKey, () =>
      getSharedCacheAsync(input, cacheIdentity),
    );
    if (!pending) throw new RequestHandlerOverloadedError();
    return pending;
  };

  const scheduleExpiry = (candidateExpiryAt?: number) => {
    if (candidateExpiryAt !== undefined && expiryTimerAt !== undefined && expiryTimerAt <= candidateExpiryAt) return;
    if (expiryTimer) clearTimeout(expiryTimer);
    expiryTimer = undefined;
    expiryTimerAt = undefined;
    if (cache.size === 0) return;

    // A loop rather than Math.min(...values.map(...)): the spread built an intermediate
    // array of every cached entry's deadline and then pushed it back through the arguments.
    let nextExpiryAt = candidateExpiryAt ?? Number.POSITIVE_INFINITY;
    if (candidateExpiryAt === undefined) {
      const now = cacheNow();
      for (const entry of cache.values()) {
        nextExpiryAt = Math.min(nextExpiryAt, memoryExpiry(entry, now));
      }
    }
    expiryTimerAt = nextExpiryAt;
    expiryTimer = setTimeout(
      () => {
        expiryTimer = undefined;
        expiryTimerAt = undefined;
        evictExpired();
        scheduleExpiry();
      },
      Math.max(0, nextExpiryAt - cacheNow()),
    );
    expiryTimer.unref?.();
  };

  return {
    invalidateCache: () => {
      generation += 1;
      cache.clear();
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = undefined;
      expiryTimerAt = undefined;
    },
    handler: (input: TInput) => ({
      async getDataAsync({
        maxAgeMs = Infinity,
        maxLocalAgeMs = Infinity,
        retryDelayMs = 0,
      }: { maxAgeMs?: number; maxLocalAgeMs?: number; retryDelayMs?: number } = {}): Promise<{
        data: TData;
        timestamp: Date;
        sampleOrder?: number;
        sampleOrigin?: number;
        localFallback?: boolean;
        expiresAt: number;
        retryAt?: number;
      }> {
        const deadlineAt = Date.now() + requestTimeoutMs;
        const ttl = options.cacheTtlMs ?? DEFAULT_TTL_MS;
        const preferShared = maxLocalAgeMs === 0;
        // A caller can require fresher data while sharing the same cache and refresh lock.
        const canReuse = (entry: CacheEntry<TData>, isLiveShared = false) => {
          const now = Date.now();
          if (retryDelayMs > 0 && entry.retryAt && now < entry.retryAt) {
            throw new Error("Early refresh temporarily unavailable");
          }
          const createdAt = entry.timestamp.getTime();
          const expiresAt = Math.min(entry.expiresAt, createdAt + maxAgeMs);
          if (preferShared && options.getSampleOrder && entry.sampleOrder !== undefined) {
            const sharedExpiryGuaranteesFreshness =
              isLiveShared &&
              entry.sampleOrigin !== undefined &&
              entry.sampleOrigin !== performance.timeOrigin &&
              entry.retryAt === undefined &&
              entry.staleUntil === entry.expiresAt &&
              createdAt < entry.expiresAt &&
              expiresAt === entry.expiresAt;
            if (sharedExpiryGuaranteesFreshness) return true;
            let age = now - createdAt;
            if (entry.sampleOrigin === performance.timeOrigin) age = options.getSampleOrder() - entry.sampleOrder;
            return age >= 0 && age < expiresAt - createdAt;
          }
          return now < expiresAt;
        };
        const isCacheEnabled = typeof ttl === "function" || ttl > 0;
        const baseKey = options.getCacheKey?.(input) ?? JSON.stringify(input);
        const requestGeneration = generation;
        let sharedCache: SharedCacheAdapter<TData> | undefined;
        const sharedCacheResolution = isCacheEnabled
          ? resolveSharedCacheAsync(input, baseKey, requestGeneration)
          : undefined;
        if (sharedCacheResolution) {
          sharedCache = await sharedCacheResolution;
          throwIfDeadlineExceeded(deadlineAt);
        }

        const key = `${sharedCache?.generation ?? "local"}:${baseKey}`;
        const inflightKey = `${requestGeneration}:${key}`;
        const readSharedAsync = (adapter: SharedCacheAdapter<TData>) =>
          shareLookupAsync(sharedReads, inflightKey, async () => ({ adapter, entry: await adapter.getAsync() }));
        let cached: CacheEntry<TData> | undefined;
        while (true) {
          cached = undefined;
          if (preferShared && sharedCache?.isShared && !inflight.has(inflightKey)) {
            const read = await readSharedAsync(sharedCache);
            throwIfDeadlineExceeded(deadlineAt);
            if (!read) {
              const local = getFromMemory(key);
              if (generation === requestGeneration && local && canReuse(local))
                return { ...local, localFallback: true };
              throw new RequestHandlerOverloadedError();
            }
            sharedCache = read.adapter;
            if (sharedCache.isShared) {
              cached = read.entry ?? undefined;
              const local = cache.get(key);
              if (
                generation === requestGeneration &&
                options.getSampleOrder &&
                local &&
                preferLocalSample(key, local, cached, sharedCache.sampleRetentionReserveMs ?? 0, canReuse)
              )
                return local;
            }
          }
          if (!preferShared || !sharedCache?.isShared) {
            if (generation === requestGeneration) cached = getFromMemory(key);
          }
          if (
            !preferShared &&
            cached &&
            sharedCache?.isShared &&
            (cached.retryAt ||
              (Date.now() < cached.expiresAt && Date.now() >= cached.timestamp.getTime() + maxLocalAgeMs))
          ) {
            const latest = await sharedCache.getAsync();
            throwIfDeadlineExceeded(deadlineAt);
            if (latest && canReuse(latest)) return latest;
          }
          if (cached && canReuse(cached, preferShared && sharedCache?.isShared)) {
            if (preferShared && sharedCache) {
              if (!sharedCache.isShared) return { ...cached, localFallback: true };
              storeInMemory(key, cached, requestGeneration);
            }
            return cached;
          }
          const existing = inflight.get(inflightKey);
          if (!existing) break;
          if (!preferShared && options.getSampleOrder && sharedCache?.isShared) {
            const read = await readSharedAsync(sharedCache);
            throwIfDeadlineExceeded(deadlineAt);
            if (read?.entry && canReuse(read.entry)) return read.entry;
          }
          const result = await existing;
          // Upstream refreshes and stale-on-error fallbacks remain shared. Cache hits
          // must satisfy the joining caller's freshness limit before being reused.
          if (!result.cacheHit || canReuse(result.entry)) return result.entry;
          throwIfDeadlineExceeded(deadlineAt);
          if (inflight.get(inflightKey) === existing) inflight.delete(inflightKey);
        }

        const now = cacheNow();
        if (cached && now >= memoryExpiry(cached, now)) {
          cache.delete(key);
          scheduleExpiry();
          cached = undefined;
        }
        if (upstreamSettlements.has(inflightKey) || inflight.size >= MAX_INFLIGHT_REQUESTS) {
          if (options.fallbackToStaleOnError && cached) return cached;
          throw new RequestHandlerOverloadedError();
        }

        let cleanupAfterUpstreamAsync: Promise<void> | undefined;
        let promise: Promise<RequestResult>;
        promise = (async () => {
          let stale = cached;
          let lockToken: string | null | undefined;

          const checkSharedEntry = (entry: CacheEntry<TData> | null | undefined) => {
            if (!entry) return;
            if (canReuse(entry, true)) {
              storeInMemory(key, entry, requestGeneration);
              return { entry, cacheHit: true };
            }
            if (Date.now() < entry.staleUntil) stale = entry;
          };

          if (sharedCache?.isShared) {
            if (!preferShared) {
              const hit = checkSharedEntry(await sharedCache.getAsync());
              if (hit) return hit;
            }

            lockToken = await sharedCache.acquireRefreshLockAsync();
            if (lockToken === null) {
              const returnStaleAt = Date.now() + SHARED_REFRESH_STALE_WAIT_MS;
              const waitDeadlineAt = Math.min(deadlineAt, Date.now() + SHARED_REFRESH_MAX_WAIT_MS);
              let retryLockAt = Date.now() + SHARED_REFRESH_LOCK_RETRY_MS;
              while (lockToken === null && sharedCache.isShared) {
                await delayAsync(SHARED_REFRESH_POLL_MS, waitDeadlineAt);
                const refreshed = checkSharedEntry(await sharedCache.getAsync());
                if (refreshed) return refreshed;
                if (Date.now() >= returnStaleAt && options.fallbackToStaleOnError && stale) {
                  storeInMemory(key, stale, requestGeneration);
                  return { entry: stale, cacheHit: false };
                }
                if (Date.now() >= retryLockAt) {
                  lockToken = await sharedCache.acquireRefreshLockAsync();
                  retryLockAt = Date.now() + SHARED_REFRESH_LOCK_RETRY_MS;
                }
              }
            }
          }

          const refreshLockRenewal =
            lockToken && sharedCache ? startRefreshLockRenewal(sharedCache, lockToken) : undefined;
          const storeAsync = async (entry: CacheEntry<TData>) => {
            let missedDeadline = false;
            if (sharedCache?.isShared) {
              if (!lockToken || refreshLockRenewal?.isOwned() === false) return;
              const stored = await sharedCache.setAsync(entry, lockToken);
              if (stored === false && sharedCache.isShared) return;
              missedDeadline = stored === "deadline-exceeded";
            }
            if (options.getSampleOrder && sharedCache && (missedDeadline || !sharedCache.isShared)) {
              const displaced = stale && unpublished.get(stale);
              unpublished.set(
                entry,
                displaced ?? { sampleOrigin: stale?.sampleOrigin, sampleOrder: stale?.sampleOrder },
              );
            }
            storeInMemory(key, entry, requestGeneration);
          };
          let upstreamSettledAsync: Promise<void> | undefined;
          try {
            if (retryDelayMs > 0 && lockToken && sharedCache?.isShared) {
              throwIfDeadlineExceeded(deadlineAt);
              const latest = await sharedCache.getAsync();
              throwIfDeadlineExceeded(deadlineAt);
              const hit = checkSharedEntry(latest);
              if (hit) return hit;
            }
            const request = startRequestWithDeadline(input, deadlineAt, inflightKey);
            upstreamSettledAsync = request.settledAsync;
            let data: TData = await request.resultAsync;
            const completedAt = Date.now();
            if (options.mergeWithStale && stale && completedAt < stale.staleUntil && generation === requestGeneration) {
              data = options.mergeWithStale(data, stale);
            }
            const entryTtlMs = resolveTtlMs(ttl, data);
            const staleIfErrorTtlMs = options.fallbackToStaleOnError
              ? Math.max(0, options.staleIfErrorTtlMs ?? DEFAULT_STALE_IF_ERROR_TTL_MS)
              : 0;
            const entry: CacheEntry<TData> = {
              data,
              timestamp: new Date(completedAt),
              ...(options.getSampleOrder && {
                sampleOrder: options.getSampleOrder(),
                sampleOrigin: performance.timeOrigin,
              }),
              expiresAt: completedAt + entryTtlMs,
              staleUntil: completedAt + entryTtlMs + staleIfErrorTtlMs,
            };
            if (entryTtlMs > 0) await storeAsync(entry);
            return { entry, cacheHit: false };
          } catch (error) {
            if (retryDelayMs > 0 && !upstreamSettledAsync) throw error;
            if (retryDelayMs > 0 && stale && generation === requestGeneration) {
              const retryAt = Date.now() + retryDelayMs;
              let staleUntil = stale.staleUntil;
              if (!options.fallbackToStaleOnError) staleUntil = Math.max(staleUntil, retryAt);
              stale = { ...stale, retryAt, staleUntil };
              await storeAsync(stale);
            }
            if (
              options.fallbackToStaleOnError &&
              stale &&
              Date.now() < stale.staleUntil &&
              generation === requestGeneration
            ) {
              storeInMemory(key, stale, requestGeneration);
              return { entry: stale, cacheHit: false };
            }
            if (
              upstreamSettledAsync &&
              options.getSampleOrder &&
              stale?.sampleOrder !== undefined &&
              stale.sampleOrigin !== undefined
            ) {
              throw new SampleRefreshError({ origin: stale.sampleOrigin, order: stale.sampleOrder }, error);
            }
            throw error;
          } finally {
            const cleanupAsync = async () => {
              refreshLockRenewal?.stop();
              if (lockToken) await sharedCache?.releaseRefreshLockAsync(lockToken);
            };
            if (upstreamSettledAsync) {
              const settlementGraceMs = Math.min(requestTimeoutMs, MAX_UPSTREAM_SETTLEMENT_GRACE_MS);
              cleanupAfterUpstreamAsync = waitForSettlementGraceAsync(upstreamSettledAsync, settlementGraceMs).then(
                cleanupAsync,
              );
            } else {
              await cleanupAsync();
            }
          }
        })();

        inflight.set(inflightKey, promise);
        const removeInflight = () => {
          const cleanupAsync = cleanupAfterUpstreamAsync ?? Promise.resolve();
          void cleanupAsync.then(
            () => {
              if (inflight.get(inflightKey) === promise) inflight.delete(inflightKey);
            },
            () => {
              if (inflight.get(inflightKey) === promise) inflight.delete(inflightKey);
            },
          );
        };
        void promise.then(removeInflight, removeInflight);
        return (await promise).entry;
      },
    }),
  };
};
