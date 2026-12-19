"use client";

import { useQuery } from "@tanstack/react-query";

import { clientApi } from "@homarr/api/client";

import { useDemoReadOnly } from "../demo-read-only";
import { recordSystemDelivery, shareSystemResults } from "./system-observations";

export function useSystemHealthQuery(integrationIds: string[], refreshInterval: number) {
  const demoReadOnly = useDemoReadOnly();
  const utils = clientApi.useUtils();
  const input = { integrationIds, refreshInterval, supportsNullableMetrics: true };
  const { queryKey } = utils.widget.healthMonitoring.getSystemHealthStatus.queryOptions(input);
  return useQuery({
    queryKey,
    refetchInterval: demoReadOnly ? false : refreshInterval * 1000,
    structuralSharing: shareSystemResults,
    queryFn: async ({ signal }) => {
      const requestedAt = performance.timeOrigin + performance.now();
      const results = await utils.client.widget.healthMonitoring.getSystemHealthStatus.query(input, { signal });
      return recordSystemDelivery(results, requestedAt);
    },
  });
}
