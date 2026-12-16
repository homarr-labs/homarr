"use client";

import dynamic from "next/dynamic";
import {
  Badge,
  Box,
  Button,
  Group,
  Progress,
  SegmentedControl,
  Select,
  Stack,
  Text,
  VisuallyHidden,
} from "@mantine/core";
import { useLocalStorage, useMediaQuery } from "@mantine/hooks";

import { clientApi } from "@homarr/api/client";
import { isTrpcForbiddenError } from "@homarr/api/query-cache";
import { useSession } from "@homarr/auth/client";
import type { ClusterHealthMonitoring as ClusterData, Resource } from "@homarr/integrations/types";
import { useByteFormatter } from "@homarr/settings";
import { useCurrentIntlLocale, useI18n } from "@homarr/translation/client";

import { thresholdColor } from "../../beszel/_shared/colors";
import { formatPercent } from "../../beszel/_shared/format";
import { isInitialWidgetQueryPending } from "../../common/query-state";
import { WidgetQueryLoadingState } from "../../common/query-state-indicator";
import { useWidgetNow } from "../../common/use-widget-now";
import { getWidgetRefreshInterval } from "../../refresh-interval";
import { useDemoReadOnly } from "../../demo-read-only";
import classes from "../health-monitoring.module.css";
import type { WidgetComponentProps } from "../../definition";
import { isStaleReading, uptime } from "../display";
import { getClusterVisibleSections } from "./accordion-state";
import { clusterCapacity } from "./resource-data";
import { ResourceTable } from "./resource-table";

const ClusterAdvanced = dynamic(() => import("./cluster-advanced").then((module) => module.ClusterAdvanced), {
  loading: WidgetQueryLoadingState,
});

type Section = Resource["type"];
type Props = WidgetComponentProps<"healthMonitoring">;

export function useClusterHealth(integrationIds: string[], { options, displayMode }: Props) {
  const t = useI18n("widget.healthMonitoring");
  const tr = useI18n("widget.healthMonitoring.rework");
  const locale = useCurrentIntlLocale();
  const now = useWidgetNow()?.getTime();
  const refreshInterval = getWidgetRefreshInterval(options, 10);
  const demoReadOnly = useDemoReadOnly();
  let pollInterval: number | false = refreshInterval * 1000;
  if (demoReadOnly) pollInterval = false;
  const queries = clientApi.useQueries((api) =>
    integrationIds.map((integrationId) =>
      api.widget.healthMonitoring.getClusterHealthStatus(
        { integrationId, refreshInterval },
        { refetchInterval: pollInterval },
      ),
    ),
  );
  if (integrationIds.length === 0) return [];
  const sections = [...new Set(getClusterVisibleSections(displayMode, options.visibleClusterSections))];
  return integrationIds.flatMap((integrationId, index) => {
    const query = queries[index];
    if (!query) return [];
    let data = query.data;
    if (isTrpcForbiddenError(query.error)) data = undefined;
    const pending = isInitialWidgetQueryPending(query) && query.fetchStatus !== "paused";
    let refreshMessage: string | undefined;
    if (query.isError || query.fetchStatus === "paused") refreshMessage = tr("refreshFailed");
    if (!demoReadOnly && query.dataUpdatedAt > 0 && isStaleReading(query.dataUpdatedAt, now, refreshInterval)) {
      refreshMessage = tr("stale", {
        time: new Date(query.dataUpdatedAt).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }),
      });
    }
    const records: Record<Section, Resource[]> = {
      node: data?.nodes ?? [],
      qemu: data?.vms ?? [],
      lxc: data?.lxcs ?? [],
      storage: data?.storages ?? [],
    };
    const choices = sections.map((section) => {
      const active = records[section].filter((resource) => resource.isRunning).length;
      const total = records[section].length;
      let state: "unknown" | "attention" | "healthy" = "attention";
      if (total === 0) state = "unknown";
      else if (active === total || (options.sectionIndicatorRequirement === "any" && active > 0)) state = "healthy";
      return {
        value: section,
        label: t(`cluster.resource.${section}.name`),
        count: `${active}/${total}`,
        state,
        color: { unknown: "gray", attention: "orange", healthy: "teal" }[state],
        status: tr(state === "unknown" ? "noClusterResources" : state),
      };
    });
    const attention = choices.some((choice) => choice.state === "attention");
    let status = tr("unknown");
    if (choices.some((choice) => choice.state === "healthy")) status = tr("healthy");
    if (attention) status = tr("attention");
    if (refreshMessage) status = tr("staleShort");
    if (!data) status = pending ? "" : tr("unavailable");
    return [
      {
        integrationId,
        data,
        query,
        pending,
        refreshMessage,
        records,
        choices,
        status,
        needsAttention: !pending && (!data || Boolean(refreshMessage) || attention),
      },
    ];
  });
}

export function ClusterHealthMonitoring({
  cluster,
  ...props
}: Props & { integrationId: string; integrationName?: string; cluster: ReturnType<typeof useClusterHealth>[number] }) {
  const { query, pending, data, refreshMessage, records, choices } = cluster;
  const tr = useI18n("widget.healthMonitoring.rework");
  const { data: session } = useSession();
  const coarsePointer = useMediaQuery("(any-pointer: coarse)");
  const [savedSection, setSection] = useLocalStorage<string>({
    key:
      "health-resource-section-" +
      (session?.user.id ?? "anonymous") +
      "-" +
      props.boardId +
      "-" +
      props.itemId +
      "-" +
      props.integrationId,
    defaultValue: "node",
  });
  const selected = choices.find((choice) => choice.value === savedSection)?.value ?? choices[0]?.value;
  let scale = 1;
  if (props.displayMode !== "advanced" && Number.isFinite(props.displayScale) && (props.displayScale ?? 0) > 0)
    scale = props.displayScale ?? 1;
  const width = props.width * scale;
  const height = props.height * scale;
  const showCapacity = height >= 290 && (props.displayMode === "advanced" || props.options.cpu || props.options.memory);
  const short = height < 150;
  let padding = 10;
  let gap = 8;
  if (height < 110) {
    padding = 6;
    gap = 6;
  }
  let headerHeight = 22;
  if (short) headerHeight = 0;
  let categoryHeight = 30;
  if (coarsePointer) categoryHeight = 48;
  let reservedHeight = padding * 2 + headerHeight + categoryHeight + gap;
  if (!short) reservedHeight += gap;
  if (showCapacity) reservedHeight += 54;
  if (refreshMessage) reservedHeight += 22;
  const minimumTableHeight = coarsePointer ? 44 : 22;
  const bodyHeight = Math.max(minimumTableHeight, height - reservedHeight);
  if (pending) return <WidgetQueryLoadingState />;
  if (!data)
    return (
      <Stack gap="xs" p={padding} h="100%" justify="safe center" style={{ overflowY: "auto" }}>
        <Text size="sm" fw={600}>
          {props.integrationName ?? "Proxmox"}
        </Text>
        <Text component="output" size="xs" aria-live="polite">
          {tr("clusterUnavailable")}
        </Text>
        <Button
          size="compact-sm"
          variant="light"
          disabled={props.isEditMode}
          loading={query.isFetching}
          onClick={() => void query.refetch()}
          style={{ flexShrink: 0 }}
        >
          {tr("clusterRetry")}
        </Button>
      </Stack>
    );
  if (props.displayMode === "advanced")
    return (
      <ClusterAdvanced data={data} width={width} height={height} refreshMessage={refreshMessage} widgetProps={props} />
    );
  const uptimes = data.nodes.flatMap((node) => {
    if (node.isRunning && node.uptime !== null && Number.isFinite(node.uptime) && node.uptime >= 0)
      return [node.uptime];
    return [];
  });
  let longestUptime;
  if (uptimes.length > 0 && props.options.showUptime) longestUptime = uptime(Math.max(...uptimes), tr);
  return (
    <Stack gap={gap} p={padding} h="100%" miw={0} mih={0} style={{ overflowX: "hidden", overflowY: "auto" }}>
      {!short && (
        <Group justify="space-between" wrap="nowrap" gap="xs" h={headerHeight} style={{ flexShrink: 0 }}>
          <Text size="sm" fw={650} truncate>
            {props.integrationName ?? "Proxmox"}
          </Text>
          <Group gap="sm" wrap="nowrap" style={{ flexShrink: 0 }}>
            {longestUptime && (
              <Text size="xs" c="dimmed" title={tr("nodeUptime")}>
                {tr("uptime")} {longestUptime}
              </Text>
            )}
            <Text size="xs" c="dimmed">
              {tr("clusterActive", {
                active: data.nodes.filter((node) => node.isRunning).length,
                total: data.nodes.length,
              })}
            </Text>
          </Group>
        </Group>
      )}
      {refreshMessage && (
        <Text component="output" size="xs" c="var(--health-warning)" aria-live="polite" title={refreshMessage}>
          {refreshMessage}
        </Text>
      )}
      {showCapacity && <ClusterCapacity data={data} options={props.options} advanced={false} />}
      {selected && (
        <>
          {(width < 520 || short) && (
            <Select
              classNames={{ input: classes.touchControl, option: classes.touchControl }}
              size="xs"
              value={selected}
              onChange={(value) => {
                if (value) setSection(value);
              }}
              data={choices.map((choice) => ({
                value: choice.value,
                label: `${choice.label} · ${choice.count} · ${choice.status}`,
              }))}
              aria-label={tr("clusterResources")}
              disabled={props.isEditMode}
              allowDeselect={false}
              styles={{ root: { flexShrink: 0 } }}
            />
          )}
          {width >= 520 && !short && (
            <SegmentedControl
              classNames={{ label: classes.touchControl }}
              fullWidth
              size="xs"
              value={selected}
              aria-label={tr("clusterResources")}
              disabled={props.isEditMode}
              onChange={setSection}
              transitionDuration={0}
              style={{ flexShrink: 0 }}
              data={choices.map((choice) => ({
                value: choice.value,
                label: (
                  <Group gap={5} justify="center" wrap="nowrap" title={choice.status}>
                    <Text size="xs">{choice.label}</Text>
                    <Badge
                      size="xs"
                      variant="light"
                      color={choice.color}
                      c="var(--mantine-color-text)"
                      px={4}
                      style={{ flexShrink: 0 }}
                    >
                      {choice.count}
                    </Badge>
                    <VisuallyHidden>{choice.status}</VisuallyHidden>
                  </Group>
                ),
              }))}
            />
          )}
          <Box flex={1} mih={minimumTableHeight} miw={0} style={{ overflow: "hidden" }}>
            <ResourceTable
              key={`${props.integrationId}:${selected}`}
              type={selected}
              data={records[selected]}
              widgetProps={{ ...props, width: width - padding * 2, height: bodyHeight, displayScale: 1 }}
            />
          </Box>
        </>
      )}
    </Stack>
  );
}

function ClusterCapacity({
  data,
  options,
  advanced,
}: {
  data: ClusterData;
  options: WidgetComponentProps<"healthMonitoring">["options"];
  advanced: boolean;
}) {
  const t = useI18n("widget.healthMonitoring.rework");
  const { formatBytesPair } = useByteFormatter();
  const cpuCapacity = clusterCapacity(data.nodes, "cpu");
  const memoryCapacity = clusterCapacity(data.nodes, "memory");
  let cpu: number | null = null;
  let ram: number | null = null;
  let cpuContext = t("unknown");
  let memoryContext = t("unknown");
  if (cpuCapacity) {
    cpu = (cpuCapacity.used / cpuCapacity.total) * 100;
    cpuContext = t("clusterCores", { count: cpuCapacity.total });
  }
  if (memoryCapacity) {
    ram = (memoryCapacity.used / memoryCapacity.total) * 100;
    const memory = formatBytesPair(memoryCapacity.used, memoryCapacity.total);
    memoryContext = memory.used + " / " + memory.total;
  }
  return (
    <Group grow gap="lg" wrap="nowrap" align="flex-start" style={{ flexShrink: 0 }}>
      {(advanced || options.cpu) && <Capacity label={t("cpu")} value={cpu} context={cpuContext} />}
      {(advanced || options.memory) && <Capacity label={t("memory")} value={ram} context={memoryContext} />}
    </Group>
  );
}

function Capacity({ label, value, context }: { label: string; value: number | null; context: string }) {
  let formatted = "—";
  let color = "gray";
  let percentage: number | null = null;
  if (value !== null && Number.isFinite(value)) {
    formatted = formatPercent(value);
    color = thresholdColor(value);
    percentage = Math.max(0, Math.min(100, value));
  }
  return (
    <Stack gap={3} miw={0}>
      <Group justify="space-between" gap={6} wrap="nowrap">
        <Text size="xs" c="dimmed">
          {label}
        </Text>
        <Text size="sm" fw={650} style={{ fontVariantNumeric: "tabular-nums" }}>
          {formatted}
        </Text>
      </Group>
      {percentage !== null && (
        <Progress value={percentage} size={4} color={color} aria-label={label + ": " + formatted} />
      )}
      <Text size="xs" c="dimmed" truncate>
        {context}
      </Text>
    </Stack>
  );
}
