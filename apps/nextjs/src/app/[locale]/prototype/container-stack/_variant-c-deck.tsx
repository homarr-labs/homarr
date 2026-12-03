"use client";

// PROTOTYPE (throwaway) — Variant C: peeking deck. The next cards' edges show below; drag the top card up/down.
// Widgets reflow to the card; a widget whose minimum size is larger than the card switches to its compact mode
// and the editor refuses widgets that cannot fit at all.
import { useRef, useState } from "react";
import { ActionIcon, Badge, Box, Button, Card, Drawer, Group, Menu, ScrollArea, Stack, Text } from "@mantine/core";
import { useElementSize, useMediaQuery } from "@mantine/hooks";
import {
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconDots,
  IconGripVertical,
  IconPlus,
  IconSettings,
  IconX,
} from "@tabler/icons-react";

import { getWidgetName } from "@homarr/definitions";
import type { WidgetKind } from "@homarr/definitions";
import { useI18n } from "@homarr/translation/client";
import { widgetCatalogIcons } from "@homarr/ui/widget-icons";

import type { StackApi } from "./_stack-model";
import { getCatalogEntry, stackCatalog, stackKeyHandler, useStackGestures } from "./_stack-model";
import { StackOptionsForm } from "./_stack-options-form";
import { WidgetSlot } from "./_widget-slot";

import classes from "./prototype.module.css";

const PEEK = 34;
const LABEL = 20;

const fitOf = (kind: WidgetKind, card: { width: number; height: number }) => {
  const { min } = getCatalogEntry(kind);
  if (card.width >= min.width && card.height >= min.height) return "fits" as const;
  if (card.width >= min.width * 0.6 && card.height >= min.height * 0.6) return "compact" as const;
  return "too-small" as const;
};

export const VariantC = ({ stack, mockIntegrationId }: { stack: StackApi; mockIntegrationId: string | null }) => {
  const t = useI18n();
  const isMobile = useMediaQuery("(max-width: 600px)");
  const { ref: sizeRef, width, height } = useElementSize();
  const gestureRef = useStackGestures(stack, { wheel: true, swipe: false });
  const card = { width, height: Math.max(height - PEEK, 0) };
  const [drag, setDrag] = useState<number | null>(null);
  const dragStart = useRef<{ y: number; id: number } | null>(null);
  const count = stack.entries.length;
  const transition = stack.transition;
  const fade = stack.reducedMotion || stack.options.transition === "fade";
  const current = stack.entries[stack.visibleIndex];

  const depthOf = (entryIndex: number) => (entryIndex - stack.visibleIndex + count) % count;

  const onPointerDown = (event: React.PointerEvent) => {
    if (stack.editing) return;
    dragStart.current = { y: event.clientY, id: event.pointerId };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const start = dragStart.current;
    if (!start || start.id !== event.pointerId) return;
    const dy = event.clientY - start.y;
    if (drag === null && Math.abs(dy) < 8) return;
    if (drag === null && (event.currentTarget as HTMLElement).hasPointerCapture?.(event.pointerId) === false) {
      try {
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointers cannot be captured.
      }
    }
    setDrag(Math.max(Math.min(dy, card.height * 0.5), -card.height * 0.6));
  };
  const onPointerUp = () => {
    const dy = drag;
    dragStart.current = null;
    setDrag(null);
    if (dy === null) return;
    if (dy < -card.height * 0.18) stack.next();
    else if (dy > card.height * 0.18) stack.previous();
  };

  const renderCard = (entryIndex: number) => {
    const entry = stack.entries[entryIndex];
    if (!entry) return null;
    const depth = depthOf(entryIndex);
    const visibleDepth = Math.min(depth, 2);
    const isTop = depth === 0;
    const dropIn = isTop && transition?.direction === -1;
    const fit = fitOf(entry.kind, card);
    let transform = `translateY(${visibleDepth * (LABEL + 2)}px) scale(${1 - visibleDepth * 0.045})`;
    if (isTop && drag !== null) transform = `translateY(${drag}px) rotate(${drag / 60}deg)`;
    if (visibleDepth === 2) transform = `translateY(${PEEK - 2}px) scale(0.91)`;
    let animationClass = "";
    if (dropIn) animationClass = `${classes.anim} ${fade ? classes.fadeIn : classes.deckDropIn}`;
    return (
      <Card
        key={entry.id}
        withBorder
        radius="lg"
        p={0}
        className={`${classes.deckCard} ${animationClass}`}
        data-dragging={(isTop && drag !== null) || undefined}
        h={card.height}
        shadow={isTop ? "md" : "xs"}
        aria-hidden={!isTop || undefined}
        onAnimationEnd={dropIn ? stack.finishTransition : undefined}
        onTransitionEnd={isTop && transition?.direction === 1 ? stack.finishTransition : undefined}
        style={{
          transform,
          zIndex: 10 - depth,
          opacity: depth > 2 ? 0 : 1,
          filter: isTop ? undefined : `brightness(${1 - visibleDepth * 0.12})`,
          pointerEvents: isTop ? undefined : "none",
        }}
        onPointerDown={isTop ? onPointerDown : undefined}
        onPointerMove={isTop ? onPointerMove : undefined}
        onPointerUp={isTop ? onPointerUp : undefined}
        onPointerCancel={isTop ? onPointerUp : undefined}
      >
        {!isTop ? null : fit === "too-small" ? (
          <Stack h="100%" align="center" justify="center" p="sm" gap={4}>
            <Text size="sm" fw={600} ta="center">
              {getWidgetName(entry.kind, t)} needs more room
            </Text>
            <Text size="xs" c="dimmed" ta="center">
              Resize the container to at least {getCatalogEntry(entry.kind).min.width}×
              {getCatalogEntry(entry.kind).min.height}
            </Text>
          </Stack>
        ) : (
          <WidgetSlot
            kind={entry.kind}
            width={card.width - 2}
            height={card.height - 2}
            mockIntegrationId={mockIntegrationId}
            displayMode={fit === "compact" ? "compact" : undefined}
          />
        )}
      </Card>
    );
  };

  const nextEntry = stack.entries[(stack.visibleIndex + 1) % count];
  const NextIcon = nextEntry ? widgetCatalogIcons[nextEntry.kind] : null;
  const animated = stack.deadline !== null && !stack.reducedMotion;

  return (
    <Box
      ref={sizeRef}
      h="100%"
      pos="relative"
      data-proto-stack="c"
      onMouseEnter={() => stack.setHovered(true)}
      onMouseLeave={() => stack.setHovered(false)}
    >
      {stack.editing ? (
        <FanOut stack={stack} card={card} />
      ) : (
        <Box
          ref={gestureRef}
          tabIndex={0}
          role="group"
          aria-roledescription="widget deck"
          aria-label={`Widget deck, ${stack.visibleIndex + 1} of ${count}: ${current ? getWidgetName(current.kind, t) : ""}. Next: ${nextEntry ? getWidgetName(nextEntry.kind, t) : ""}`}
          className={classes.stackFocus}
          onKeyDown={stackKeyHandler(stack)}
          onFocus={() => stack.setFocused(true)}
          onBlur={() => stack.setFocused(false)}
          pos="absolute"
          inset={0}
          style={{ borderRadius: "var(--mantine-radius-lg)", overflow: "hidden" }}
        >
          {transition?.direction === 1 && stack.entries[transition.from] && (
            <Box
              key={`${stack.entries[transition.from]?.id}-out`}
              className={`${classes.anim} ${fade ? classes.fadeOut : classes.deckFlyUp}`}
              pos="absolute"
              top={0}
              left={0}
              right={0}
              h={card.height}
              style={{ zIndex: 20 }}
              onAnimationEnd={stack.finishTransition}
            >
              <Card withBorder radius="lg" p={0} h="100%" shadow="md">
                <WidgetSlot
                  kind={stack.entries[transition.from]?.kind ?? "clock"}
                  width={card.width - 2}
                  height={card.height - 2}
                  mockIntegrationId={mockIntegrationId}
                />
              </Card>
            </Box>
          )}
          {stack.entries.map((_, entryIndex) => renderCard(entryIndex))}
          {count > 1 && stack.options.indicator !== "none" && (
            <Group
              pos="absolute"
              left="4.5%"
              right="4.5%"
              top={card.height + 2}
              h={LABEL}
              px="sm"
              gap={4}
              wrap="nowrap"
              justify="space-between"
              style={{ zIndex: 9, overflow: "hidden", borderRadius: "0 0 8px 8px" }}
            >
              {animated && (
                <span
                  key={stack.deadline}
                  className={classes.barFill}
                  style={{ animationDuration: `${stack.options.intervalSeconds}s`, opacity: 0.18 }}
                />
              )}
              <Group gap={4} wrap="nowrap" style={{ minWidth: 0, zIndex: 1 }}>
                {NextIcon && <NextIcon size={12} />}
                <Text size="11px" fw={600} truncate="end">
                  Next: {nextEntry ? getWidgetName(nextEntry.kind, t) : ""}
                </Text>
              </Group>
              <Group gap={2} wrap="nowrap" style={{ zIndex: 1, flex: "none" }}>
                <Text size="11px" c="dimmed">
                  {stack.visibleIndex + 1}/{count}
                </Text>
                <DeckMenu stack={stack} />
              </Group>
            </Group>
          )}
        </Box>
      )}
      <Drawer
        opened={stack.optionsOpen}
        onClose={() => stack.setOptionsOpen(false)}
        position={isMobile ? "bottom" : "right"}
        size={isMobile ? "80%" : "sm"}
        title="Deck options"
      >
        <StackOptionsForm stack={stack} />
      </Drawer>
    </Box>
  );
};

const DeckMenu = ({ stack }: { stack: StackApi }) => (
  <Menu position="top-end" withinPortal>
    <Menu.Target>
      <ActionIcon size={16} variant="subtle" color="gray" aria-label="Deck menu">
        <IconDots size={12} />
      </ActionIcon>
    </Menu.Target>
    <Menu.Dropdown>
      <Menu.Item leftSection={<IconGripVertical size={14} />} onClick={() => stack.setEditing(true)}>
        Arrange deck
      </Menu.Item>
      <Menu.Item leftSection={<IconSettings size={14} />} onClick={() => stack.setOptionsOpen(true)}>
        Deck options
      </Menu.Item>
    </Menu.Dropdown>
  </Menu>
);

const FanOut = ({ stack, card }: { stack: StackApi; card: { width: number; height: number } }) => {
  const t = useI18n();
  return (
    <Card withBorder radius="lg" p={0} h="100%">
      <Group
        justify="space-between"
        px="sm"
        py={6}
        style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
      >
        <Text size="sm" fw={600}>
          Arrange deck
        </Text>
        <Button size="compact-xs" leftSection={<IconCheck size={12} />} onClick={() => stack.setEditing(false)}>
          Done
        </Button>
      </Group>
      <ScrollArea style={{ flex: 1 }} type="auto">
        <Stack gap={6} p="xs">
          {stack.entries.map((entry, entryIndex) => {
            const Icon = widgetCatalogIcons[entry.kind];
            const fit = fitOf(entry.kind, card);
            return (
              <Card
                key={entry.id}
                withBorder
                p={6}
                radius="md"
                style={{ transform: `rotate(${(entryIndex % 2 ? 1 : -1) * 0.4}deg)` }}
              >
                <Group gap={6} wrap="nowrap">
                  <Icon size={16} />
                  <Text size="sm" fw={500} style={{ flex: 1, minWidth: 0 }} truncate="end">
                    {getWidgetName(entry.kind, t)}
                  </Text>
                  <FitBadge fit={fit} />
                  <ActionIcon
                    size="sm"
                    variant="default"
                    aria-label="Move up"
                    disabled={entryIndex === 0}
                    onClick={() => stack.move(entry.id, -1)}
                  >
                    <IconArrowUp size={12} />
                  </ActionIcon>
                  <ActionIcon
                    size="sm"
                    variant="default"
                    aria-label="Move down"
                    disabled={entryIndex === stack.entries.length - 1}
                    onClick={() => stack.move(entry.id, 1)}
                  >
                    <IconArrowDown size={12} />
                  </ActionIcon>
                  <ActionIcon
                    size="sm"
                    color="red"
                    variant="light"
                    aria-label={`Remove ${getWidgetName(entry.kind, t)}`}
                    disabled={stack.entries.length < 2}
                    onClick={() => stack.remove(entry.id)}
                  >
                    <IconX size={12} />
                  </ActionIcon>
                </Group>
              </Card>
            );
          })}
          <Menu withinPortal>
            <Menu.Target>
              <Button
                variant="default"
                size="xs"
                leftSection={<IconPlus size={12} />}
                style={{ borderStyle: "dashed" }}
              >
                Add card
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              {stackCatalog.map((entry) => {
                const Icon = widgetCatalogIcons[entry.kind];
                const fit = fitOf(entry.kind, card);
                return (
                  <Menu.Item
                    key={entry.kind}
                    leftSection={<Icon size={14} />}
                    rightSection={<FitBadge fit={fit} />}
                    disabled={fit === "too-small"}
                    onClick={() => stack.add(entry.kind)}
                  >
                    {getWidgetName(entry.kind, t)}
                  </Menu.Item>
                );
              })}
            </Menu.Dropdown>
          </Menu>
          <Text size="10px" c="dimmed">
            Card is {Math.round(card.width)}×{Math.round(card.height)}px. Widgets that need more room switch to compact
            mode.
          </Text>
        </Stack>
      </ScrollArea>
    </Card>
  );
};

const FitBadge = ({ fit }: { fit: "fits" | "compact" | "too-small" }) => {
  if (fit === "fits")
    return (
      <Badge size="xs" color="green" variant="light">
        Fits
      </Badge>
    );
  if (fit === "compact")
    return (
      <Badge size="xs" color="yellow" variant="light">
        Compact
      </Badge>
    );
  return (
    <Badge size="xs" color="red" variant="light">
      Too small
    </Badge>
  );
};
