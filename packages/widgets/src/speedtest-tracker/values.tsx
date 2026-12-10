"use client";

import { Group, SimpleGrid, Stack, Text, Tooltip, VisuallyHidden } from "@mantine/core";
import {
  IconAlertTriangle,
  IconArrowDown,
  IconArrowUp,
  IconCircleCheck,
  IconCircleX,
  IconLoader2,
  IconWaveSine,
} from "@tabler/icons-react";

import type { SpeedtestTrackerResult, SpeedtestTrackerStats } from "@homarr/integrations/types";
import { useCurrentIntlLocale } from "@homarr/translation/client";
import type { ScopedTranslationFunction } from "@homarr/translation";
import type { TablerIcon } from "@homarr/ui";
import { zoomCompensatedSize } from "@homarr/ui";

import { formatLocalizedDate } from "../common/locale";
import type { SpeedtestState } from "./helpers";
import { formatMilliseconds, formatSpeed, formatStatsSpeed } from "./helpers";

type ValueColor = "blue" | "teal" | "orange" | "green" | "red" | "yellow";

export interface SpeedtestValue {
  key: string;
  icon: TablerIcon;
  color: ValueColor;
  label: string;
  value: string;
  /** More about the value, shown when hovering it. */
  description?: string;
}

type Translate = ScopedTranslationFunction<"widget.speedtestTracker">;

const stateDisplay = {
  running: { icon: IconLoader2, color: "blue" },
  failed: { icon: IconAlertTriangle, color: "red" },
  healthy: { icon: IconCircleCheck, color: "green" },
  unhealthy: { icon: IconCircleX, color: "yellow" },
} satisfies Record<SpeedtestState["kind"], { icon: TablerIcon; color: ValueColor }>;

export const getStateValue = (state: SpeedtestState, t: Translate, statusLabel: string): SpeedtestValue => ({
  key: "status",
  ...stateDisplay[state.kind],
  label: statusLabel,
  value: t(`state.${state.kind}`),
  description: state.kind === "failed" ? state.message : undefined,
});

export const getLatestValues = (
  result: SpeedtestTrackerResult,
  state: SpeedtestState | null,
  t: Translate,
  statusLabel: string,
): SpeedtestValue[] => [
  {
    key: "download",
    icon: IconArrowDown,
    color: "blue",
    label: t("download"),
    value: formatSpeed(result.download_bits),
  },
  { key: "upload", icon: IconArrowUp, color: "teal", label: t("upload"), value: formatSpeed(result.upload_bits) },
  { key: "ping", icon: IconWaveSine, color: "orange", label: t("ping"), value: formatMilliseconds(result.ping) },
  ...(state ? [getStateValue(state, t, statusLabel)] : []),
];

/** The averages. Below a heading that already says "Averages", the labels leave out the "Avg" prefix. */
export const getAverageValues = (
  stats: SpeedtestTrackerStats,
  t: Translate,
  { belowHeading = false }: { belowHeading?: boolean } = {},
): SpeedtestValue[] => [
  {
    key: "download",
    icon: IconArrowDown,
    color: "blue",
    label: belowHeading ? t("download") : t("avgDownload"),
    value: formatStatsSpeed(stats.download),
  },
  {
    key: "upload",
    icon: IconArrowUp,
    color: "teal",
    label: belowHeading ? t("upload") : t("avgUpload"),
    value: formatStatsSpeed(stats.upload),
  },
  {
    key: "ping",
    icon: IconWaveSine,
    color: "orange",
    label: belowHeading ? t("ping") : t("avgPing"),
    value: formatMilliseconds(stats.ping.avg),
  },
];

const ValueIcon = ({ value, size }: { value: SpeedtestValue; size: number }) => {
  const Icon = value.icon;
  return (
    <Icon
      color={`var(--mantine-color-${value.color}-5)`}
      style={{ ...zoomCompensatedSize(size), flexShrink: 0 }}
      aria-hidden
    />
  );
};

const withDescription = (value: SpeedtestValue) =>
  value.description ? `${value.label}: ${value.value} (${value.description})` : `${value.label}: ${value.value}`;

interface ValueListProps {
  values: SpeedtestValue[];
  showLabels: boolean;
  columns?: number;
  /** Smaller icons and text, for widgets of about one grid cell. */
  dense?: boolean;
}

/** One value per line: icon, an optional label and the value. Used by the tile and column layouts. */
export function ValueList({ values, showLabels, columns = 1, dense = false }: ValueListProps) {
  return (
    <SimpleGrid cols={columns} spacing="sm" verticalSpacing={4} style={{ minWidth: 0 }}>
      {values.map((value) => (
        <Tooltip key={value.key} label={withDescription(value)} withArrow>
          <Group gap={dense ? 4 : 6} wrap="nowrap" style={{ minWidth: 0 }}>
            <ValueIcon value={value} size={dense ? 12 : 14} />
            {showLabels && (
              <Text size="xs" c="dimmed" truncate style={{ flex: 1, minWidth: 0 }}>
                {value.label}
              </Text>
            )}
            {!showLabels && <VisuallyHidden>{value.label}</VisuallyHidden>}
            <Text
              size={dense ? "xs" : "sm"}
              fw={700}
              lh={1.2}
              truncate
              ta={showLabels ? "right" : undefined}
              style={{ minWidth: 0, flexShrink: showLabels ? 0 : 1 }}
            >
              {value.value}
            </Text>
          </Group>
        </Tooltip>
      ))}
    </SimpleGrid>
  );
}

/** One value in a row of values, used by the strip layout. */
export function ValueCell({
  value,
  showLabel,
  iconBesideLabel = false,
}: {
  value: SpeedtestValue;
  showLabel: boolean;
  iconBesideLabel?: boolean;
}) {
  // Without a label the icon stays beside the value, as it is then the only hint what the value is
  const iconByLabel = iconBesideLabel && showLabel;
  return (
    <Tooltip label={withDescription(value)} withArrow>
      <Stack gap={2} align="center" justify="center" style={{ minWidth: 0 }}>
        <Group gap={4} wrap="nowrap" justify="center" style={{ minWidth: 0, maxWidth: "100%" }}>
          {!iconByLabel && <ValueIcon value={value} size={16} />}
          {!showLabel && <VisuallyHidden>{value.label}</VisuallyHidden>}
          <Text size="sm" fw={700} lh={1.2} truncate style={{ minWidth: 0 }}>
            {value.value}
          </Text>
        </Group>
        {showLabel && (
          <Group gap={4} wrap="nowrap" justify="center" style={{ minWidth: 0, maxWidth: "100%" }}>
            {iconByLabel && <ValueIcon value={value} size={12} />}
            <Text size="xs" c="dimmed" lh={1.2} truncate style={{ minWidth: 0 }}>
              {value.label}
            </Text>
          </Group>
        )}
      </Stack>
    </Tooltip>
  );
}

/** When a test ran, as a short date and time. */
export function useSpeedtestTimeFormat() {
  const locale = useCurrentIntlLocale();
  return (value: Date | number) =>
    formatLocalizedDate(value, locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }, "—");
}
