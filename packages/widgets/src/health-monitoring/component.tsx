"use client";

import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { ActionIcon, Box, Button, Flex, Group, Select, Stack, Tabs } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconAlertTriangle, IconArrowsMaximize } from "@tabler/icons-react";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";
import { useSession } from "@homarr/auth/client";
import { useI18n } from "@homarr/translation/client";
import { zoomCompensatedSize } from "@homarr/ui";

import type { WidgetComponentProps } from "../definition";
import { getUsableWidgetQueryData, isInitialWidgetQueryPending } from "../common/query-state";
import { WidgetQueryLoadingState } from "../common/query-state-indicator";
import { ClusterHealthMonitoring, useClusterHealth } from "./cluster/cluster-health";
import { partitionHealthMonitoringIntegrations } from "./integration-selection";
import { SystemHealthMonitoring } from "./system-health";
import type { HealthOptions } from "./display";
import { useHealthBounds } from "./use-health-bounds";
import classes from "./health-monitoring.module.css";

type Props = WidgetComponentProps<"healthMonitoring">;

export default function HealthMonitoringWidget(props: Props) {
  const bounds = useHealthBounds(props.displayScale);
  const advanced = props.displayMode === "advanced";
  let scale = props.displayScale ?? 1;
  if (advanced || !Number.isFinite(scale) || scale <= 0) scale = 1;
  const height = bounds.height || props.height * scale;
  const overflow = advanced ? "hidden auto" : "hidden";
  const closeButtonSpace = advanced && height < 300 ? 36 : undefined;
  return (
    <Box ref={bounds.ref} h="100%" mih={0} miw={0} pr={closeButtonSpace} className={classes.root} style={{ overflow }}>
      <HealthMonitoringContent
        key={JSON.stringify([
          props.itemId,
          props.isEditMode,
          props.options.defaultTab,
          props.options.healthFilter,
          props.options.historyWindow,
        ])}
        {...props}
        width={bounds.width || props.width * scale}
        height={height}
        displayScale={scale}
      />
    </Box>
  );
}

function HealthMonitoringContent(props: Props) {
  const [overrides, setOverrides] = useState<Partial<HealthOptions>>({});
  const options = { ...props.options, ...overrides };
  function onPreferences(changes: Partial<HealthOptions>) {
    if (!props.isEditMode) setOverrides((previous) => ({ ...previous, ...changes }));
  }
  const integrationsQuery = clientApi.integration.byIds.useQuery(props.integrationIds, { refetchInterval: false });
  const t = useI18n("widget.healthMonitoring");
  const advanced = useI18n("item.advancedFocus");
  const coarsePointer = useMediaQuery("(any-pointer: coarse)");
  const showExpand =
    coarsePointer && props.displayMode !== "advanced" && !props.isEditMode && Boolean(props.openAdvancedView);
  const accessible = getUsableWidgetQueryData(integrationsQuery);
  const { integrations, clusterIntegrationIds, systemIntegrationIds } = useMemo(() => {
    const byId = new Map(accessible?.map((integration) => [integration.id, integration]));
    const selected = [...new Set(props.integrationIds)].flatMap((id) => {
      const integration = byId.get(id);
      if (integration) return [integration];
      return [];
    });
    return { integrations: selected, ...partitionHealthMonitoringIntegrations(selected) };
  }, [accessible, props.integrationIds]);
  const clusterHealth = useClusterHealth(clusterIntegrationIds, props);
  if (isInitialWidgetQueryPending(integrationsQuery)) return <WidgetQueryLoadingState />;
  const system = (
    <BoundedSystems
      {...props}
      options={options}
      integrations={integrations}
      integrationIds={systemIntegrationIds}
      onPreferences={onPreferences}
    />
  );
  const clusterWarning = clusterHealth.some((cluster) => cluster.needsAttention) && (
    <IconAlertTriangle
      aria-label={t("rework.attention")}
      color="var(--health-warning)"
      style={zoomCompensatedSize(16)}
    />
  );
  const clusters = (
    <ClusterPanels
      {...props}
      integrationIds={clusterIntegrationIds}
      clusters={clusterHealth}
      warning={systemIntegrationIds.length === 0 && clusterWarning}
    />
  );
  const expandIcon = (
    <ActionIcon
      size={44}
      variant="subtle"
      color="gray"
      aria-label={advanced("open")}
      aria-haspopup="dialog"
      data-widget-advanced-focus-trigger
      onClick={props.openAdvancedView}
    >
      <IconArrowsMaximize style={zoomCompensatedSize(18)} aria-hidden />
    </ActionIcon>
  );
  if (clusterIntegrationIds.length === 0 || systemIntegrationIds.length === 0) {
    let panel = system;
    if (systemIntegrationIds.length === 0 && clusterIntegrationIds.length > 0) panel = clusters;
    if (!showExpand) return panel;
    const short = props.height < 180;
    return (
      <Flex h="100%" mih={0} miw={0} direction={short ? "row" : "column"}>
        <Box flex={1} miw={0} mih={0}>
          {panel}
        </Box>
        <Button
          h={44}
          w={short ? 44 : undefined}
          px={short ? 0 : undefined}
          aria-label={advanced("open")}
          aria-haspopup="dialog"
          data-widget-advanced-focus-trigger
          variant="subtle"
          color="gray"
          onClick={props.openAdvancedView}
          style={{ flexShrink: 0 }}
        >
          <Group gap={6} wrap="nowrap">
            <IconArrowsMaximize style={zoomCompensatedSize(16)} aria-hidden />
            {!short && advanced("open")}
          </Group>
        </Button>
      </Flex>
    );
  }
  const tabs: ("system" | "cluster")[] = ["system", "cluster"];
  if (props.options.tabOrder === "cluster-first") tabs.reverse();
  return (
    <Tabs
      keepMountedMode="display-none"
      value={options.defaultTab}
      onChange={(value) => {
        if (value === "system" || value === "cluster") onPreferences({ defaultTab: value });
      }}
      h="100%"
      style={{ display: "flex", flexDirection: "column", minHeight: 0 }}
    >
      <Group gap={0} wrap="nowrap" style={{ flexShrink: 0 }}>
        <Tabs.List grow flex={1} miw={0} style={{ flexWrap: "nowrap" }}>
          {tabs.map((tab) => (
            <Tabs.Tab
              key={tab}
              value={tab}
              rightSection={tab === "cluster" && clusterWarning}
              fz="xs"
              miw={0}
              px={props.width < 240 ? 4 : undefined}
              mih={showExpand ? 44 : undefined}
              disabled={props.isEditMode}
            >
              {t(("tab." + tab) as "tab.system")}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {showExpand && expandIcon}
      </Group>
      <Tabs.Panel value="system" style={{ flex: 1, minHeight: 0 }}>
        {system}
      </Tabs.Panel>
      <Tabs.Panel value="cluster" style={{ flex: 1, minHeight: 0 }}>
        {clusters}
      </Tabs.Panel>
    </Tabs>
  );
}

function BoundedSystems(
  props: Props & {
    integrations: RouterOutputs["integration"]["byIds"];
    onPreferences: (changes: Partial<HealthOptions>) => void;
  },
) {
  const bounds = useHealthBounds(props.displayScale);
  return (
    <Box ref={bounds.ref} h="100%" mih={0} miw={0}>
      <SystemHealthMonitoring {...props} width={bounds.width || props.width} height={bounds.height || props.height} />
    </Box>
  );
}

function ClusterPanels({
  clusters,
  warning,
  ...props
}: Props & { clusters: ReturnType<typeof useClusterHealth>; warning: ReactNode }) {
  const [selected, setSelected] = useState("");
  const t = useI18n("widget.healthMonitoring");
  const bounds = useHealthBounds(props.displayScale);
  const { data: session } = useSession();
  const integrations = clientApi.integration.all.useQuery(undefined, { enabled: Boolean(session) });
  const namesById = new Map<string, string>();
  if (session && !integrations.error) {
    for (const integration of integrations.data ?? []) namesById.set(integration.id, integration.name);
  }
  const cluster = clusters.find((entry) => entry.integrationId === selected) ?? clusters[0];
  if (!cluster) return null;
  const id = cluster.integrationId;
  const alerts: string[] = [];
  const choices = clusters.map(({ integrationId, status, needsAttention }, index) => {
    const name = namesById.get(integrationId) ?? "Proxmox " + (index + 1);
    const label = [name, status].filter(Boolean).join(" · ");
    if (needsAttention) alerts.push(label);
    return { value: integrationId, label };
  });
  const warningText = alerts.join(", ") || undefined;
  return (
    <Stack h="100%" gap={0} miw={0} mih={0}>
      {clusters.length > 1 && (
        <Group wrap="nowrap" gap="xs" mx="sm" mt="xs" style={{ flexShrink: 0 }}>
          <Select
            classNames={{ input: classes.touchControl, option: classes.touchControl }}
            flex={1}
            miw={0}
            size="xs"
            value={id}
            aria-label={t("tab.cluster")}
            aria-description={warningText}
            data={choices}
            onChange={(value) => {
              if (value) setSelected(value);
            }}
            allowDeselect={false}
            disabled={props.isEditMode}
          />
          {warning && <Box title={warningText}>{warning}</Box>}
        </Group>
      )}
      <Box ref={bounds.ref} flex={1} mih={0} miw={0}>
        <ClusterHealthMonitoring
          key={id}
          {...props}
          cluster={cluster}
          integrationId={id}
          integrationName={namesById.get(id)}
          width={bounds.width || props.width}
          height={bounds.height || props.height}
          displayScale={1}
        />
      </Box>
    </Stack>
  );
}
