"use client";

import type { ComponentProps } from "react";
import { Box, rem, Tooltip, UnstyledButton, VisuallyHidden } from "@mantine/core";
import {
  IconCheck,
  IconClock,
  IconMinus,
  IconPlayerPlayFilled,
  IconPlayerStopFilled,
  IconX,
} from "@tabler/icons-react";

import { clientApi } from "@homarr/api/client";
import type { ContainerState } from "@homarr/docker";
import { showErrorNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";

import classes from "../app.module.css";
import { PingDot } from "../ping/ping-dot";
import type { LinkedDockerContainer } from "./container-option";

const activeStates: ContainerState[] = ["running", "restarting", "paused"];

const ContainerStatusIndicator = ({ tooltip, ...props }: ComponentProps<typeof PingDot>) => (
  <>
    <PingDot tooltip={tooltip} {...props} />
    <VisuallyHidden>
      <output>{tooltip}</output>
    </VisuallyHidden>
  </>
);

const useToggleAction = (action: "start" | "stop", name: string) => {
  const t = useI18n();
  const utils = clientApi.useUtils();
  const notifyFailure = (message: string) =>
    showErrorNotification({ title: t(`widget.app.docker.notification.${action}Failed`, { name }), message });

  return clientApi.docker[`${action}All`].useMutation({
    async onSettled() {
      await utils.docker.getContainers.invalidate();
    },
    onSuccess([result]) {
      if (result && !result.success) notifyFailure(result.error);
    },
    onError(error) {
      notifyFailure(error.message);
    },
  });
};

interface DockerContainerToggleProps {
  container: LinkedDockerContainer;
  showStatus: boolean;
  isEditMode: boolean;
}

export const DockerContainerToggle = ({ container: linked, showStatus, isEditMode }: DockerContainerToggleProps) => {
  const t = useI18n();
  const { data, error } = clientApi.docker.getContainers.useQuery({
    endpointIds: [linked.endpointId],
    includeStats: false,
  });
  const start = useToggleAction("start", linked.name);
  const stop = useToggleAction("stop", linked.name);
  const endpoint = data?.endpoints.find(({ id }) => id === linked.endpointId);
  const isUnavailable = Boolean(error) || endpoint?.status === "unavailable";

  const container = data?.containers.find(
    ({ endpointId, name }) => endpointId === linked.endpointId && name === linked.name,
  );
  if (isUnavailable || !container) {
    let tooltip = `${t("common.action.loading")}…`;
    if (isUnavailable) tooltip = t("widget.app.option.dockerContainer.unavailable");
    else if (data) tooltip = t("widget.app.docker.notFound");
    if (!showStatus) return null;
    return <ContainerStatusIndicator icon={IconMinus} color="gray" tooltip={`${linked.name}: ${tooltip}`} />;
  }

  const canControl = endpoint?.capabilities.includes("lifecycle") ?? false;
  const isActive = activeStates.includes(container.state);
  const isPending = start.isPending || stop.isPending;
  const isEnabled = canControl && !isEditMode && !isPending;
  const stateLabel = t(`docker.field.state.option.${container.state}`);
  const actionLabel = t(`widget.app.docker.action.${isActive ? "stop" : "start"}`, { name: container.name });
  const Icon = isActive ? IconPlayerStopFilled : IconPlayerPlayFilled;
  const isRunning = container.state === "running";
  let statusColor = isRunning ? "green" : "red";
  let StatusIcon = isRunning ? IconCheck : IconX;
  let statusLabel = stateLabel;
  if (isPending) {
    statusColor = "orange";
    StatusIcon = IconClock;
    statusLabel = t(`widget.app.docker.switch.${start.isPending ? "start" : "stop"}`);
  }

  return (
    <>
      {showStatus && (
        <ContainerStatusIndicator
          icon={StatusIcon}
          color={statusColor}
          tooltip={`${linked.name}: ${statusLabel}`}
          className={isPending ? classes.containerStatusPending : undefined}
        />
      )}
      <Box className={classes.containerControls} pos="absolute" bottom={3} right={showStatus ? 20 : 4} display="flex">
        <Tooltip label={isEnabled ? `${stateLabel} · ${actionLabel}` : `${container.name}: ${stateLabel}`}>
          <UnstyledButton
            className={classes.containerToggle}
            display="flex"
            p={6}
            opacity={isPending ? 0.5 : 1}
            aria-label={actionLabel}
            data-disabled={!isEnabled || undefined}
            aria-disabled={!isEnabled}
            onClick={() => {
              if (!isEnabled) return;
              (isActive ? stop : start).mutate({ targets: [{ endpointId: container.endpointId, id: container.id }] });
            }}
          >
            <Icon style={{ width: rem(12), height: rem(12) }} />
          </UnstyledButton>
        </Tooltip>
      </Box>
    </>
  );
};
