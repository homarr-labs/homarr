"use client";

import { Box } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";

import { useI18n } from "@homarr/translation/client";

import { healthSystemTableRow } from "../beszel-system-table/model";
import { SystemInfoTable } from "../beszel-system-table/table";
import { useWidgetNow } from "../common/use-widget-now";
import type { WidgetComponentProps } from "../definition";
import { getHealthMetricOrder } from "./configuration";
import type { HealthMetric } from "./configuration";
import { isStaleReading, needsAttention } from "./display";
import type { HealthOptions } from "./display";
import { useGlanceReadings } from "./glance-readings";
import type { HealthSystemSnapshot } from "./model";
import { HealthAttentionFilter } from "./system-fleet";

const tableMetrics: Record<HealthMetric, string> = {
  cpu: "showCpu",
  memory: "showMemory",
  storage: "showDisk",
  temperature: "showTemp",
  network: "showNet",
  gpu: "showGpu",
};

interface Props {
  snapshots: HealthSystemSnapshot[];
  width: number;
  options: HealthOptions;
  isEditMode: boolean;
  boardId: WidgetComponentProps<"healthMonitoring">["boardId"];
  itemId: WidgetComponentProps<"healthMonitoring">["itemId"];
  setOptions: WidgetComponentProps<"healthMonitoring">["setOptions"];
  onInspect: (id: string) => void;
  onPreferences: (options: Partial<HealthOptions>) => void;
}

export function HealthSystemTable({
  snapshots,
  width,
  options,
  isEditMode,
  boardId,
  itemId,
  setOptions,
  onInspect,
  onPreferences,
}: Props) {
  const t = useI18n("widget.healthMonitoring.rework");
  const glance = useGlanceReadings(options);
  const now = useWidgetNow()?.getTime();
  const coarsePointer = useMediaQuery("(any-pointer: coarse)");
  const attention = snapshots.filter((snapshot) => needsAttention(snapshot, now));
  const attentionOnly = options.healthFilter === "attention";
  const visible = attentionOnly ? attention : snapshots;
  const rows = visible.map((snapshot) => {
    const { system } = snapshot;
    const stale = isStaleReading(system.updatedAt, now, system.refreshInterval);
    const row = healthSystemTableRow(system.id, system.name, system.health, snapshot.displayName, snapshot);
    let statusColor = "teal";
    if (snapshot.alerts.length > 0) statusColor = "orange";
    if (!snapshot.available || stale) statusColor = "gray";
    return { ...row, statusColor, statusLabel: glance.status(snapshot, stale) || undefined };
  });
  const columns = getHealthMetricOrder(options).map((metric) => tableMetrics[metric]);
  if (options.showUptime) columns.push("showUptime");
  const attentionFilter = (attention.length > 0 || attentionOnly) && (
    <HealthAttentionFilter
      count={attention.length}
      active={attentionOnly}
      height={coarsePointer ? 44 : 28}
      disabled={isEditMode}
      onChange={(healthFilter) => onPreferences({ healthFilter })}
    />
  );

  return (
    <Box h="100%" p={8} mih={0} miw={0}>
      <SystemInfoTable
        rows={rows}
        options={{
          columns,
          statusFilter: "all",
          fahrenheit: options.fahrenheit,
          sortBy: "",
          sortDirection: "asc",
          columnOrder: options.columnOrder,
          columnWidths: options.columnWidths,
        }}
        isEditMode={isEditMode}
        width={width}
        boardId={boardId}
        itemId={itemId}
        setOptions={setOptions}
        onRowClick={(row) => onInspect(row.integrationId)}
        leadingAction={attentionFilter}
        emptyMessage={attentionOnly ? t("noAttention") : undefined}
      />
    </Box>
  );
}
