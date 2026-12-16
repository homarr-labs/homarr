"use client";

import { useCallback, useEffect, useEffectEvent, useMemo } from "react";
import { Text } from "@mantine/core";
import { z } from "zod/v4";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";
import { isTrpcForbiddenError, queryCacheDefaultRefetchIntervalMs } from "@homarr/api/query-cache";
import { getWidgetIntegrationConfig } from "@homarr/definitions";
import { useModalAction } from "@homarr/modals";
import { useCurrentIntlLocale, useI18n } from "@homarr/translation/client";

import { BeszelSystemStatsModal } from "../beszel/_shared/system-stats-modal";
import { formatLocalizedDateTime } from "../common/locale";
import { WidgetQueryLoadingState } from "../common/query-state-indicator";
import { useWidgetNow } from "../common/use-widget-now";
import type { WidgetComponentProps } from "../definition";
import { useDemoReadOnly } from "../demo-read-only";
import { isStaleReading } from "../health-monitoring/display";
import { beszelSystemTableRow, healthSystemTableRow, labelDuplicateSystemTableRows } from "./model";
import type { SystemTableRow } from "./model";
import { SystemInfoTable } from "./table";

const isBeszelRow = (row: SystemTableRow) => row.beszel !== null;

type SourceResult = RouterOutputs["widget"]["beszel"]["getSystemTable"][number];

const unavailableSourceSchema = z.object({
  integrationId: z.string(),
  integrationName: z.string(),
  integrationKind: z.enum(getWidgetIntegrationConfig("beszelSystemTable").supportedIntegrations),
  systems: z.null(),
  healthInfo: z.null(),
  updatedAt: z.date(),
  error: z.string(),
});

interface SourceQuery {
  data: SourceResult[] | undefined;
  error: ReturnType<typeof clientApi.widget.beszel.getSystemTable.useQuery>["error"];
  isPending: boolean;
  fetchStatus: "fetching" | "idle" | "paused";
  refetch: (options: { cancelRefetch: boolean }) => Promise<unknown>;
}

function combineTableSources(queries: SourceQuery[], integrationIds: readonly string[]) {
  const results: { result: SourceResult; refreshFailed: boolean }[] = [];
  const unavailableSources: string[] = [];
  let loading = false;
  let paused = false;
  let error: unknown;

  for (const [index, query] of queries.entries()) {
    if (isTrpcForbiddenError(query.error)) {
      error ??= query.error;
      continue;
    }
    const isPaused = query.fetchStatus === "paused";
    if (query.data) {
      const refreshFailed = Boolean(query.error) || isPaused;
      for (const result of query.data) {
        results.push({ result, refreshFailed });
        if (refreshFailed || "error" in result) unavailableSources.push(result.integrationName);
      }
      continue;
    }
    // A query can fail before the router returns a source name.
    const integrationId = integrationIds[index];
    if (query.error && integrationId) {
      const source = unavailableSourceSchema.safeParse(query.error.data?.error);
      if (source.success && source.data.integrationId === integrationId) {
        results.push({ result: source.data, refreshFailed: true });
        unavailableSources.push(source.data.integrationName);
        continue;
      }
    }
    if (integrationId && (query.error || isPaused)) unavailableSources.push(integrationId);
    if (query.error) error ??= query.error;
    if (isPaused) paused = true;
    else if (query.isPending) loading = true;
  }

  return { results, unavailableSources, loading, paused, error, refetchSources: queries.map(({ refetch }) => refetch) };
}

export default function BeszelSystemTableWidget(props: WidgetComponentProps<"beszelSystemTable">) {
  const { openModal } = useModalAction(BeszelSystemStatsModal);
  const tBeszel = useI18n("widget.beszel");
  const tHealth = useI18n("widget.healthMonitoring.rework");
  const tPopover = useI18n("widget.healthMonitoring.popover");
  const locale = useCurrentIntlLocale();
  const now = useWidgetNow()?.getTime();
  const demoReadOnly = useDemoReadOnly();
  const integrationIds = useMemo(() => [...new Set(props.integrationIds)], [props.integrationIds]);
  const combine = useCallback(
    (queries: SourceQuery[]) => combineTableSources(queries, integrationIds),
    [integrationIds],
  );
  const { results, unavailableSources, loading, paused, error, refetchSources } = clientApi.useQueries(
    (api) =>
      integrationIds.map((id) =>
        api.widget.beszel.getSystemTable({ integrationIds: [id] }, { refetchInterval: false, retry: false }),
      ),
    { combine },
  );
  const refreshSources = useEffectEvent(() => {
    if (document.visibilityState === "hidden") return;
    for (const refetch of refetchSources) void refetch({ cancelRefetch: false });
  });
  useEffect(() => {
    if (demoReadOnly || integrationIds.length === 0) return;
    // Keep independent results, but start each refresh together so the transport can batch them.
    const poll = window.setInterval(refreshSources, queryCacheDefaultRefetchIntervalMs);
    return () => window.clearInterval(poll);
  }, [demoReadOnly, integrationIds.length]);
  const rows = useMemo(() => {
    const staleLabel = tHealth("staleShort");
    const tableRows = results.flatMap(({ result, refreshFailed }) => {
      const { integrationId, integrationName, integrationKind, systems, healthInfo, updatedAt } = result;
      const hasReadings = Boolean(systems?.length || healthInfo);
      const stale =
        hasReadings &&
        (refreshFailed ||
          (!demoReadOnly && isStaleReading(updatedAt?.getTime(), now, queryCacheDefaultRefetchIntervalMs / 1000)));
      let staleDetail: string | undefined;
      if (stale && updatedAt) {
        staleDetail = tHealth("stale", {
          time: updatedAt.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }),
        });
      }
      if (systems) {
        return systems.map((system) => {
          const row = beszelSystemTableRow(integrationId, integrationName, system, integrationKind);
          const statusLabel = tBeszel(`status.${system.status}`);
          if (system.status !== "up") {
            if (system.reportedMetrics?.sample === false) return { ...row, statusLabel };
            const lastSeen = formatLocalizedDateTime(system.statusUpdatedAt ?? "", locale, {}, "");
            let statusDetail = staleLabel;
            if (lastSeen) statusDetail += ` · ${tPopover("lastSeen", { lastSeen })}`;
            return { ...row, statusLabel, statusDetail };
          }
          if (stale) return { ...row, statusLabel: staleLabel, statusDetail: staleDetail, statusColor: "gray" };
          return { ...row, statusLabel };
        });
      }

      const row = healthSystemTableRow(
        integrationId,
        integrationName,
        healthInfo,
        undefined,
        undefined,
        integrationKind,
      );
      if (stale) return [{ ...row, statusLabel: staleLabel, statusDetail: staleDetail, statusColor: "gray" }];
      if (healthInfo) return [{ ...row, statusLabel: tHealth("memoryAvailable") }];
      return [{ ...row, statusLabel: tHealth("unavailable") }];
    });
    return labelDuplicateSystemTableRows(tableRows);
  }, [demoReadOnly, locale, now, results, tBeszel, tHealth, tPopover]);
  const onRowClick = useCallback(
    (row: SystemTableRow) => {
      if (!row.beszel) return;
      let title = row.name;
      if (row.sourceLabel) title += ` · ${row.sourceLabel}`;
      const opener = document.activeElement;
      openModal(
        { integrationId: row.integrationId, systemId: row.id },
        {
          title,
          onClose: () => {
            if (!(opener instanceof HTMLButtonElement) || !opener.closest("tbody")) return;
            requestAnimationFrame(() => {
              if (opener.isConnected && document.activeElement === document.body) opener.focus();
            });
          },
        },
      );
    },
    [openModal],
  );
  const statusFilter = props.options.statusFilter;
  if (loading && !rows.some((row) => statusFilter === "all" || row.status === statusFilter)) {
    return <WidgetQueryLoadingState />;
  }
  if (!results.length) {
    if (error) throw error;
    if (paused) {
      return (
        <Text component="output" size="sm" p="sm">
          {tHealth("unavailable")}
        </Text>
      );
    }
  }
  return (
    <SystemInfoTable
      {...props}
      rows={rows}
      onRowClick={onRowClick}
      isRowInteractive={isBeszelRow}
      unavailableSources={unavailableSources}
    />
  );
}
