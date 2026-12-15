"use client";

import { Card, Flex, Text, Tooltip, VisuallyHidden } from "@mantine/core";
import { useElementSize } from "@mantine/hooks";

import { useRequiredBoard } from "@homarr/boards/context";
import { zoomCompensatedSize } from "@homarr/ui";
import type { TablerIcon } from "@homarr/ui";

export interface SpeedStatCardProps {
  icon: TablerIcon;
  color: "blue" | "teal" | "orange" | "green" | "red" | "yellow" | "grape" | "gray";
  value: string;
  label: string;
  compact?: boolean;
  legacySurface?: boolean;
}

export function SpeedStatCard({
  icon: Icon,
  color,
  value,
  label,
  compact = false,
  legacySurface = false,
}: SpeedStatCardProps) {
  const { ref, height, width } = useElementSize<HTMLDivElement>();
  const board = useRequiredBoard();
  const isWide = width > height + 20;
  const hideLabel = height > 0 && height <= 38;
  // A compact wide card gives the value its full width and shows a small icon beside the label instead.
  // Without a visible label the icon stays beside the value, as it is then the only hint what the value is.
  const iconBesideLabel = isWide && compact && !hideLabel;
  const iconBesideValue = isWide && !iconBesideLabel;
  const surfaceColor = `var(--mantine-color-${color}-filled)`;
  const accentColor = `var(--mantine-color-${color}-5)`;
  const surfaceAlpha = compact ? 0.1 : 0.14;
  const modernBackground = `rgb(from ${surfaceColor} r g b / calc(var(--opacity, 1) * ${surfaceAlpha}))`;
  const surfaceBackground = legacySurface ? `var(--mantine-color-${color}-light)` : modernBackground;
  const surfaceBorder = "rgb(from var(--mantine-color-default-border) r g b / calc(var(--opacity, 1) * 0.45))";

  return (
    <Tooltip label={`${label}: ${value}`} withArrow events={{ hover: true, focus: true, touch: true }}>
      <Card
        ref={ref}
        tabIndex={0}
        p={compact ? "xs" : "sm"}
        radius={board.itemRadius ?? undefined}
        withBorder={!legacySurface}
        bg={surfaceBackground}
        h="100%"
        style={{ flex: 1, minWidth: 0, borderColor: surfaceBorder }}
      >
        <Flex
          h="100%"
          w="100%"
          align="center"
          justify="center"
          direction={iconBesideValue ? "row" : "column"}
          gap={iconBesideValue ? 8 : 4}
          style={{ minWidth: 0 }}
        >
          {!iconBesideLabel && <Icon color={accentColor} style={zoomCompensatedSize(compact ? 16 : 20)} />}
          <Flex
            direction="column"
            align={iconBesideValue ? "flex-start" : "center"}
            gap={0}
            w={iconBesideValue ? undefined : "100%"}
            style={{ minWidth: 0 }}
          >
            <Text size={compact ? "sm" : "md"} fw={700} ta="center" lh={1.1} truncate w="100%">
              {value}
            </Text>
            {!hideLabel && (
              <Flex align="center" justify="center" gap={4} w="100%" style={{ minWidth: 0 }}>
                {iconBesideLabel && <Icon color={accentColor} style={zoomCompensatedSize(12)} />}
                <Text size="xs" c="dimmed" ta="center" lh={1.3} truncate>
                  {label}
                </Text>
              </Flex>
            )}
            {hideLabel && <VisuallyHidden>{label}</VisuallyHidden>}
          </Flex>
        </Flex>
      </Card>
    </Tooltip>
  );
}
