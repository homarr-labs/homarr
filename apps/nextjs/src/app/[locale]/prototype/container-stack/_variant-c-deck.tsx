"use client";

// PROTOTYPE (throwaway) — Variant C: peeking deck. The next cards' edges show above a full-width footer.
// Swipe or drag the footer vertically, use its buttons, the wheel, or Up/Down to change cards; widget content keeps native scrolling.
// Widgets reflow to the card; a widget whose minimum size is larger than the card switches to its compact mode
// and the editor refuses widgets that cannot fit at all.
import { useRef, useState } from "react";
import { ActionIcon, Badge, Box, Button, Card, Drawer, Group, Menu, ScrollArea, Stack, Text } from "@mantine/core";
import { useElementSize, useMediaQuery } from "@mantine/hooks";
import {
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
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

import type { StackApi, StackOptions } from "./_stack-model";
import { getCatalogEntry, stackCatalog, stackKeyHandler, useStackGestures } from "./_stack-model";
import { StackOptionsForm } from "./_stack-options-form";
import { WidgetSlot } from "./_widget-slot";

import classes from "./prototype.module.css";

const GAP = 18;
const FOOTER_HEIGHT = 34;
const CONTROL_SIZE = 28;
const SWIPE_THRESHOLD = 28;

const indicatorChoices: { value: StackOptions["indicator"]; label: string }[] = [
  { value: "deck", label: "Fill" },
  { value: "dots", label: "Dots" },
  { value: "count", label: "1 / 3" },
  { value: "bar", label: "Bar" },
  { value: "none", label: "None" },
];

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
  const card = { width, height: Math.max(height - FOOTER_HEIGHT - GAP, 0) };
  const [drag, setDrag] = useState<number | null>(null);
  const dragStart = useRef<{ x: number; y: number; id: number } | null>(null);
  const count = stack.entries.length;
  const transition = stack.transition;
  const fade = stack.reducedMotion || stack.options.transition === "fade";
  const current = stack.entries[stack.visibleIndex];

  const depthOf = (entryIndex: number) => (entryIndex - stack.visibleIndex + count) % count;

  const onFooterPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest("button")) return;
    dragStart.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onFooterPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStart.current;
    if (!start || start.id !== event.pointerId) return;
    const dy = event.clientY - start.y;
    if (drag === null && (Math.abs(dy) < 6 || Math.abs(dy) < Math.abs(event.clientX - start.x))) return;
    setDrag(Math.max(Math.min(dy, card.height * 0.4), -card.height * 0.5));
  };
  const onFooterPointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStart.current;
    if (!start || start.id !== event.pointerId) return;
    dragStart.current = null;
    setDrag(null);
    if (event.type !== "pointerup") return;
    const dy = event.clientY - start.y;
    if (Math.abs(dy) < Math.abs(event.clientX - start.x)) return;
    if (dy < -SWIPE_THRESHOLD) stack.next();
    if (dy > SWIPE_THRESHOLD) stack.previous();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const fromFooter = (event.target as HTMLElement).closest("[data-deck-footer]");
    if (!fromFooter) {
      stackKeyHandler(stack)(event);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      stack.next();
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      stack.previous();
    }
  };

  const renderCard = (entryIndex: number) => {
    const entry = stack.entries[entryIndex];
    if (!entry) return null;
    const depth = depthOf(entryIndex);
    const visibleDepth = Math.min(depth, 2);
    const isTop = depth === 0;
    const dropIn = isTop && transition?.direction === -1;
    let transform = `translateY(${visibleDepth * (GAP / 2)}px) scale(${1 - visibleDepth * 0.045})`;
    if (isTop && drag !== null) transform = `translateY(${drag}px)`;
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
        inert={!isTop}
        onAnimationEnd={dropIn ? stack.finishTransition : undefined}
        onTransitionEnd={isTop && transition?.direction === 1 ? stack.finishTransition : undefined}
        style={{
          transform,
          zIndex: 10 - depth,
          opacity: depth > 2 ? 0 : 1,
          filter: isTop ? undefined : `brightness(${1 - visibleDepth * 0.12})`,
          pointerEvents: isTop ? undefined : "none",
        }}
      >
        {(isTop || (depth === 1 && drag !== null)) && (
          <DeckCardContent kind={entry.kind} card={card} mockIntegrationId={mockIntegrationId} />
        )}
      </Card>
    );
  };

  const nextEntry = stack.entries[(stack.visibleIndex + 1) % count];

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
          aria-label={`Widget deck, ${stack.visibleIndex + 1} of ${count}: ${current ? getWidgetName(current.kind, t) : ""}. Next: ${nextEntry ? getWidgetName(nextEntry.kind, t) : ""}. Arrow up and down change the card.`}
          className={classes.stackFocus}
          onKeyDown={onKeyDown}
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
              style={{ zIndex: 20, pointerEvents: "none" }}
              inert
              onAnimationEnd={stack.finishTransition}
            >
              <Card withBorder radius="lg" p={0} h="100%" shadow="md">
                <DeckCardContent
                  kind={stack.entries[transition.from]?.kind ?? "clock"}
                  card={card}
                  mockIntegrationId={mockIntegrationId}
                />
              </Card>
            </Box>
          )}
          {stack.entries.map((_, entryIndex) => renderCard(entryIndex))}
          <Box
            data-deck-footer
            className={classes.deckFooter}
            data-dragging={drag !== null || undefined}
            pos="absolute"
            left={0}
            right={0}
            bottom={0}
            h={FOOTER_HEIGHT}
            bg="var(--mantine-color-default)"
            onPointerDown={onFooterPointerDown}
            onPointerMove={onFooterPointerMove}
            onPointerUp={onFooterPointerEnd}
            onPointerCancel={onFooterPointerEnd}
            onLostPointerCapture={onFooterPointerEnd}
            style={{
              zIndex: 15,
              overflow: "hidden",
              borderTop: "1px solid var(--mantine-color-default-border)",
              borderRadius: "0 0 var(--mantine-radius-lg) var(--mantine-radius-lg)",
            }}
          >
            <FooterProgress stack={stack} />
            <Box
              aria-hidden
              pos="absolute"
              top={3}
              left="50%"
              w={28}
              h={3}
              bg="var(--mantine-color-dimmed)"
              style={{ transform: "translateX(-50%)", borderRadius: 99, opacity: 0.5 }}
            />
            <Box className={classes.deckFooterRow} h="100%" px={4} pos="relative">
              <Group gap={4} wrap="nowrap">
                <ActionIcon
                  size={CONTROL_SIZE}
                  variant="subtle"
                  color="gray"
                  aria-label="Previous card"
                  disabled={count < 2}
                  onClick={stack.previous}
                >
                  <IconChevronUp size={16} />
                </ActionIcon>
              </Group>
              <Box miw={0}>
                <FooterIndicator stack={stack} />
              </Box>
              <Group gap={4} wrap="nowrap" justify="flex-end">
                <ActionIcon
                  size={CONTROL_SIZE}
                  variant="subtle"
                  color="gray"
                  aria-label="Next card"
                  disabled={count < 2}
                  onClick={() => stack.next()}
                >
                  <IconChevronDown size={16} />
                </ActionIcon>
                <DeckMenu stack={stack} size={CONTROL_SIZE} />
              </Group>
            </Box>
          </Box>
        </Box>
      )}
      <Drawer
        opened={stack.optionsOpen}
        onClose={() => stack.setOptionsOpen(false)}
        position={isMobile ? "bottom" : "right"}
        size={isMobile ? "80%" : "sm"}
        title="Deck options"
        closeButtonProps={{ "aria-label": t("common.action.close") }}
      >
        <StackOptionsForm stack={stack} indicatorChoices={indicatorChoices} />
      </Drawer>
    </Box>
  );
};

const DeckCardContent = ({
  kind,
  card,
  mockIntegrationId,
}: {
  kind: WidgetKind;
  card: { width: number; height: number };
  mockIntegrationId: string | null;
}) => {
  const t = useI18n();
  const fit = fitOf(kind, card);
  if (fit === "too-small")
    return (
      <Stack h="100%" align="center" justify="center" p="sm" gap={4}>
        <Text size="sm" fw={600} ta="center">
          {getWidgetName(kind, t)} needs more room
        </Text>
        <Text size="xs" c="dimmed" ta="center">
          Resize the container to at least {getCatalogEntry(kind).min.width}×{getCatalogEntry(kind).min.height}
        </Text>
      </Stack>
    );
  return (
    <WidgetSlot
      kind={kind}
      width={card.width - 2}
      height={card.height - 2}
      mockIntegrationId={mockIntegrationId}
      displayMode={fit === "compact" ? "compact" : undefined}
    />
  );
};

const fillColor = "color-mix(in srgb, var(--mantine-primary-color-filled) 30%, transparent)";

const FooterProgress = ({ stack }: { stack: StackApi }) => {
  const { indicator, intervalSeconds } = stack.options;
  const count = stack.entries.length;
  const animated = stack.deadline !== null && !stack.reducedMotion;
  if (count < 2 || (indicator !== "deck" && indicator !== "bar")) return null;
  const segment = { left: `${(stack.visibleIndex / count) * 100}%`, width: `${100 / count}%` };
  if (indicator === "bar")
    return (
      <Box pos="absolute" top={0} left={0} right={0} h={3} data-deck-progress="bar">
        {animated ? (
          <span key={stack.deadline} className={classes.barFill} style={{ animationDuration: `${intervalSeconds}s` }} />
        ) : (
          <Box className={classes.deckPosition} bg="var(--mantine-primary-color-filled)" style={segment} />
        )}
      </Box>
    );
  return (
    <Box pos="absolute" inset={0} data-deck-progress="fill">
      {animated ? (
        <span
          key={stack.deadline}
          className={classes.barFill}
          style={{ animationDuration: `${intervalSeconds}s`, background: fillColor }}
        />
      ) : (
        <Box className={classes.deckPosition} bg={fillColor} style={segment} />
      )}
    </Box>
  );
};

const FooterIndicator = ({ stack }: { stack: StackApi }) => {
  const t = useI18n();
  const { indicator, showTitle, intervalSeconds } = stack.options;
  const count = stack.entries.length;
  if (indicator === "none" || count < 2) return null;
  const nextEntry = stack.entries[(stack.visibleIndex + 1) % count];
  const NextIcon = nextEntry ? widgetCatalogIcons[nextEntry.kind] : null;
  const position = `${stack.visibleIndex + 1}/${count}`;

  if (indicator === "dots") {
    const animated = stack.deadline !== null && !stack.reducedMotion;
    return (
      <Group gap={6} justify="center" wrap="nowrap" aria-label={`Card ${position}`}>
        {stack.entries.map((entry, entryIndex) => {
          const active = entryIndex === stack.visibleIndex;
          return (
            <Box
              key={entry.id}
              className={classes.deckDot}
              w={active ? 22 : 6}
              bg={active ? fillColor : "var(--mantine-color-dimmed)"}
              style={{ opacity: active ? 1 : 0.5 }}
            >
              {active && animated && (
                <span
                  key={stack.deadline}
                  className={classes.barFill}
                  style={{ animationDuration: `${intervalSeconds}s` }}
                />
              )}
              {active && !animated && <Box pos="absolute" inset={0} bg="var(--mantine-primary-color-filled)" />}
            </Box>
          );
        })}
      </Group>
    );
  }

  if (indicator === "count")
    return (
      <Text size="sm" fw={700} ta="center">
        {stack.visibleIndex + 1} / {count}
      </Text>
    );

  return (
    <Group gap={6} wrap="nowrap" justify="center" miw={0}>
      <Group gap={4} wrap="nowrap" miw={0}>
        {NextIcon && <NextIcon size={14} style={{ flex: "none" }} />}
        {showTitle && (
          <Text size="xs" fw={600} truncate="end">
            Next: {nextEntry ? getWidgetName(nextEntry.kind, t) : ""}
          </Text>
        )}
      </Group>
      <Text size="xs" c="dimmed" style={{ flex: "none" }}>
        {position}
      </Text>
    </Group>
  );
};

const DeckMenu = ({ stack, size }: { stack: StackApi; size: number }) => (
  <Menu position="top-end" withinPortal>
    <Menu.Target>
      <ActionIcon size={size} variant="subtle" color="gray" aria-label="Deck menu">
        <IconDots size={16} />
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
