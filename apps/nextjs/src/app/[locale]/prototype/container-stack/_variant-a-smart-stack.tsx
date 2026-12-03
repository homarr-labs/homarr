"use client";

// PROTOTYPE (throwaway) — Variant A: iOS-style Smart Stack. One widget, vertical roll, page dots that fill as the timer runs.
import { ActionIcon, Box, Button, Card, Group, Menu, Modal, Stack, Tabs, Text, Tooltip } from "@mantine/core";
import { useElementSize, useMediaQuery } from "@mantine/hooks";
import {
  IconArrowDown,
  IconArrowUp,
  IconDots,
  IconLayersSubtract,
  IconMinus,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlus,
  IconSettings,
} from "@tabler/icons-react";

import { getWidgetName } from "@homarr/definitions";
import { useI18n } from "@homarr/translation/client";
import { widgetCatalogIcons } from "@homarr/ui/widget-icons";

import type { StackApi } from "./_stack-model";
import { getCatalogEntry, stackCatalog, stackKeyHandler, useStackGestures } from "./_stack-model";
import { StackOptionsForm } from "./_stack-options-form";
import { ScaledWidget, WidgetSlot } from "./_widget-slot";

import classes from "./prototype.module.css";

const GUTTER = 26;
const TITLE = 28;

export const VariantA = ({ stack, mockIntegrationId }: { stack: StackApi; mockIntegrationId: string | null }) => {
  const t = useI18n();
  const { ref: sizeRef, width, height } = useElementSize();
  const gestureRef = useStackGestures(stack, { wheel: true, swipe: true });
  const current = stack.entries[stack.visibleIndex];
  const titleHeight = stack.options.showTitle ? TITLE : 0;
  const box = { width: Math.max(width - GUTTER, 0), height: Math.max(height - titleHeight, 0) };
  const transition = stack.transition;
  const useFade = stack.reducedMotion || stack.options.transition === "fade";

  const layerClass = (role: "in" | "out") => {
    if (!transition) return undefined;
    if (useFade) return role === "in" ? classes.fadeIn : classes.fadeOut;
    if (transition.direction === 1) return role === "in" ? classes.rollInNext : classes.rollOutNext;
    return role === "in" ? classes.rollInPrev : classes.rollOutPrev;
  };

  const renderLayer = (entryIndex: number, role: "in" | "out" | "idle") => {
    const entry = stack.entries[entryIndex];
    if (!entry) return null;
    return (
      <Box
        key={`${entry.id}-${role}`}
        className={`${classes.layer} ${role === "idle" ? "" : `${classes.anim} ${layerClass(role) ?? ""}`}`}
        onAnimationEnd={role === "in" ? stack.finishTransition : undefined}
        aria-hidden={role === "out" || undefined}
      >
        <WidgetSlot
          kind={entry.kind}
          width={box.width}
          height={box.height}
          mockIntegrationId={mockIntegrationId}
          scrollable
        />
      </Box>
    );
  };

  return (
    <Card
      ref={sizeRef}
      p={0}
      radius="lg"
      withBorder
      h="100%"
      pos="relative"
      data-proto-stack="a"
      onMouseEnter={() => stack.setHovered(true)}
      onMouseLeave={() => stack.setHovered(false)}
      style={{ overflow: "hidden" }}
    >
      <Box
        ref={gestureRef}
        tabIndex={0}
        role="group"
        aria-roledescription="widget stack"
        aria-label={`Widget stack, ${stack.visibleIndex + 1} of ${stack.entries.length}: ${current ? getWidgetName(current.kind, t) : ""}. Use arrow up and down to change, Enter to edit.`}
        className={classes.stackFocus}
        onKeyDown={stackKeyHandler(stack)}
        onFocus={() => stack.setFocused(true)}
        onBlur={() => stack.setFocused(false)}
        pos="absolute"
        inset={0}
        style={{ borderRadius: "inherit" }}
      >
        {stack.options.showTitle && current && (
          <Group h={TITLE} px="sm" gap={6} wrap="nowrap" pr={GUTTER}>
            <TitleIcon kind={current.kind} />
            <Text size="xs" fw={600} c="dimmed" truncate="end">
              {getWidgetName(current.kind, t)}
            </Text>
          </Group>
        )}
        <Box pos="absolute" top={titleHeight} left={0} w={box.width} h={box.height}>
          <div className={classes.rollStage}>
            {transition ? (
              <>
                {renderLayer(transition.from, "out")}
                {renderLayer(transition.to, "in")}
              </>
            ) : (
              renderLayer(stack.index, "idle")
            )}
          </div>
        </Box>
        <Stack
          pos="absolute"
          top={0}
          right={0}
          w={GUTTER}
          h="100%"
          align="center"
          justify="space-between"
          py={6}
          gap={4}
        >
          <Box h={22} />
          <Indicator stack={stack} />
          <StackMenu stack={stack} />
        </Stack>
      </Box>
      <EditModal stack={stack} mockIntegrationId={mockIntegrationId} />
    </Card>
  );
};

const TitleIcon = ({ kind }: { kind: keyof typeof widgetCatalogIcons }) => {
  const Icon = widgetCatalogIcons[kind];
  return <Icon size={14} stroke={1.6} />;
};

const Indicator = ({ stack }: { stack: StackApi }) => {
  const { indicator, intervalSeconds } = stack.options;
  if (indicator === "none" || stack.entries.length < 2) return <Box />;
  if (indicator === "count")
    return (
      <Text size="10px" fw={700} c="dimmed" style={{ writingMode: "vertical-rl" }}>
        {stack.visibleIndex + 1}/{stack.entries.length}
      </Text>
    );
  const animated = stack.deadline !== null && !stack.reducedMotion;
  return (
    <Stack gap={5} align="center" aria-label="Stack position">
      {stack.entries.map((entry, entryIndex) => {
        const active = entryIndex === stack.visibleIndex;
        return (
          <button
            key={entry.id}
            type="button"
            tabIndex={-1}
            aria-label={`Show widget ${entryIndex + 1}`}
            className={classes.dot}
            data-active={active || undefined}
            style={indicator === "bar" ? { width: 3, height: active ? 34 : 10 } : undefined}
            onClick={() => stack.goTo(entryIndex, entryIndex > stack.visibleIndex ? 1 : -1, "user")}
          >
            {active && animated && (
              <span
                key={stack.deadline}
                className={classes.dotFill}
                style={{ animationDuration: `${intervalSeconds}s` }}
              />
            )}
          </button>
        );
      })}
    </Stack>
  );
};

const StackMenu = ({ stack }: { stack: StackApi }) => (
  <Menu position="left-end" withinPortal>
    <Menu.Target>
      <ActionIcon size={22} variant="subtle" color="gray" radius="xl" aria-label="Stack menu">
        <IconDots size={14} />
      </ActionIcon>
    </Menu.Target>
    <Menu.Dropdown>
      <Menu.Item leftSection={<IconLayersSubtract size={14} />} onClick={() => stack.setEditing(true)}>
        Edit stack
      </Menu.Item>
      <Menu.Item leftSection={<IconSettings size={14} />} onClick={() => stack.setOptionsOpen(true)}>
        Stack options
      </Menu.Item>
      <Menu.Item
        leftSection={stack.options.rotate ? <IconPlayerPause size={14} /> : <IconPlayerPlay size={14} />}
        onClick={() => stack.setOptions((current) => ({ ...current, rotate: !current.rotate }))}
      >
        {stack.options.rotate ? "Turn off smart rotate" : "Turn on smart rotate"}
      </Menu.Item>
    </Menu.Dropdown>
  </Menu>
);

const EditModal = ({ stack, mockIntegrationId }: { stack: StackApi; mockIntegrationId: string | null }) => {
  const t = useI18n();
  const isMobile = useMediaQuery("(max-width: 600px)");
  const opened = stack.editing || stack.optionsOpen;
  const tab = stack.optionsOpen ? "options" : "widgets";
  return (
    <Modal
      opened={opened}
      fullScreen={isMobile}
      onClose={() => {
        stack.setEditing(false);
        stack.setOptionsOpen(false);
      }}
      title="Edit stack"
      size="lg"
    >
      <Tabs
        value={tab}
        onChange={(value) => {
          stack.setOptionsOpen(value === "options");
          stack.setEditing(value === "widgets");
        }}
      >
        <Tabs.List mb="md">
          <Tabs.Tab value="widgets">Widgets ({stack.entries.length})</Tabs.Tab>
          <Tabs.Tab value="options">Options</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="widgets">
          <Stack gap="xs">
            {stack.entries.map((entry, entryIndex) => (
              <Card key={entry.id} withBorder p="xs" radius="md">
                <Group wrap="nowrap" gap="sm">
                  <ActionIcon
                    color="red"
                    radius="xl"
                    size="sm"
                    aria-label={`Remove ${getWidgetName(entry.kind, t)}`}
                    disabled={stack.entries.length < 2}
                    onClick={() => stack.remove(entry.id)}
                  >
                    <IconMinus size={12} />
                  </ActionIcon>
                  <Card p={0} withBorder radius="sm" w={120} h={76} style={{ flex: "none" }}>
                    <ScaledWidget
                      kind={entry.kind}
                      box={{ width: 118, height: 74 }}
                      mockIntegrationId={mockIntegrationId}
                    />
                  </Card>
                  <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                    <Text size="sm" fw={600}>
                      {getWidgetName(entry.kind, t)}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {getCatalogEntry(entry.kind).shape}
                      {entryIndex === 0 ? " · shown first" : ""}
                    </Text>
                  </Stack>
                  <Group gap={4} wrap="nowrap">
                    <Tooltip label="Move up">
                      <ActionIcon
                        variant="default"
                        aria-label="Move up"
                        disabled={entryIndex === 0}
                        onClick={() => stack.move(entry.id, -1)}
                      >
                        <IconArrowUp size={14} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label="Move down">
                      <ActionIcon
                        variant="default"
                        aria-label="Move down"
                        disabled={entryIndex === stack.entries.length - 1}
                        onClick={() => stack.move(entry.id, 1)}
                      >
                        <IconArrowDown size={14} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                </Group>
              </Card>
            ))}
            <Menu withinPortal>
              <Menu.Target>
                <Button variant="light" leftSection={<IconPlus size={14} />}>
                  Add widget to stack
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                {stackCatalog.map((entry) => {
                  const Icon = widgetCatalogIcons[entry.kind];
                  return (
                    <Menu.Item key={entry.kind} leftSection={<Icon size={14} />} onClick={() => stack.add(entry.kind)}>
                      {getWidgetName(entry.kind, t)}
                    </Menu.Item>
                  );
                })}
              </Menu.Dropdown>
            </Menu>
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="options">
          <StackOptionsForm stack={stack} />
        </Tabs.Panel>
      </Tabs>
    </Modal>
  );
};
