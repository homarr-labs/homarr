"use client";

// PROTOTYPE (throwaway): hosts the Smart Stack variants between real widgets on a board-like grid.
// URL params: variant=a|b|c|d, edit=1, options=1, freeze=mid, reduced=1, paused=1, start=<index>.
import { Box, Card, Code, Text } from "@mantine/core";
import { useElementSize, useMediaQuery, useMounted } from "@mantine/hooks";

import { getWidgetName } from "@homarr/definitions";
import { useI18n } from "@homarr/translation/client";

import { PrototypeSwitcher } from "./_prototype-switcher";
import { usePrototypeFlags, useStack } from "./_stack-model";
import { VariantA } from "./_variant-a-smart-stack";
import { VariantB } from "./_variant-b-cube";
import { VariantC } from "./_variant-c-deck";
import { VariantD } from "./_variant-d-segmented";
import { WidgetSlot } from "./_widget-slot";

import classes from "./prototype.module.css";

const variants = [
  { key: "a", name: "Smart Stack roll" },
  { key: "b", name: "Cube, scale to fit" },
  { key: "c", name: "Peeking deck" },
  { key: "d", name: "Segmented + roll" },
];

export const PrototypeContainerStack = ({ mockIntegrationId }: { mockIntegrationId: string | null }) => {
  const flags = usePrototypeFlags();
  const mounted = useMounted();
  if (!mounted) return null;
  return (
    <>
      <StackHost key={flags.variant} mockIntegrationId={mockIntegrationId} />
      <PrototypeSwitcher variants={variants} />
    </>
  );
};

const StackHost = ({ mockIntegrationId }: { mockIntegrationId: string | null }) => {
  const t = useI18n();
  const stack = useStack();
  const isMobile = useMediaQuery("(max-width: 600px)");
  const props = { stack, mockIntegrationId };
  const visibleEntry = stack.entries[stack.visibleIndex];
  const visibleName = visibleEntry ? getWidgetName(visibleEntry.kind, t) : "";
  const cell = isMobile ? 96 : 104;
  const neighbor = (kind: "clock" | "mediaServer", columns: number, rows: number) => (
    <NeighborWidget kind={kind} columns={columns} rows={rows} mockIntegrationId={mockIntegrationId} />
  );

  return (
    <Box
      className={classes.root}
      data-reduced={stack.reducedMotion || undefined}
      data-frozen={stack.flags.frozenMid || undefined}
      maw={1200}
      mx="auto"
      pb={90}
    >
      <Box
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${isMobile ? 4 : 12}, minmax(0, 1fr))`,
          gridAutoRows: cell,
          gap: 12,
        }}
      >
        {!isMobile && neighbor("clock", 3, 2)}
        <Box
          data-proto-container
          style={{
            gridColumn: `span ${isMobile ? 4 : 5}`,
            gridRow: "span 3",
            minWidth: 0,
            minHeight: 0,
            position: "relative",
          }}
        >
          {stack.flags.variant === "a" && <VariantA {...props} />}
          {stack.flags.variant === "b" && <VariantB {...props} />}
          {stack.flags.variant === "c" && <VariantC {...props} />}
          {stack.flags.variant === "d" && <VariantD {...props} />}
        </Box>
        {!isMobile && neighbor("mediaServer", 4, 3)}
        {isMobile && neighbor("clock", 4, 2)}
      </Box>
      <Text size="xs" c="dimmed" mt="md">
        PROTOTYPE state (in memory)
      </Text>
      <Code block fz="xs" data-proto-state>
        {JSON.stringify(
          {
            variant: stack.flags.variant,
            showing: `${stack.visibleIndex + 1}/${stack.entries.length} ${visibleName}`,
            order: stack.entries.map((entry) => entry.kind),
            rotation: stack.holdReason ? `held: ${stack.holdReason}` : `next in ${stack.options.intervalSeconds}s`,
            transition: stack.transition,
            editing: stack.editing,
            reducedMotion: stack.reducedMotion,
            options: stack.options,
          },
          null,
          1,
        )}
      </Code>
    </Box>
  );
};

const NeighborWidget = ({
  kind,
  columns,
  rows,
  mockIntegrationId,
}: {
  kind: "clock" | "mediaServer";
  columns: number;
  rows: number;
  mockIntegrationId: string | null;
}) => {
  const { ref, width, height } = useElementSize();
  return (
    <Card
      ref={ref}
      withBorder
      p={0}
      style={{ gridColumn: `span ${columns}`, gridRow: `span ${rows}`, overflow: "hidden" }}
    >
      {width > 0 && <WidgetSlot kind={kind} width={width} height={height} mockIntegrationId={mockIntegrationId} />}
    </Card>
  );
};
