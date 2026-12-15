"use client";

import { Badge, Box, Flex, Group, Progress, Stack, Text, Tooltip, VisuallyHidden } from "@mantine/core";
import { IconClockExclamation, IconCube, IconUsersGroup } from "@tabler/icons-react";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";
import { formatNumber } from "@homarr/common";
import { useI18n } from "@homarr/translation/client";
import { zoomCompensatedSize } from "@homarr/ui";

import { Sparkline } from "../../common/sparkline";
import { WidgetEmptyState } from "../../common/empty-state";
import type { WidgetComponentProps } from "../../definition";
import { hasDrawableHistory } from "./history";

// Heights in displayed pixels.
const TINY_TILE_SIZE = 120;
const BASE_HEIGHT = 76;
const MIN_ICON_HEIGHT = 40;
const HISTORY_HEIGHT = 36;
const LINE_HEIGHT = 18;

const detailsTooltipProps = {
  multiline: true,
  maw: "min(300px, calc(100vw - 2rem))",
  style: { overflowWrap: "anywhere" },
  events: { hover: true, focus: true, touch: true },
} as const;

type ServerStatus = RouterOutputs["widget"]["minecraft"]["getServerStatus"]["data"];

const getStatusKey = (data: ServerStatus) => {
  if (!data.online) return "status.offline";
  if (data.stale) return "status.stale";
  return "status.online";
};

const StatusIndicator = ({ data, size }: { data: ServerStatus; size: number }) => {
  if (data.online && data.stale) {
    return <IconClockExclamation aria-hidden style={zoomCompensatedSize(size)} color="var(--mantine-color-yellow-6)" />;
  }
  return (
    <Box
      aria-hidden
      bg={data.online ? "teal" : "red"}
      style={{ ...zoomCompensatedSize(size), borderRadius: "100%", flexShrink: 0 }}
    />
  );
};

export default function MinecraftServerStatusWidget({
  options,
  width,
  height,
  displayMode,
  displayScale = 1,
}: WidgetComponentProps<"minecraftServerStatus">) {
  const { data: result, isPending, error } = clientApi.widget.minecraft.getServerStatus.useQuery(options);
  // Loaded apart from the status, so a slow or failed history never holds the status back.
  const { data: historyResult } = clientApi.widget.minecraft.getServerHistory.useQuery(
    { domain: options.domain, isBedrockServer: options.isBedrockServer },
    { enabled: options.provider === "mcapi" && options.showHistory },
  );
  const t = useI18n("widget.minecraftServerStatus");
  const tCommon = useI18n("common");

  if (isPending) {
    return (
      <Flex align="center" justify="center" h="100%">
        <Text c="dimmed" size="sm">
          {tCommon("action.loading")}
        </Text>
      </Flex>
    );
  }
  if (error && !result) throw error;
  if (!result) return <WidgetEmptyState />;
  const { data } = result;

  const title = options.title.trim().length > 0 ? options.title : options.domain;
  const isAdvanced = displayMode === "advanced";
  const isDense = isAdvanced && (width < 220 || height < 120);
  const showServerIcon = !isAdvanced || (!isDense && height >= 144);
  const showMetadata = isAdvanced && width >= 260 && height >= 180;
  const showCapacity = isAdvanced && width >= 180 && height >= 140;
  const iconSize = Math.max(40, Math.min(80, width * 0.45, height * 0.45));
  // Fonts and spacing keep their size when the board is zoomed out, so what fits depends on the displayed size.
  const layoutScale = !isAdvanced && Number.isFinite(displayScale) && displayScale > 0 ? displayScale : 1;
  const displayedWidth = width * layoutScale;
  const displayedHeight = height * layoutScale;

  const showsMcApiData = options.provider === "mcapi" && data.online;
  const availableDetails =
    showsMcApiData && options.showDetails
      ? [data.version, data.latencyMs === undefined ? undefined : `${data.latencyMs} ms`].filter(
          (detail) => detail !== undefined,
        )
      : [];
  const availableMotd = showsMcApiData && options.showDetails ? (data.motd ?? []) : [];

  if (!isAdvanced && Math.min(displayedWidth, displayedHeight) < TINY_TILE_SIZE) {
    return (
      <TinyTile
        title={title}
        data={data}
        details={[
          availableDetails.join(" · "),
          ...availableMotd,
          showsMcApiData && options.showDetails && data.latencyMs !== undefined ? t("latencyHint") : "",
        ].filter((line) => line.length > 0)}
        showIcon={!options.isBedrockServer}
        iconSize={Math.min(displayedWidth, displayedHeight) * 0.5}
      />
    );
  }

  let freeHeight = displayedHeight - BASE_HEIGHT - (showServerIcon && !options.isBedrockServer ? MIN_ICON_HEIGHT : 0);
  const takeHeight = (needed: number) => {
    if (freeHeight < needed) return false;
    freeHeight -= needed;
    return true;
  };
  const history = showsMcApiData && options.showHistory ? (historyResult?.data ?? []) : [];
  const playerHistory = hasDrawableHistory(history) && takeHeight(HISTORY_HEIGHT) ? history : [];
  const details = availableDetails.length > 0 && takeHeight(LINE_HEIGHT) ? availableDetails : [];
  const motd = availableMotd.filter(() => takeHeight(LINE_HEIGHT));
  const players = data.online ? data.players : undefined;
  const playerPercent = players && players.max > 0 ? (players.online / players.max) * 100 : 0;
  const status = t(getStatusKey(data));

  return (
    <Flex
      className="minecraftServerStatus-wrapper"
      h="100%"
      w="100%"
      direction="column"
      p={isDense ? "xs" : "sm"}
      justify="center"
      align="center"
    >
      <Group gap="xs" wrap="nowrap" align="center" maw="100%">
        <Tooltip {...detailsTooltipProps} label={status}>
          <Box tabIndex={0} lh={0}>
            <StatusIndicator data={data} size={16} />
            <VisuallyHidden>{status}</VisuallyHidden>
          </Box>
        </Tooltip>
        <Text size={showMetadata ? "lg" : "md"} fw="bold" truncate="end">
          {title}
        </Text>
      </Group>
      {showMetadata && (
        <Group gap="xs" mt="xs" wrap="wrap" justify="center">
          <Badge variant="light">{options.domain}</Badge>
          {options.isBedrockServer && <Badge variant="outline">{t("option.isBedrockServer.label")}</Badge>}
        </Group>
      )}
      {data.online && (
        <>
          {!options.isBedrockServer &&
            showServerIcon &&
            (data.icon ? (
              <img
                style={{
                  flex: 1,
                  minHeight: 0,
                  width: `calc(${iconSize}px * var(--board-canvas-ui-scale, 1))`,
                  maxHeight: `calc(${iconSize}px * var(--board-canvas-ui-scale, 1))`,
                  objectFit: "contain",
                }}
                alt={`minecraft icon ${options.domain}`}
                src={data.icon}
              />
            ) : (
              <Box
                style={{
                  flex: 1,
                  minHeight: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <IconCube
                  style={{ ...zoomCompensatedSize(iconSize), maxHeight: "100%" }}
                  color="var(--mantine-color-gray-5)"
                />
              </Box>
            ))}
          {players && (
            <Stack gap={4} w={showCapacity ? "min(100%, 420px)" : "auto"} align="stretch">
              <Group gap={5} c="dimmed" align="center" justify="center">
                <IconUsersGroup style={zoomCompensatedSize(showMetadata ? 20 : 16)} />
                <Text size={showMetadata ? "lg" : isDense ? "sm" : "md"}>
                  {formatNumber(players.online, 1)} / {formatNumber(players.max, 1)}
                </Text>
              </Group>
              {showCapacity && <Progress value={playerPercent} color={playerPercent >= 90 ? "orange" : "teal"} />}
            </Stack>
          )}
          {details.length > 0 && (
            <Tooltip {...detailsTooltipProps} label={t("latencyHint")} disabled={data.latencyMs === undefined}>
              <Text
                tabIndex={data.latencyMs === undefined ? undefined : 0}
                c="dimmed"
                size="xs"
                truncate="end"
                maw="100%"
              >
                {details.join(" · ")}
              </Text>
            </Tooltip>
          )}
          {motd.map((line, lineIndex) => (
            <Text key={lineIndex} c="dimmed" size="xs" truncate="end" maw="100%">
              {line}
            </Text>
          ))}
          {playerHistory.length > 0 && (
            <Box w="100%" h="2rem" mt={4}>
              <VisuallyHidden>{t("history")}</VisuallyHidden>
              <Sparkline variant="area" connectNulls={false} series={[{ color: "teal", values: playerHistory }]} />
            </Box>
          )}
        </>
      )}
      {showMetadata && !data.online && (
        <Text mt="md" c="dimmed" size="sm">
          {options.domain}
        </Text>
      )}
    </Flex>
  );
}

interface TinyTileProps {
  title: string;
  data: ServerStatus;
  details: string[];
  showIcon: boolean;
  iconSize: number;
}

/** A 1x1 tile on a small screen: only the icon, the status dot and the number of players fit, the tooltip has the rest. */
const TinyTile = ({ title, data, details, showIcon, iconSize }: TinyTileProps) => {
  const t = useI18n("widget.minecraftServerStatus");
  const status = t(getStatusKey(data));
  const summary =
    data.online && data.players
      ? `${status} · ${formatNumber(data.players.online, 1)} / ${formatNumber(data.players.max, 1)}`
      : status;
  const lines = [`${title}: ${summary}`, ...details];
  const dot = <StatusIndicator data={data} size={12} />;

  return (
    <Tooltip
      label={lines.map((line, lineIndex) => (
        <div key={lineIndex}>{line}</div>
      ))}
      {...detailsTooltipProps}
    >
      <Flex
        tabIndex={0}
        className="minecraftServerStatus-wrapper"
        h="100%"
        w="100%"
        direction="column"
        p={4}
        gap={2}
        justify="center"
        align="center"
      >
        <VisuallyHidden>{lines.join(", ")}</VisuallyHidden>
        {data.online && showIcon ? (
          <Box pos="relative" lh={0}>
            {data.icon ? (
              <img style={{ ...zoomCompensatedSize(iconSize), objectFit: "contain" }} alt="" src={data.icon} />
            ) : (
              <IconCube style={zoomCompensatedSize(iconSize)} color="var(--mantine-color-gray-5)" />
            )}
            <Box pos="absolute" top={-2} right={-2}>
              {dot}
            </Box>
          </Box>
        ) : (
          <Group gap={4} wrap="nowrap" justify="center" maw="100%">
            {dot}
            <Text aria-hidden size="xs" fw="bold" truncate="end">
              {title}
            </Text>
          </Group>
        )}
        {data.online && data.players && (
          <Text aria-hidden size="xs" c="dimmed" lh={1.2} truncate="end" maw="100%">
            {formatNumber(data.players.online, 1)}
          </Text>
        )}
      </Flex>
    </Tooltip>
  );
};
