"use client";

import type { PropsWithChildren } from "react";
import { createContext, useContext, useMemo, useState } from "react";
import { hashKey, HydrationBoundary } from "@tanstack/react-query";
import type { DehydratedState } from "@tanstack/react-query";

import { createTrpcQueryKey } from "./trpc-query-key";

const InitialQueries = createContext<ReadonlySet<string> | null>(null);

export function BoardQueryHydrationBoundary({ state, children }: PropsWithChildren<{ state: DehydratedState }>) {
  const ready = useMemo(
    () => new Set(state.queries.filter((query) => query.state.status === "success").map((query) => query.queryHash)),
    [state],
  );
  return (
    <HydrationBoundary state={state}>
      <InitialQueries.Provider value={ready}>{children}</InitialQueries.Provider>
    </HydrationBoundary>
  );
}

export function useInitiallyPrefetchedApp(id: string) {
  const ready = useContext(InitialQueries);
  // The browser may already have resolved a query that was pending in the server snapshot.
  const [wasPrefetched] = useState(() => ready?.has(hashKey(createTrpcQueryKey("app.byId", { id }))) ?? false);
  return wasPrefetched;
}
