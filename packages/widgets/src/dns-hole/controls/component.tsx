"use client";

/* eslint-disable react/no-unstable-nested-components -- TimerPopover uses render props to wire controlled targets. */
/* eslint-disable import/no-unassigned-import -- The shared widget stylesheet is loaded for its side effects. */

import "../../widgets-common.css";

import { useState } from "react";
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Card,
  Flex,
  Group,
  Indicator,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { IconCircleFilled, IconClockPause, IconPlayerPlay, IconPlayerStop } from "@tabler/icons-react";
import combineClasses from "clsx";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";
import { useIntegrationsWithInteractAccess } from "@homarr/auth/client";
import { useRequiredBoard } from "@homarr/boards/context";
import { useIntegrationConnected } from "@homarr/common";
import { integrationDefs } from "@homarr/definitions";
import { useI18n } from "@homarr/translation/client";
import { MaskedOrNormalImage } from "@homarr/ui";

import type { widgetKind } from ".";
import type { WidgetComponentProps } from "../../definition";
import { useDemoReadOnly } from "../../demo-read-only";
import { getWidgetRefreshInterval } from "../../refresh-interval";
import { IntegrationErrorIndicator } from "../../common/integration-error-indicator";
import { getUsableWidgetQueryData, isInitialWidgetQueryPending } from "../../common/query-state";
import { WidgetQueryLoadingState } from "../../common/query-state-indicator";
import actionTargetClasses from "../../common/action-target.module.css";
import classes from "./component.module.css";
import TimerPopover from "./timer-popover";

const dnsLightStatus = (enabled: boolean | undefined) =>
  `var(--mantine-color-${typeof enabled === "undefined" ? "blue" : enabled ? "green" : "red"}-6`;

type DnsSummaryResult = RouterOutputs["widget"]["dnsHole"]["summary"][number];
type AvailableDnsSummaryResult = DnsSummaryResult & {
  summary: NonNullable<DnsSummaryResult["summary"]>;
  integration: DnsSummaryResult["integration"] & { updatedAt: Date };
};

const isAvailableDnsSummaryResult = (result: DnsSummaryResult): result is AvailableDnsSummaryResult =>
  result.summary !== null && result.integration.updatedAt !== undefined;

export default function DnsHoleControlsWidget({
  options,
  integrationIds,
  isEditMode,
  width,
  displayMode,
}: WidgetComponentProps<typeof widgetKind>) {
  const board = useRequiredBoard();
  // DnsHole integrations with interaction permissions
  const integrationsWithInteractions = useIntegrationsWithInteractAccess()
    .map(({ id }) => id)
    .filter((id) => integrationIds.includes(id));

  const demoReadOnly = useDemoReadOnly();
  const refreshInterval = getWidgetRefreshInterval(options, 10);
  const summaryQuery = clientApi.widget.dnsHole.summary.useQuery(
    { integrationIds, refreshInterval },
    { refetchInterval: demoReadOnly ? false : refreshInterval * 1000 },
  );
  const summaryResults = getUsableWidgetQueryData(summaryQuery) ?? [];
  const summaries = summaryResults.filter(isAvailableDnsSummaryResult);
  const utils = clientApi.useUtils();

  const {
    mutateAsync: enableDns,
    isPending: isEnabling,
    error: enableError,
  } = clientApi.widget.dnsHole.enable.useMutation({
    onSettled: () => void utils.widget.dnsHole.summary.invalidate(),
  });
  const {
    mutateAsync: disableDns,
    isPending: isDisabling,
    error: disableError,
  } = clientApi.widget.dnsHole.disable.useMutation({
    onSettled: () => void utils.widget.dnsHole.summary.invalidate(),
  });
  const toggleDns = async (integrationId: string) => {
    const integrationStatus = summaries.find(({ integration }) => integration.id === integrationId);
    if (!integrationStatus?.summary.status) return;
    utils.widget.dnsHole.summary.setData(
      {
        integrationIds,
        refreshInterval,
      },
      (prevData) => {
        if (!prevData) return [];

        return prevData.map((item) =>
          item.integration.id === integrationId && item.summary
            ? {
                ...item,
                summary: {
                  ...item.summary,
                  status: undefined,
                },
              }
            : item,
        );
      },
    );
    if (integrationStatus.summary.status === "enabled") {
      await disableDns({ integrationId, duration: 0 });
    } else {
      await enableDns({ integrationId });
    }
  };

  // make lists of enabled and disabled interactable integrations (with permissions, not disconnected and not processing)
  const integrationsSummaries = summaries.reduce(
    (acc, { summary, integration: { id } }) =>
      integrationsWithInteractions.includes(id) && summary.status != null ? (acc[summary.status].push(id), acc) : acc,
    { enabled: [] as string[], disabled: [] as string[] },
  );

  const t = useI18n("widget.dnsHoleControls");

  const [bulkPending, setBulkPending] = useState(false);
  const [bulkFailureCount, setBulkFailureCount] = useState(0);

  const controlAllButtonsVisible = options.showToggleAllButtons && integrationsWithInteractions.length > 0;
  const actionsPending = bulkPending || isEnabling || isDisabling;
  const actionError = enableError ?? disableError;
  const runBulkToggle = async (integrationIdsToToggle: string[]) => {
    setBulkPending(true);
    setBulkFailureCount(0);
    const results = await Promise.allSettled(integrationIdsToToggle.map(toggleDns));
    setBulkFailureCount(results.filter(({ status }) => status === "rejected").length);
    setBulkPending(false);
  };

  if (isInitialWidgetQueryPending(summaryQuery)) return <WidgetQueryLoadingState />;

  const controlsCards = summaries.map((summary) => (
    <ControlsCard
      key={summary.integration.id}
      integrationsWithInteractions={integrationsWithInteractions}
      toggleDns={toggleDns}
      disableDns={(input) => void disableDns(input).catch(() => undefined)}
      data={summary}
      t={t}
      hasIconColor={board.iconColor !== null}
      rootWidth={width}
      isAdvanced={displayMode === "advanced"}
      actionsPending={actionsPending}
      fillAvailableSpace={options.fillAvailableSpace}
    />
  ));

  return (
    <Stack
      className={combineClasses("dns-hole-controls-stack", options.fillAvailableSpace && classes.fillStack)}
      justify="space-between"
      h="100%"
      px="sm"
      py={options.fillAvailableSpace ? undefined : "sm"}
      gap="sm"
      style={{ pointerEvents: isEditMode ? "none" : undefined }}
      pos="relative"
    >
      <Box pos="absolute" top={4} right={4} style={{ zIndex: 2 }}>
        <Group gap={0}>
          <IntegrationErrorIndicator results={summaryResults} />
        </Group>
      </Box>
      {controlAllButtonsVisible && (
        <Flex className="dns-hole-controls-buttons" gap="sm">
          <Tooltip label={t("controls.enableAll")}>
            <Button
              aria-label={t("controls.enableAll")}
              size="xs"
              p={0}
              className="dns-hole-controls-enable-all-button"
              onClick={() => void runBulkToggle(integrationsSummaries.disabled)}
              disabled={integrationsSummaries.disabled.length === 0 || actionsPending}
              variant="light"
              color="green"
              bd={0}
              radius={board.itemRadius ?? undefined}
              flex={1}
            >
              <IconPlayerPlay className="dns-hole-controls-enable-all-icon" size="var(--mantine-font-size-md)" />
            </Button>
          </Tooltip>

          <TimerPopover
            target={(onClick) => (
              <Tooltip label={t("controls.setTimer")}>
                <Button
                  aria-label={t("controls.setTimer")}
                  size="xs"
                  p={0}
                  className="dns-hole-controls-timer-all-button"
                  disabled={integrationsSummaries.enabled.length === 0 || actionsPending}
                  variant="light"
                  color="yellow"
                  bd={0}
                  radius={board.itemRadius ?? undefined}
                  flex={1}
                  onClick={onClick}
                >
                  <IconClockPause className="dns-hole-controls-timer-all-icon" size="var(--mantine-font-size-md)" />
                </Button>
              </Tooltip>
            )}
            selectedIntegrationIds={integrationsSummaries.enabled}
            disableDns={(input) => void disableDns(input).catch(() => undefined)}
          />

          <Tooltip label={t("controls.disableAll")}>
            <Button
              aria-label={t("controls.disableAll")}
              size="xs"
              p={0}
              className="dns-hole-controls-disable-all-button"
              onClick={() => void runBulkToggle(integrationsSummaries.enabled)}
              disabled={integrationsSummaries.enabled.length === 0 || actionsPending}
              variant="light"
              color="red"
              bd={0}
              radius={board.itemRadius ?? undefined}
              flex={1}
            >
              <IconPlayerStop className="dns-hole-controls-disable-all-icon" size="var(--mantine-font-size-md)" />
            </Button>
          </Tooltip>
        </Flex>
      )}

      {options.fillAvailableSpace && (
        <Stack className="dns-hole-controls-integration-list" gap="sm" flex={1} mih={0} style={{ overflowY: "auto" }}>
          {controlsCards}
        </Stack>
      )}
      {!options.fillAvailableSpace && (
        <ScrollArea.Autosize className="dns-hole-controls-integration-list-scroll-area flexed-scroll-area">
          <Stack
            className="dns-hole-controls-integration-list"
            gap="sm"
            flex={1}
            justify={controlAllButtonsVisible ? "flex-end" : "space-evenly"}
          >
            {controlsCards}
          </Stack>
        </ScrollArea.Autosize>
      )}

      {bulkFailureCount > 0 && (
        <Text size="xs" c="red" ta="center">
          {t("error.bulkActionsFailed", { count: bulkFailureCount })}
        </Text>
      )}
      {actionError && (
        <Tooltip label={t("error.internalServerError")}>
          <Text size="xs" c="red" ta="center" lineClamp={2} tabIndex={0}>
            {t("error.internalServerError")}
          </Text>
        </Tooltip>
      )}
    </Stack>
  );
}

interface ControlsCardProps {
  integrationsWithInteractions: string[];
  toggleDns: (integrationId: string) => Promise<void>;
  disableDns: (data: { duration: number; integrationId: string }) => void;
  data: AvailableDnsSummaryResult;
  t: ReturnType<typeof useI18n<"widget.dnsHoleControls">>;
  hasIconColor: boolean;
  rootWidth: number;
  isAdvanced: boolean;
  actionsPending: boolean;
  fillAvailableSpace: boolean;
}

const ControlsCard: React.FC<ControlsCardProps> = ({
  integrationsWithInteractions,
  toggleDns,
  disableDns,
  data,
  t,
  hasIconColor,
  rootWidth,
  isAdvanced,
  actionsPending,
  fillAvailableSpace,
}) => {
  const isConnected = useIntegrationConnected(data.integration.updatedAt, { timeout: 30000 });
  const isEnabled = data.summary.status ? data.summary.status === "enabled" : undefined;
  const isInteractPermitted = integrationsWithInteractions.includes(data.integration.id);
  // Use all factors to infer the state of the action buttons
  const controlEnabled = isInteractPermitted && isEnabled !== undefined && isConnected && !actionsPending;
  const board = useRequiredBoard();

  const iconUrl = integrationDefs[data.integration.kind].iconUrl;
  // The filling layout always uses the two action buttons, because they can grow with the widget
  const layout = fillAvailableSpace || (!isAdvanced && rootWidth < 256) ? "sm" : "md";
  const fillHeight = fillAvailableSpace ? "100%" : undefined;
  const actionIconSize = "var(--mantine-font-size-xs)";
  const actionIconClassName = fillAvailableSpace ? classes.fillActionIcon : undefined;

  return (
    <Indicator
      disabled={!isConnected || layout !== "sm"}
      color={dnsLightStatus(isEnabled)}
      position="top-end"
      offset={14}
      className={fillAvailableSpace ? classes.fillItem : undefined}
    >
      <Card
        className={combineClasses(
          "dns-hole-controls-integration-item-outer-shell",
          `dns-hole-controls-integration-item-${data.integration.id}`,
          `dns-hole-controls-integration-item-${data.integration.name}`,
          classes.card,
          fillAvailableSpace && classes.fillCard,
        )}
        key={data.integration.id}
        px="sm"
        py={fillAvailableSpace ? undefined : 8}
        h={fillHeight}
        radius={board.itemRadius ?? undefined}
      >
        <Flex
          className="dns-hole-controls-item-container"
          gap="md"
          align={fillAvailableSpace ? "stretch" : "center"}
          direction="row"
          w="100%"
          h={fillHeight}
        >
          {layout === "md" && (
            <MaskedOrNormalImage
              imageUrl={iconUrl}
              hasColor={hasIconColor}
              alt={data.integration.name}
              className="dns-hole-controls-item-icon"
              style={{
                height: 30,
                width: 30,
                filter: !isConnected ? "grayscale(100%)" : undefined,
              }}
            />
          )}

          <Flex className="dns-hole-controls-item-data-stack" direction="column" w="100%" gap={5}>
            <Group
              className={fillAvailableSpace ? classes.fillHeader : undefined}
              gap="xs"
              align="center"
              justify={fillAvailableSpace ? "center" : undefined}
              wrap="nowrap"
            >
              {layout === "sm" && (
                <MaskedOrNormalImage
                  imageUrl={iconUrl}
                  hasColor={hasIconColor}
                  alt={data.integration.name}
                  className={combineClasses("dns-hole-controls-item-icon", fillAvailableSpace && classes.fillLogo)}
                  style={{
                    height: fillAvailableSpace ? undefined : 16,
                    width: fillAvailableSpace ? undefined : 16,
                    filter: !isConnected ? "grayscale(100%)" : undefined,
                  }}
                />
              )}
              <Text
                className={combineClasses(
                  "dns-hole-controls-item-integration-name",
                  fillAvailableSpace && classes.fillName,
                )}
                fz={fillAvailableSpace ? undefined : "sm"}
                lineClamp={fillAvailableSpace ? 2 : undefined}
              >
                {data.integration.name}
              </Text>
            </Group>
            <Flex
              className={combineClasses("dns-hole-controls-item-controls", fillAvailableSpace && classes.fillControls)}
              direction="row"
              gap="sm"
              w="100%"
            >
              {layout === "sm" && (
                <Group gap="xs" grow wrap="nowrap" w="100%" align={fillAvailableSpace ? "stretch" : undefined}>
                  {!isEnabled ? (
                    <ActionIcon
                      className={actionTargetClasses.root}
                      aria-label={`${t("controls.enableAll")}: ${data.integration.name}`}
                      onClick={() => void toggleDns(data.integration.id).catch(() => undefined)}
                      disabled={!controlEnabled}
                      size="sm"
                      h={fillHeight}
                      color="green"
                      variant="light"
                    >
                      <IconPlayerPlay className={actionIconClassName} size={actionIconSize} />
                    </ActionIcon>
                  ) : (
                    <ActionIcon
                      className={actionTargetClasses.root}
                      aria-label={`${t("controls.disableAll")}: ${data.integration.name}`}
                      onClick={() => void toggleDns(data.integration.id).catch(() => undefined)}
                      disabled={!controlEnabled}
                      size="sm"
                      h={fillHeight}
                      color="red"
                      variant="light"
                    >
                      <IconPlayerStop className={actionIconClassName} size={actionIconSize} />
                    </ActionIcon>
                  )}
                  <TimerPopover
                    target={(onClick) => (
                      <ActionIcon
                        className={actionTargetClasses.root}
                        aria-label={`${t("controls.setTimer")}: ${data.integration.name}`}
                        size="sm"
                        h={fillHeight}
                        color="yellow"
                        variant="light"
                        display={isInteractPermitted ? undefined : "none"}
                        disabled={!controlEnabled || !isEnabled}
                        onClick={onClick}
                      >
                        <IconClockPause className={actionIconClassName} size={actionIconSize} />
                      </ActionIcon>
                    )}
                    selectedIntegrationIds={[data.integration.id]}
                    disableDns={disableDns}
                  />
                </Group>
              )}
              {layout === "md" && (
                <UnstyledButton
                  aria-label={`${
                    isEnabled ? t("controls.disableAll") : t("controls.enableAll")
                  }: ${data.integration.name}`}
                  className="dns-hole-controls-item-toggle-button"
                  disabled={!controlEnabled}
                  display="contents"
                  style={{ cursor: controlEnabled ? "pointer" : "default" }}
                  onClick={() => void toggleDns(data.integration.id).catch(() => undefined)}
                >
                  <Badge
                    className={`dns-hole-controls-item-toggle-button-styling${controlEnabled ? " hoverable-component clickable-component" : ""}`}
                    bd="1px solid var(--border-color)"
                    px="sm"
                    h="lg"
                    color="var(--background-color)"
                    c="var(--mantine-color-text)"
                    styles={{ section: { marginInlineEnd: "sm" }, root: { cursor: "inherit" } }}
                    leftSection={
                      isConnected && (
                        <IconCircleFilled
                          className="dns-hole-controls-item-status-icon"
                          color={dnsLightStatus(isEnabled)}
                          size="var(--mantine-font-size-md)"
                        />
                      )
                    }
                  >
                    {t(
                      `controls.${
                        !isConnected
                          ? "disconnected"
                          : typeof isEnabled === "undefined"
                            ? "processing"
                            : isEnabled
                              ? "enabled"
                              : "disabled"
                      }` as never,
                    )}
                  </Badge>
                </UnstyledButton>
              )}
            </Flex>
          </Flex>
          {layout === "md" && (
            <TimerPopover
              target={(onClick) => (
                <ActionIcon
                  aria-label={`${t("controls.setTimer")}: ${data.integration.name}`}
                  className={combineClasses("dns-hole-controls-item-timer-button", actionTargetClasses.root)}
                  display={isInteractPermitted ? undefined : "none"}
                  disabled={!controlEnabled || !isEnabled}
                  color="yellow"
                  size={30}
                  radius={board.itemRadius ?? undefined}
                  bd={0}
                  ms={"auto"}
                  variant="subtle"
                  onClick={onClick}
                >
                  <IconClockPause className="dns-hole-controls-item-timer-icon" size="var(--mantine-font-size-xl)" />
                </ActionIcon>
              )}
              selectedIntegrationIds={[data.integration.id]}
              disableDns={disableDns}
            />
          )}
        </Flex>
      </Card>
    </Indicator>
  );
};
