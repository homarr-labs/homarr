"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Box, Group, Progress, Stack, Text, UnstyledButton } from "@mantine/core";
import type { DataTableColumn, DataTableSortStatus } from "mantine-datatable";
import {
  Activity,
  Battery,
  Cpu,
  HardDrive,
  MemoryStick,
  Monitor,
  Network,
  Server,
  Thermometer,
  Wifi,
} from "lucide-react";

import { clientApi } from "@homarr/api/client";
import { useSession } from "@homarr/auth/client";
import { zoomCompensatedSize } from "@homarr/ui";
import { constructBoardPermissions } from "@homarr/auth/shared";
import { useOptionalBoard } from "@homarr/boards/context";
import { invariantTechnicalLabels } from "@homarr/definitions";
import { showErrorNotification } from "@homarr/notifications";
import { useByteFormatter } from "@homarr/settings";
import { useI18n } from "@homarr/translation/client";

import { HomarrDataTable } from "../common/homarr-data-table";
import { usePersistedTableLayout, useTableLayoutPersistence } from "../common/use-persisted-table-layout";
import { statusColorMap, thresholdColor } from "../beszel/_shared/colors";
import { formatPercent, formatTemp, formatUptime, getProgressTrackSize } from "../beszel/_shared/format";
import { DiskUsage } from "../beszel/_shared/disk-usage";
import { formatTableLoad, getBeszelTableVisibleMetricKeys, loadColor, loadSortValue } from "./display";
import type { SystemTableRow } from "./model";
import { ColumnSettings } from "./column-settings";

const directionMultiplier: Record<string, number> = { asc: 1, desc: -1 };

type SystemRowWithKey = SystemTableRow;

const columnAccessors = [
  "name",
  "integrationName",
  "hostname",
  "osName",
  "cpuModel",
  "cores",
  "memoryTotal",
  "cpu",
  "memory",
  "disk",
  "gpu",
  "loadAvg",
  "netBytes",
  "temp",
  "battery",
  "services",
  "uptime",
  "agentVersion",
] as const satisfies readonly (keyof SystemRowWithKey)[];

interface SizeConfig {
  iconSize: number;
  fontSize: "xs" | "sm";
  progressSize: "xs" | "sm";
  cellPadding: number;
  valueMiw: number;
}

const getSizeConfig = (width: number): SizeConfig => {
  if (width < 400) {
    return {
      iconSize: 10,
      fontSize: "xs",
      progressSize: "xs",
      cellPadding: 2,
      valueMiw: 30,
    };
  }
  return {
    iconSize: 14,
    fontSize: "sm",
    progressSize: "sm",
    cellPadding: 4,
    valueMiw: 38,
  };
};

const PercentCell = ({ value, size }: { value: number | null; size: SizeConfig }) => {
  if (value === null) return <Text size={size.fontSize}>—</Text>;
  return (
    <Group gap={8} wrap="nowrap" style={{ flex: 1 }}>
      <Text size={size.fontSize} fw={500} w={size.valueMiw} ta="left" style={{ whiteSpace: "nowrap", flexShrink: 0 }}>
        {formatPercent(value)}
      </Text>
      <Progress
        value={value}
        color={thresholdColor(value)}
        size={getProgressTrackSize(size.progressSize)}
        style={{ flex: 1 }}
      />
    </Group>
  );
};

export interface SystemInfoTableProps {
  rows: SystemTableRow[];
  options: {
    columns?: string[];
    statusFilter: string;
    fahrenheit: boolean;
    sortBy: string;
    sortDirection: string;
    columnOrder: string;
    columnWidths: string;
  };
  isEditMode: boolean;
  width: number;
  boardId?: string;
  itemId?: string;
  displayMode?: "compact" | "advanced";
  setOptions: (input: { newOptions: { columnOrder?: string; columnWidths?: string } }) => void;
  onRowClick?: (row: SystemTableRow) => void;
  isRowInteractive?: (row: SystemTableRow) => boolean;
}

export function SystemInfoTable({
  rows,
  options,
  isEditMode,
  width,
  boardId,
  itemId,
  setOptions,
  displayMode,
  onRowClick,
  isRowInteractive,
}: SystemInfoTableProps) {
  const t = useI18n("widget.beszelSystemTable");
  const tBeszel = useI18n("widget.beszel");
  const tHealth = useI18n("widget.healthMonitoring.rework");
  const tCommon = useI18n("common");
  const board = useOptionalBoard();
  const { data: session } = useSession();
  const { formatByteRate, formatBytes } = useByteFormatter();
  const hasChangeAccess = board ? constructBoardPermissions(board, session).hasChangeAccess : false;
  const isAdvanced = displayMode === "advanced";
  const size = useMemo(() => getSizeConfig(width), [width]);
  const visibleMetricKeys = useMemo(
    () => getBeszelTableVisibleMetricKeys(options, width, isAdvanced),
    [options, width, isAdvanced],
  );

  const { mutate: saveItemOptions } = clientApi.widget.options.saveItemOptions.useMutation({
    onError: () =>
      showErrorNotification({
        title: t("error.layoutSaveTitle"),
        message: t("error.layoutSaveMessage"),
      }),
  });
  const persistLayout = useTableLayoutPersistence({
    boardId,
    hasChangeAccess,
    itemId,
    saveItemOptions,
    setOptions,
  });

  const systemsWithSource = useMemo(() => {
    if (options.statusFilter === "all") return rows;
    return rows.filter((row) => row.status === options.statusFilter);
  }, [rows, options.statusFilter]);

  const [sortStatus, setSortStatus] = useState<DataTableSortStatus<SystemRowWithKey>>({
    columnAccessor: options.sortBy,
    direction: options.sortDirection as "asc" | "desc",
  });
  useEffect(() => {
    setSortStatus({
      columnAccessor: options.sortBy,
      direction: options.sortDirection as "asc" | "desc",
    });
  }, [options.sortBy, options.sortDirection]);

  const sortedSystems = useMemo(() => {
    if (!sortStatus.columnAccessor) return systemsWithSource;
    const accessor = sortStatus.columnAccessor as keyof SystemRowWithKey;
    const dir = directionMultiplier[sortStatus.direction] ?? 1;
    return systemsWithSource.toSorted((a, b) => {
      let aVal = a[accessor];
      let bVal = b[accessor];
      if (accessor === "loadAvg") {
        aVal = loadSortValue(a);
        bVal = loadSortValue(b);
      }
      if (aVal == null && bVal == null) {
        if (accessor === "loadAvg" && a.loadUnit === "load" && b.loadUnit === "load") {
          const first = a.loadAvg?.[0];
          const second = b.loadAvg?.[0];
          if (first != null && second != null) return (first - second) * dir;
        }
        return 0;
      }
      if (aVal == null) return 1;
      if (bVal == null) return -1;
      if (typeof aVal === "string" && typeof bVal === "string") return aVal.localeCompare(bVal) * dir;
      if (typeof aVal === "number" && typeof bVal === "number") return (aVal - bVal) * dir;
      return 0;
    });
  }, [systemsWithSource, sortStatus]);

  const columns = useMemo((): DataTableColumn<SystemRowWithKey>[] => {
    const hasLoad = rows.some((row) => row.loadUnit === "load" && row.loadAvg);
    const hasPercent = rows.some((row) => row.loadUnit === "percent" && row.loadAvg);
    let loadTitle = tBeszel("metric.loadAvg");
    if (hasPercent && !hasLoad) loadTitle = tHealth("cpuAverage");
    if (hasPercent && hasLoad) loadTitle += ` / ${invariantTechnicalLabels.cpu} %`;
    const cols: (DataTableColumn<SystemRowWithKey> | false)[] = [
      {
        accessor: "name",
        width: 160,
        ellipsis: true,
        title: (
          <Group gap={4} wrap="nowrap">
            <Server style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{tBeszel("metric.system")}</Text>
          </Group>
        ),
        sortable: true,
        render: (record) => {
          const interactive = !isEditMode && onRowClick && (isRowInteractive?.(record) ?? true);
          const label = [record.name, record.statusLabel].filter(Boolean).join(", ");
          const identity = (
            <Group gap={8} wrap="nowrap" title={label} style={{ overflow: "hidden", paddingInlineStart: 4 }}>
              <Box
                w={7}
                h={7}
                bg={record.statusColor ?? (record.status ? statusColorMap[record.status] : "gray")}
                style={{ borderRadius: "50%", flexShrink: 0 }}
                aria-hidden
              />
              <Stack gap={0} miw={0}>
                <Text size={size.fontSize} fw={500} truncate>
                  {record.name}
                </Text>
                {record.statusLabel && (
                  <Text size="xs" c="dimmed" truncate>
                    {record.statusLabel}
                  </Text>
                )}
              </Stack>
            </Group>
          );
          if (!interactive) return <span aria-label={label}>{identity}</span>;
          return (
            <UnstyledButton
              aria-label={label}
              onClick={(event) => {
                event.stopPropagation();
                onRowClick(record);
              }}
            >
              {identity}
            </UnstyledButton>
          );
        },
      },
      isAdvanced && {
        accessor: "integrationName",
        width: 140,
        ellipsis: true,
        title: tCommon("field.source"),
        sortable: true,
        render: (record) => <Text size={size.fontSize}>{record.integrationName}</Text>,
      },
      isAdvanced && {
        accessor: "hostname",
        width: 150,
        ellipsis: true,
        title: tBeszel("metric.hostname"),
        sortable: true,
        render: (record) => <Text size={size.fontSize}>{record.hostname || "—"}</Text>,
      },
      isAdvanced && {
        accessor: "osName",
        width: 160,
        ellipsis: true,
        title: invariantTechnicalLabels.os,
        sortable: true,
        render: (record) => <Text size={size.fontSize}>{record.osName || "—"}</Text>,
      },
      isAdvanced && {
        accessor: "cpuModel",
        width: 220,
        ellipsis: true,
        title: tBeszel("metric.cpuModel"),
        sortable: true,
        render: (record) => <Text size={size.fontSize}>{record.cpuModel || "—"}</Text>,
      },
      isAdvanced && {
        accessor: "cores",
        width: 80,
        title: tBeszel("metric.cores"),
        sortable: true,
        render: (record) => <Text size={size.fontSize}>{record.cores ?? "—"}</Text>,
      },
      isAdvanced && {
        accessor: "memoryTotal",
        width: 120,
        title: tBeszel("metric.memoryTotal"),
        sortable: true,
        render: (record) => (
          <Text size={size.fontSize}>
            {record.memoryTotal !== null && record.memoryTotal > 0 ? formatBytes(record.memoryTotal) : "—"}
          </Text>
        ),
      },
      visibleMetricKeys.has("showCpu") && {
        accessor: "cpu",
        width: 140,
        title: (
          <Group gap={4} wrap="nowrap">
            <Cpu style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{invariantTechnicalLabels.cpu}</Text>
          </Group>
        ),
        sortable: true,
        render: (record) => <PercentCell value={record.cpu} size={size} />,
      },
      visibleMetricKeys.has("showMemory") && {
        accessor: "memory",
        width: 140,
        title: (
          <Group gap={4} wrap="nowrap">
            <MemoryStick style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{tBeszel("metric.memory")}</Text>
          </Group>
        ),
        sortable: true,
        render: (record) => <PercentCell value={record.memory} size={size} />,
      },
      visibleMetricKeys.has("showDisk") && {
        accessor: "disk",
        width: 160,
        title: (
          <Group gap={4} wrap="nowrap">
            <HardDrive style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{tBeszel("metric.disk")}</Text>
          </Group>
        ),
        sortable: true,
        render: (record) =>
          record.beszel ? (
            <DiskUsage
              system={record.beszel}
              fontSize={size.fontSize}
              progressSize={size.progressSize}
              valueMiw={size.valueMiw}
              valueGap={8}
            />
          ) : (
            <PercentCell value={record.disk} size={size} />
          ),
      },
      visibleMetricKeys.has("showGpu") && {
        accessor: "gpu",
        width: 140,
        title: (
          <Group gap={4} wrap="nowrap">
            <Monitor style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{invariantTechnicalLabels.gpu}</Text>
          </Group>
        ),
        sortable: true,
        render: (record) => <PercentCell value={record.gpu} size={size} />,
      },
      visibleMetricKeys.has("showLoadAvg") && {
        accessor: "loadAvg",
        width: 100,
        title: (
          <Group gap={4} wrap="nowrap">
            <Activity style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{loadTitle}</Text>
          </Group>
        ),
        sortable: true,
        render: (record) => (
          <Group gap={8} wrap="nowrap">
            <Box w={7} h={7} bg={loadColor(record)} style={{ borderRadius: "50%", flexShrink: 0 }} />
            <Text size={size.fontSize}>{formatTableLoad(record)}</Text>
          </Group>
        ),
      },
      visibleMetricKeys.has("showNet") && {
        accessor: "netBytes",
        width: 100,
        title: (
          <Group gap={4} wrap="nowrap">
            <Network style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{tBeszel("metric.net")}</Text>
          </Group>
        ),
        sortable: true,
        render: (record) => (
          <Text size={size.fontSize} style={{ whiteSpace: "nowrap" }}>
            {record.beszel
              ? formatByteRate(record.netBytes ?? 0)
              : [
                  record.networkDown == null ? null : `↓ ${formatByteRate(record.networkDown)}`,
                  record.networkUp == null ? null : `↑ ${formatByteRate(record.networkUp)}`,
                ]
                  .filter(Boolean)
                  .join(" ") || "—"}
          </Text>
        ),
      },
      visibleMetricKeys.has("showTemp") && {
        accessor: "temp",
        width: 80,
        title: (
          <Group gap={4} wrap="nowrap">
            <Thermometer style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{tBeszel("metric.temp")}</Text>
          </Group>
        ),
        sortable: true,
        render: (record) => <Text size={size.fontSize}>{formatTemp(record.temp, options.fahrenheit)}</Text>,
      },
      visibleMetricKeys.has("showBattery") && {
        accessor: "battery",
        width: 70,
        title: (
          <Group gap={4} wrap="nowrap">
            <Battery style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{tBeszel("metric.battery")}</Text>
          </Group>
        ),
        render: (record) => <Text size={size.fontSize}>{record.battery ? `${record.battery[0]}%` : "—"}</Text>,
      },
      visibleMetricKeys.has("showServices") && {
        accessor: "services",
        width: 80,
        title: (
          <Group gap={4} wrap="nowrap">
            <Server style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{tCommon("services")}</Text>
          </Group>
        ),
        sortable: true,
        render: (record) => <Text size={size.fontSize}>{record.services ?? "—"}</Text>,
      },
      visibleMetricKeys.has("showUptime") && {
        accessor: "uptime",
        width: 90,
        title: (
          <Group gap={4} wrap="nowrap">
            <Activity style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{tBeszel("metric.uptime")}</Text>
          </Group>
        ),
        sortable: true,
        render: (record) => (
          <Text size={size.fontSize}>{record.uptime === null ? "—" : formatUptime(record.uptime)}</Text>
        ),
      },
      visibleMetricKeys.has("showAgent") && {
        accessor: "agentVersion",
        width: 90,
        title: (
          <Group gap={4} wrap="nowrap">
            <Wifi style={zoomCompensatedSize(size.iconSize)} />
            <Text inherit>{tBeszel("metric.agent")}</Text>
          </Group>
        ),
        sortable: true,
        render: (record) => <Text size={size.fontSize}>{record.agentVersion || "—"}</Text>,
      },
    ];

    return cols.filter(Boolean) as DataTableColumn<SystemRowWithKey>[];
  }, [
    formatByteRate,
    formatBytes,
    options.fahrenheit,
    tBeszel,
    tHealth,
    tCommon,
    rows,
    size,
    visibleMetricKeys,
    isAdvanced,
    onRowClick,
    isRowInteractive,
    isEditMode,
  ]);

  const { effectiveColumns, storeKey, onColumnLayoutChange, setColumnsOrder, setMultipleColumnWidths } =
    usePersistedTableLayout({
      columns,
      columnAccessors,
      columnOrder: options.columnOrder,
      columnWidths: options.columnWidths,
      itemId,
      storeKeyPrefix: "beszel-system-table",
      onLayoutChange: persistLayout,
    });

  const handleRowClick = useCallback(
    ({ record }: { record: SystemRowWithKey }) => {
      if (isRowInteractive && !isRowInteractive(record)) return;
      onRowClick?.(record);
    },
    [onRowClick, isRowInteractive],
  );

  const labels: Record<(typeof columnAccessors)[number], string> = {
    name: tBeszel("metric.system"),
    integrationName: tCommon("field.source"),
    hostname: tBeszel("metric.hostname"),
    osName: invariantTechnicalLabels.os,
    cpuModel: tBeszel("metric.cpuModel"),
    cores: tBeszel("metric.cores"),
    memoryTotal: tBeszel("metric.memoryTotal"),
    cpu: invariantTechnicalLabels.cpu,
    memory: tBeszel("metric.memory"),
    disk: tBeszel("metric.disk"),
    gpu: invariantTechnicalLabels.gpu,
    loadAvg: tBeszel("metric.loadAvg"),
    netBytes: tBeszel("metric.net"),
    temp: tBeszel("metric.temp"),
    battery: tBeszel("metric.battery"),
    services: tCommon("services"),
    uptime: tBeszel("metric.uptime"),
    agentVersion: tBeszel("metric.agent"),
  };
  const settingsColumns = effectiveColumns.flatMap((column) => {
    const accessor = String(column.accessor);
    if (!columnAccessors.some((key) => key === accessor)) return [];
    const columnWidth = Number.parseFloat(String(column.width));
    return [
      {
        accessor,
        label: labels[accessor as keyof typeof labels],
        width: Number.isFinite(columnWidth) ? columnWidth : 60,
      },
    ];
  });

  const table = (
    <Stack h="100%" gap={0} mih={0} miw={0}>
      {!isEditMode && (
        <ColumnSettings
          columns={settingsColumns}
          onOrderChange={(order) => {
            setColumnsOrder(order);
            onColumnLayoutChange("columnOrder");
          }}
          onWidthChange={(accessor, columnWidth) => {
            setMultipleColumnWidths([{ accessor, width: columnWidth }]);
            onColumnLayoutChange("columnWidths");
          }}
        />
      )}
      <Box flex={1} mih={0} miw={0}>
        <HomarrDataTable
          isEditMode={isEditMode}
          rowCursor="default"
          cellPadding={`${size.cellPadding}px 8px`}
          fz={size.fontSize}
          records={sortedSystems}
          columns={effectiveColumns}
          sortStatus={sortStatus}
          onSortStatusChange={setSortStatus}
          noRecordsText={tBeszel("empty.noSystems")}
          idAccessor="rowKey"
          storeColumnsKey={storeKey}
          onColumnLayoutChange={onColumnLayoutChange}
          onRowClick={isEditMode || !onRowClick ? undefined : handleRowClick}
        />
      </Box>
    </Stack>
  );

  return table;
}
