"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Box, Flex, Group, Progress, Text, UnstyledButton } from "@mantine/core";
import { useElementSize, useMergedRef } from "@mantine/hooks";
import { IconArrowUp } from "@tabler/icons-react";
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
import clsx from "clsx";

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
import classes from "./table.module.css";

const directionMultiplier: Record<string, number> = { asc: 1, desc: -1 };

type SystemRowWithKey = SystemTableRow;
type SortStatus = DataTableSortStatus<SystemRowWithKey>;

function textSortValue(value: string | undefined) {
  const text = value?.trim();
  if (!text || text === "-" || text === "–" || text === "—") return null;
  return text;
}

interface ColumnTitleProps {
  children: ReactNode;
  direction: SortStatus["direction"] | undefined;
  disabled: boolean;
  onSort?: () => void;
}

function ColumnTitle({ children, direction, disabled, onSort }: ColumnTitleProps) {
  const labelId = useId();
  const setHeaderAttributes = useCallback(
    (title: HTMLElement | null) => {
      const header = title?.closest("th");
      if (!header) return;

      // Mantine DataTable supports custom header contents but does not expose attributes for its <th>.
      header.scope = "col";
      header.setAttribute("aria-labelledby", labelId);
      if (direction === "asc") header.setAttribute("aria-sort", "ascending");
      if (direction === "desc") header.setAttribute("aria-sort", "descending");

      // The pointer grip is not a keyboard control. The column settings dialog provides reordering.
      const grip = header.querySelector<HTMLButtonElement>(".mantine-datatable-header-cell-draggable-action-icon");
      if (grip) {
        grip.tabIndex = -1;
        grip.parentElement?.setAttribute("aria-hidden", "true");
      }

      return () => {
        header.removeAttribute("aria-sort");
        header.removeAttribute("aria-labelledby");
      };
    },
    [direction, labelId],
  );

  if (!onSort)
    return (
      <span id={labelId} ref={setHeaderAttributes}>
        {children}
      </span>
    );
  return (
    <UnstyledButton
      ref={setHeaderAttributes}
      type="button"
      display="flex"
      w="100%"
      fz="inherit"
      className={classes.sortButton}
      disabled={disabled}
      onClick={onSort}
      title={typeof children === "string" ? children : undefined}
    >
      <span id={labelId} className={classes.columnLabel}>
        {children}
      </span>
      {direction && <IconArrowUp className={classes.sortDirection} style={zoomCompensatedSize(12)} aria-hidden />}
    </UnstyledButton>
  );
}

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
        aria-hidden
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
  displayScale?: number;
  boardId?: string;
  itemId?: string;
  displayMode?: "compact" | "advanced";
  setOptions: (input: { newOptions: { columnOrder?: string; columnWidths?: string } }) => void;
  onRowClick?: (row: SystemTableRow) => void;
  isRowInteractive?: (row: SystemTableRow) => boolean;
  leadingAction?: ReactNode;
  emptyMessage?: string;
  unavailableSources?: readonly string[];
}

export function SystemInfoTable({
  rows,
  options,
  isEditMode,
  width,
  displayScale,
  boardId,
  itemId,
  setOptions,
  displayMode,
  onRowClick,
  isRowInteractive,
  leadingAction,
  emptyMessage,
  unavailableSources,
}: SystemInfoTableProps) {
  const t = useI18n("widget.beszelSystemTable");
  const tBeszel = useI18n("widget.beszel");
  const tHealth = useI18n("widget.healthMonitoring.rework");
  const tCommon = useI18n("common");
  const board = useOptionalBoard();
  const { data: session } = useSession();
  const { formatByteRate, formatBytes } = useByteFormatter();
  const panelRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const observed = useElementSize<HTMLDivElement>();
  const viewportRef = useMergedRef(tableRef, observed.ref);
  const [panelHeight, setPanelHeight] = useState(0);
  const [panelWidth, setPanelWidth] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);
  useLayoutEffect(() => {
    // Board canvas scaling can make logical layout dimensions much larger than the visible tile.
    const panelBounds = panelRef.current?.getBoundingClientRect();
    setPanelHeight(Math.round(panelBounds?.height ?? 0));
    setPanelWidth(Math.round(panelBounds?.width ?? 0));
    setViewportWidth(Math.round(tableRef.current?.getBoundingClientRect().width ?? 0));
  }, [observed.width, observed.height, displayScale]);
  const hasChangeAccess = board ? constructBoardPermissions(board, session).hasChangeAccess : false;
  const isAdvanced = displayMode === "advanced";
  const size = useMemo(() => getSizeConfig(width), [width]);
  const visibleMetricKeys = useMemo(
    () => getBeszelTableVisibleMetricKeys(options, width, isAdvanced),
    [options, width, isAdvanced],
  );

  const { mutateAsync: saveItemOptions } = clientApi.widget.options.saveGuardedItemOptions.useMutation({
    scope: { id: `beszel-table-layout:${boardId ?? "preview"}:${itemId ?? "preview"}` },
    onError: () =>
      showErrorNotification({
        title: t("error.layoutSaveTitle"),
        message: t("error.layoutSaveMessage"),
      }),
  });
  const persistLayout = useTableLayoutPersistence({
    board,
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

  const [sortStatus, setSortStatus] = useState<SortStatus>({
    columnAccessor: options.sortBy,
    direction: options.sortDirection as "asc" | "desc",
  });
  useEffect(() => {
    setSortStatus({
      columnAccessor: options.sortBy,
      direction: options.sortDirection as "asc" | "desc",
    });
  }, [options.sortBy, options.sortDirection]);

  const sortColumn = useCallback((columnAccessor: SortStatus["columnAccessor"]) => {
    setSortStatus((previous) => {
      let direction = previous.direction;
      if (previous.columnAccessor === columnAccessor) direction = direction === "asc" ? "desc" : "asc";
      return { columnAccessor, direction };
    });
  }, []);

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
        // Raw loads without core counts follow comparable values and still sort ahead of missing readings.
        if (aVal === null && bVal === null) {
          aVal = a.loadAvg?.[0] ?? null;
          bVal = b.loadAvg?.[0] ?? null;
        }
      } else if (
        accessor === "hostname" ||
        accessor === "osName" ||
        accessor === "cpuModel" ||
        accessor === "agentVersion"
      ) {
        aVal = textSortValue(a[accessor]);
        bVal = textSortValue(b[accessor]);
      }
      if (aVal == null && bVal == null) return 0;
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
    const wrapLoad = rows.some((row) => !row.beszel);
    let loadTitle = tBeszel("metric.loadAvg");
    if (hasPercent && !hasLoad) loadTitle = tHealth("cpuAverage");
    if (hasPercent && hasLoad) loadTitle += ` / ${invariantTechnicalLabels.cpu} %`;
    const cols: (DataTableColumn<SystemRowWithKey> | false)[] = [
      {
        accessor: "name",
        width: 160,
        ellipsis: true,
        title: (
          <Group component="span" gap={4} wrap="nowrap">
            <Server style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit>
              {tBeszel("metric.system")}
            </Text>
          </Group>
        ),
        sortable: true,
        render: (record) => {
          const interactive = !isEditMode && onRowClick && (isRowInteractive?.(record) ?? true);
          const label = [record.name, record.statusLabel, record.sourceLabel, record.statusDetail]
            .filter(Boolean)
            .join(", ");
          const inlineStatus = Boolean(record.beszel || record.sourceLabel || record.statusDetail);
          let secondaryStatus = record.statusLabel;
          if (inlineStatus) secondaryStatus = record.statusDetail;
          const identity = (
            <Group component="span" gap={8} wrap="nowrap" title={label} className={classes.rowIdentity}>
              <Box
                component="span"
                w={7}
                h={7}
                bg={record.statusColor ?? (record.status ? statusColorMap[record.status] : "gray")}
                style={{ borderRadius: "50%", flexShrink: 0 }}
                aria-hidden
              />
              <Box component="span" display="block" miw={0}>
                <Group component="span" gap={6} wrap="nowrap">
                  <Text component="span" size={size.fontSize} fw={500} maw="100%" truncate style={{ flexShrink: 0 }}>
                    {record.name}
                  </Text>
                  {inlineStatus && record.statusLabel && (
                    <Text
                      component="span"
                      size="xs"
                      c="dimmed"
                      miw={0}
                      maw="55%"
                      truncate
                      className={classes.inlineStatus}
                    >
                      {record.statusLabel}
                    </Text>
                  )}
                </Group>
                {record.sourceLabel && (
                  <Text component="span" display="block" size="xs" c="dimmed" truncate>
                    {record.sourceLabel}
                  </Text>
                )}
                {secondaryStatus && (
                  <Text component="span" display="block" size="xs" c="dimmed" truncate>
                    {secondaryStatus}
                  </Text>
                )}
              </Box>
            </Group>
          );
          if (!interactive) return identity;
          return (
            <UnstyledButton
              aria-label={label}
              maw="100%"
              className={classes.rowNameButton}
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
          <Group component="span" gap={4} wrap="nowrap">
            <Cpu style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit>
              {invariantTechnicalLabels.cpu}
            </Text>
          </Group>
        ),
        sortable: true,
        render: (record) => <PercentCell value={record.cpu} size={size} />,
      },
      visibleMetricKeys.has("showMemory") && {
        accessor: "memory",
        width: 140,
        title: (
          <Group component="span" gap={4} wrap="nowrap">
            <MemoryStick style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit>
              {tBeszel("metric.memory")}
            </Text>
          </Group>
        ),
        sortable: true,
        render: (record) => <PercentCell value={record.memory} size={size} />,
      },
      visibleMetricKeys.has("showDisk") && {
        accessor: "disk",
        width: 160,
        title: (
          <Group component="span" gap={4} wrap="nowrap">
            <HardDrive style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit>
              {tBeszel("metric.disk")}
            </Text>
          </Group>
        ),
        sortable: true,
        render: (record) =>
          record.beszel && record.disk !== null ? (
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
          <Group component="span" gap={4} wrap="nowrap">
            <Monitor style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit>
              {invariantTechnicalLabels.gpu}
            </Text>
          </Group>
        ),
        sortable: true,
        render: (record) => <PercentCell value={record.gpu} size={size} />,
      },
      visibleMetricKeys.has("showLoadAvg") && {
        accessor: "loadAvg",
        width: 100,
        title: (
          <Group component="span" gap={4} wrap="nowrap">
            <Activity style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit style={hasPercent ? { whiteSpace: "normal" } : undefined}>
              {loadTitle}
            </Text>
          </Group>
        ),
        sortable: true,
        render: (record) => (
          <Group gap={8} wrap="nowrap">
            <Box w={7} h={7} bg={loadColor(record)} style={{ borderRadius: "50%", flexShrink: 0 }} />
            <Text size={size.fontSize} miw={0} style={wrapLoad ? { whiteSpace: "normal" } : undefined}>
              {formatTableLoad(record)}
            </Text>
          </Group>
        ),
      },
      visibleMetricKeys.has("showNet") && {
        accessor: "netBytes",
        width: 100,
        title: (
          <Group component="span" gap={4} wrap="nowrap">
            <Network style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit>
              {tBeszel("metric.net")}
            </Text>
          </Group>
        ),
        sortable: true,
        render: (record) => {
          const rates: string[] = [];
          if (record.beszel && record.netBytes !== null) rates.push(formatByteRate(record.netBytes));
          if (record.networkDown != null) rates.push(`↓ ${formatByteRate(record.networkDown)}`);
          if (record.networkUp != null) rates.push(`↑ ${formatByteRate(record.networkUp)}`);
          if (rates.length > 1)
            return rates.map((rate) => (
              <Text key={rate} size={size.fontSize} style={{ whiteSpace: "normal" }}>
                {rate}
              </Text>
            ));
          return (
            <Text size={size.fontSize} style={{ whiteSpace: "nowrap" }}>
              {rates.join(" ") || "—"}
            </Text>
          );
        },
      },
      visibleMetricKeys.has("showTemp") && {
        accessor: "temp",
        width: 80,
        title: (
          <Group component="span" gap={4} wrap="nowrap">
            <Thermometer style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit>
              {tBeszel("metric.temp")}
            </Text>
          </Group>
        ),
        sortable: true,
        render: (record) => <Text size={size.fontSize}>{formatTemp(record.temp, options.fahrenheit)}</Text>,
      },
      visibleMetricKeys.has("showBattery") && {
        accessor: "battery",
        width: 70,
        title: (
          <Group component="span" gap={4} wrap="nowrap">
            <Battery style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit>
              {tBeszel("metric.battery")}
            </Text>
          </Group>
        ),
        render: (record) => <Text size={size.fontSize}>{record.battery ? `${record.battery[0]}%` : "—"}</Text>,
      },
      visibleMetricKeys.has("showServices") && {
        accessor: "services",
        width: 80,
        title: (
          <Group component="span" gap={4} wrap="nowrap">
            <Server style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit>
              {tCommon("services")}
            </Text>
          </Group>
        ),
        sortable: true,
        render: (record) => <Text size={size.fontSize}>{record.services ?? "—"}</Text>,
      },
      visibleMetricKeys.has("showUptime") && {
        accessor: "uptime",
        width: 90,
        title: (
          <Group component="span" gap={4} wrap="nowrap">
            <Activity style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit>
              {tBeszel("metric.uptime")}
            </Text>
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
          <Group component="span" gap={4} wrap="nowrap">
            <Wifi style={zoomCompensatedSize(size.iconSize)} aria-hidden />
            <Text component="span" inherit>
              {tBeszel("metric.agent")}
            </Text>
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
      ...persistLayout,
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

  const tableColumns = useMemo(
    () =>
      effectiveColumns.map(({ title, sortable, accessor, ...column }) => ({
        ...column,
        accessor,
        titleClassName: classes.columnHeader,
        title: (
          <ColumnTitle
            direction={sortStatus.columnAccessor === accessor ? sortStatus.direction : undefined}
            disabled={isEditMode}
            onSort={sortable ? () => sortColumn(accessor) : undefined}
          >
            {title}
          </ColumnTitle>
        ),
      })),
    [effectiveColumns, isEditMode, sortColumn, sortStatus],
  );

  const totalColumnWidth = settingsColumns.reduce((total, column) => total + column.width, 0);
  // A short tile can use its full body width when only the metric header needs space for settings.
  const compactColumns =
    !isEditMode &&
    !isAdvanced &&
    panelHeight > 0 &&
    panelHeight < 56 &&
    panelWidth < 120 &&
    settingsColumns.length === 2 &&
    settingsColumns.every(({ accessor, width: columnWidth }) => {
      const fittedWidth = (columnWidth / totalColumnWidth) * panelWidth;
      const minimumReadableWidth = accessor === "name" ? 46 : 51;
      return fittedWidth >= minimumReadableWidth;
    });
  const preserveColumnWidths =
    !compactColumns &&
    viewportWidth > 0 &&
    settingsColumns.some(({ accessor, width: columnWidth }) => {
      const fittedWidth = (columnWidth / totalColumnWidth) * viewportWidth;
      const minimumReadableWidth = accessor === "name" ? 60 : 44;
      return fittedWidth < minimumReadableWidth;
    });

  const compact = !isEditMode && panelHeight < 160;
  const corner = compactColumns || (compact && panelWidth > 0 && panelWidth < 64);
  const rail = compact && !corner;
  let settingsClass: string | undefined;
  if (rail) settingsClass = classes.settingsRail;
  if (corner) {
    settingsClass = clsx(
      classes.settingsCorner,
      compactColumns && settingsColumns[1]?.accessor === "name" && classes.settingsCornerStart,
    );
  }
  const toolbarAction = !compact && leadingAction;
  const columnSettings = !isEditMode && (
    <ColumnSettings
      columns={settingsColumns}
      unavailableSources={unavailableSources}
      filter={compact && leadingAction}
      onOrderChange={(order) => {
        setColumnsOrder(order);
        onColumnLayoutChange("columnOrder");
      }}
      onWidthChange={(accessor, columnWidth) => {
        setMultipleColumnWidths([{ accessor, width: columnWidth }]);
        onColumnLayoutChange("columnWidths");
      }}
    />
  );

  return (
    <Flex ref={panelRef} h="100%" mih={0} miw={0} pos="relative" direction={rail ? "row-reverse" : "column"}>
      {(toolbarAction || columnSettings) && (
        <Group gap={4} wrap="nowrap" justify="flex-end" className={settingsClass}>
          {toolbarAction && (
            <Box flex={1} miw={0}>
              {toolbarAction}
            </Box>
          )}
          {columnSettings}
        </Group>
      )}
      <Box ref={viewportRef} flex={1} mih={0} miw={0}>
        <HomarrDataTable
          isEditMode={isEditMode}
          className={clsx(
            panelHeight > 0 && panelHeight < 80 && classes.shortTable,
            compactColumns && classes.compactColumns,
          )}
          aria-label={t("name")}
          rowCursor="default"
          cellPadding={compactColumns ? "1px 4px" : `${size.cellPadding}px 8px`}
          fz={size.fontSize}
          records={sortedSystems}
          columns={tableColumns}
          preserveColumnWidths={preserveColumnWidths}
          scrollAreaProps={
            (preserveColumnWidths || compactColumns) && !isEditMode
              ? { viewportProps: { tabIndex: 0, role: "region", "aria-label": t("name") } }
              : undefined
          }
          noRecordsText={emptyMessage ?? tBeszel("empty.noSystems")}
          idAccessor="rowKey"
          storeColumnsKey={storeKey}
          onColumnLayoutChange={onColumnLayoutChange}
          onRowClick={isEditMode || !onRowClick ? undefined : handleRowClick}
        />
      </Box>
    </Flex>
  );
}
