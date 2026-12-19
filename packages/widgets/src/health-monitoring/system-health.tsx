"use client";

import { useMemo } from "react";
import { Box, Stack, Text, Tooltip } from "@mantine/core";

import type { RouterOutputs } from "@homarr/api";
import { isTrpcForbiddenError } from "@homarr/api/query-cache";
import { useI18n } from "@homarr/translation/client";

import { getWidgetRefreshInterval } from "../refresh-interval";
import type { WidgetComponentProps } from "../definition";
import { isInitialWidgetQueryPending } from "../common/query-state";
import { WidgetQueryLoadingState } from "../common/query-state-indicator";
import { isFirstReadingPending } from "../common/system-observations";
import { SystemReadingsPending } from "../common/system-readings-pending";
import { useSystemHealthQuery } from "../common/use-system-health-query";
import { HealthUnavailable } from "./health-unavailable";
import type { HealthSystem } from "./model";
import { SystemHealthView } from "./system-view";
import { useHealthHistory } from "./use-health-history";
import type { HealthOptions } from "./display";
import { useHealthBounds } from "./use-health-bounds";

export { formatUptime, matchFileSystemAndSmart, progressColor } from "./format";

const emptyResults: RouterOutputs["widget"]["healthMonitoring"]["getSystemHealthStatus"] = [];

export function SystemHealthMonitoring(
  props: WidgetComponentProps<"healthMonitoring"> & {
    integrations: RouterOutputs["integration"]["byIds"];
    onPreferences: (changes: Partial<HealthOptions>) => void;
  },
) {
  const t = useI18n("widget.healthMonitoring.rework");
  const refreshInterval = getWidgetRefreshInterval(props.options, 10);
  const healthQuery = useSystemHealthQuery(props.integrationIds, refreshInterval);
  const forbidden = isTrpcForbiddenError(healthQuery.error);
  const results = forbidden ? emptyResults : healthQuery.data;
  const observations = useHealthHistory(results, healthQuery.dataUpdatedAt, props.widgetStateRef, refreshInterval);
  const bounds = useHealthBounds(props.displayScale);
  const systems = useMemo(() => {
    if (!results) return [];
    const byId = new Map(results.map((result) => [result.integrationId, result]));
    const kinds = new Map(props.integrations.map((integration) => [integration.id, integration.kind]));
    return props.integrationIds.flatMap<HealthSystem>((id) => {
      const source = observations[id];
      const result = source?.current ?? byId.get(id);
      const kind = kinds.get(id);
      if (!result || !kind || isFirstReadingPending(result)) return [];
      return [
        {
          id,
          name: result.integrationName,
          kind,
          health: result.healthInfo,
          updatedAt: result.updatedAt?.getTime(),
          refreshInterval,
          error: result.error,
          history: source?.items ?? [],
        },
      ];
    });
  }, [results, props.integrationIds, props.integrations, observations, refreshInterval]);
  if (isInitialWidgetQueryPending(healthQuery) && healthQuery.fetchStatus !== "paused")
    return <WidgetQueryLoadingState />;
  if (forbidden || !results) {
    return <HealthUnavailable query={healthQuery} isEditMode={props.isEditMode} />;
  }
  const pending = results.filter((result) => !observations[result.integrationId] && isFirstReadingPending(result));
  if (pending.length > 0 && systems.length === 0) return <SystemReadingsPending results={pending} />;
  let warning;
  if (pending.length > 0) {
    warning = t("refreshPending", { systems: pending.map((result) => result.integrationName).join(", ") });
  } else if (healthQuery.isError || systems.some((system) => observations[system.id]?.current.deferred)) {
    warning = t("refreshFailed");
  }
  return (
    <Stack h="100%" gap={0} mih={0} miw={0}>
      {warning && (
        <Tooltip label={warning} withArrow events={{ hover: true, focus: true, touch: true }}>
          <Text
            component="output"
            tabIndex={0}
            size="xs"
            c="var(--health-warning)"
            px="sm"
            py={3}
            lineClamp={1}
            style={{ flexShrink: 0 }}
          >
            {warning}
          </Text>
        </Tooltip>
      )}
      <Box ref={bounds.ref} flex={1} mih={0} miw={0}>
        <SystemHealthView
          systems={systems}
          selectedId={props.options.selectedSystem}
          onSelect={(id) => props.onPreferences({ selectedSystem: id })}
          onPreferences={props.onPreferences}
          width={bounds.width || props.width}
          height={bounds.height || props.height}
          advanced={props.displayMode === "advanced"}
          options={props.options}
          isEditMode={props.isEditMode}
          boardId={props.boardId}
          itemId={props.itemId}
          setOptions={props.setOptions}
        />
      </Box>
    </Stack>
  );
}
