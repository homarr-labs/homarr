"use client";

import type { PropsWithChildren } from "react";
import { Fragment, Suspense, useRef, useState } from "react";
import { Box, Flex, rem, Stack, Text, Tooltip } from "@mantine/core";
import { IconMinus } from "@tabler/icons-react";
import combineClasses from "clsx";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";
import { useSession } from "@homarr/auth/client";
import { useRequiredBoard } from "@homarr/boards/context";
import { useSettings } from "@homarr/settings";
import { useI18n } from "@homarr/translation/client";
import { MaskedOrNormalImage } from "@homarr/ui";

import { WidgetEmptyState } from "../common/empty-state";
import { getUsableWidgetQueryData } from "../common/query-state";
import { WidgetQueryLoadingState } from "../common/query-state-indicator";
import type { WidgetComponentProps } from "../definition";
import { AppLink } from "./_app-link";
import classes from "./app.module.css";
import { parseLinkedDockerContainer } from "./docker/container-option";
import { DockerContainerToggle } from "./docker/container-toggle";
import { PingDot } from "./ping/ping-dot";
import { PingIndicator } from "./ping/ping-indicator";

export default function AppWidget(props: WidgetComponentProps<"app">) {
  const id = props.options.appId;
  if (!id) return <WidgetEmptyState />;
  return <AppWidgetQuery key={id} {...props} />;
}

function AppWidgetQuery(props: WidgetComponentProps<"app">) {
  const utils = clientApi.useUtils();
  // Keep the link mounted when a pending query settles and the board re-renders.
  const [wasPrefetched] = useState(() => Boolean(utils.app.byId.getData({ id: props.options.appId })));
  if (wasPrefetched) return <PrefetchedAppWidget {...props} />;

  // Keep the loading boundary for a pending board prefetch or a newly added tile.
  return (
    <Suspense fallback={<WidgetQueryLoadingState />}>
      <PendingAppWidget {...props} />
    </Suspense>
  );
}

function PrefetchedAppWidget(props: WidgetComponentProps<"app">) {
  const query = clientApi.app.byId.useQuery({ id: props.options.appId });
  const app = getUsableWidgetQueryData(query);
  if (!app) return <WidgetQueryLoadingState />;
  return <ConfiguredAppWidget {...props} app={app} />;
}

function PendingAppWidget(props: WidgetComponentProps<"app">) {
  const [, query] = clientApi.app.byId.useSuspenseQuery({ id: props.options.appId });
  return <ConfiguredAppWidget {...props} app={getUsableWidgetQueryData(query)} />;
}

function ConfiguredAppWidget({
  app,
  options,
  isEditMode,
  height,
  width,
  displayScale = 1,
}: WidgetComponentProps<"app"> & { app: RouterOutputs["app"]["byId"] }) {
  const tCommon = useI18n("common");
  const settings = useSettings();
  const board = useRequiredBoard();
  const { data: session } = useSession();
  const revealControlsOnClick = useRef(false);
  const href = app.href ?? undefined;

  let layoutScale = displayScale;
  if (!Number.isFinite(layoutScale) || layoutScale <= 0) layoutScale = 1;

  // Widget dimensions are logical pixels; compact sizing follows the displayed tile.
  const isTiny = height * layoutScale < 100 || width * layoutScale < 100;
  const isColumnLayout = options.layout.startsWith("column");
  let padding = 12;
  let fontSize = rem(14);
  let gap = 12;
  let titleLineClamp: number | undefined = 2;
  let titleTruncate: "end" | undefined;
  if (isTiny) {
    padding = 4;
    fontSize = rem(12);
    titleLineClamp = undefined;
    titleTruncate = "end";
  }
  if (isColumnLayout) gap = 0;

  // Docker routes are admin only, so other viewers see the plain tile.
  const dockerContainerValue = options.dockerContainer?.value ?? app.dockerContainer;
  let linkedContainer = null;
  if (dockerContainerValue && session?.user.permissions.includes("admin")) {
    linkedContainer = parseLinkedDockerContainer(dockerContainerValue);
  }
  const showStatus = options.pingEnabled && !settings.forceDisableStatus && !board.disableStatus;
  const showPing = showStatus && !linkedContainer && Boolean(app.pingUrl ?? app.href);

  return (
    <Box
      className={classes.root}
      h="100%"
      w="100%"
      pos="relative"
      tabIndex={linkedContainer && !isEditMode ? -1 : undefined}
      style={{ "--mantine-scale": 1 / layoutScale }}
      onPointerDownCapture={(event) => {
        revealControlsOnClick.current =
          Boolean(linkedContainer) &&
          !isEditMode &&
          event.pointerType === "touch" &&
          !event.currentTarget.contains(event.currentTarget.ownerDocument.activeElement);
      }}
      onPointerCancelCapture={() => {
        revealControlsOnClick.current = false;
      }}
      onClickCapture={(event) => {
        if (!revealControlsOnClick.current) return;
        revealControlsOnClick.current = false;
        const control = event.currentTarget.querySelector<HTMLButtonElement>(`button.${classes.containerToggle}`);
        if (!control || control.disabled || control.getAttribute("aria-disabled") === "true") return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
      }}
    >
      <AppLink href={href} openIn={options.openIn} enabled={Boolean(href) && !isEditMode}>
        <AppDescriptionTooltip
          description={app.description}
          enabled={options.descriptionDisplayMode === "tooltip" && Boolean(app.description) && !isEditMode}
        >
          <Flex
            p={padding}
            className={combineClasses("app-flex-wrapper", app.name, app.id, href && classes.appWithUrl)}
            h="100%"
            w="100%"
            direction={options.layout}
            justify="center"
            align="center"
            gap={gap}
            onContextMenu={isEditMode ? (e) => e.preventDefault() : undefined}
          >
            <Stack gap={0} className={classes.appText} data-column={isColumnLayout || undefined}>
              {options.showTitle && (
                <Text
                  className={combineClasses("app-title", classes.appTitle)}
                  data-compact={isTiny || undefined}
                  title={app.name}
                  fw={700}
                  size={fontSize}
                  lh="sm"
                  lineClamp={titleLineClamp}
                  truncate={titleTruncate}
                >
                  {app.name}
                </Text>
              )}
              {options.descriptionDisplayMode === "normal" && (
                <Text
                  className="app-description"
                  size={fontSize}
                  lh="sm"
                  ta={isColumnLayout ? "center" : undefined}
                  c="dimmed"
                  lineClamp={4}
                >
                  {app.description?.split("\n").map((line, index) => (
                    <Fragment key={index}>
                      {line}
                      <br />
                    </Fragment>
                  ))}
                </Text>
              )}
            </Stack>
            <MaskedOrNormalImage
              imageUrl={app.iconUrl}
              hasColor={board.iconColor !== null}
              alt={app.name}
              className={combineClasses(classes.appIcon, "app-icon")}
              style={{
                height: "100%",
                width: "100%",
                minWidth: "20%",
                maxWidth: isColumnLayout ? undefined : "50%",
              }}
            />
          </Flex>
        </AppDescriptionTooltip>
        {showPing ? (
          <Suspense fallback={<PingDot icon={IconMinus} color="gray" tooltip={`${tCommon("action.loading")}…`} />}>
            <PingIndicator appId={app.id} />
          </Suspense>
        ) : null}
      </AppLink>
      {linkedContainer && (
        <DockerContainerToggle container={linkedContainer} showStatus={showStatus} isEditMode={isEditMode} />
      )}
    </Box>
  );
}

const AppDescriptionTooltip = ({
  description,
  enabled,
  children,
}: PropsWithChildren<{ description?: string | null; enabled: boolean }>) =>
  enabled ? (
    <Tooltip.Floating
      label={description?.split("\n").map((line, index) => (
        <Fragment key={index}>
          {line}
          <br />
        </Fragment>
      ))}
      position="right-start"
      multiline
      styles={{ tooltip: { maxWidth: 300 } }}
    >
      {children}
    </Tooltip.Floating>
  ) : (
    children
  );
