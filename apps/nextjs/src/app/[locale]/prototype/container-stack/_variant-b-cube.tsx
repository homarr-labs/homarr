"use client";

// PROTOTYPE (throwaway) — Variant B: 3D cube. Widgets keep their natural layout and are scaled to fit; the cube turns between faces.
import { useRef, useState } from "react";
import type { CSSProperties } from "react";
import { ActionIcon, Box, Button, Card, Group, Menu, Popover, ScrollArea, Stack, Switch, Text } from "@mantine/core";
import { useElementSize } from "@mantine/hooks";
import {
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronUp,
  IconPencil,
  IconPlus,
  IconSettings,
  IconX,
} from "@tabler/icons-react";

import { getWidgetName } from "@homarr/definitions";
import { useI18n } from "@homarr/translation/client";
import { widgetCatalogIcons } from "@homarr/ui/widget-icons";

import type { StackApi } from "./_stack-model";
import { stackCatalog, stackKeyHandler, useStackGestures } from "./_stack-model";
import { StackOptionsForm } from "./_stack-options-form";
import { ScaledWidget } from "./_widget-slot";

import classes from "./prototype.module.css";

const FOOTER = 34;

export const VariantB = ({ stack, mockIntegrationId }: { stack: StackApi; mockIntegrationId: string | null }) => {
  const t = useI18n();
  const { ref: sizeRef, width, height } = useElementSize();
  const gestureRef = useStackGestures(stack, { wheel: true, swipe: true });
  const box = { width, height: Math.max(height - FOOTER, 0) };
  const maxScale = stack.options.scaleUpSmall ? 1.6 : 1;
  const current = stack.entries[stack.visibleIndex];
  const transition = stack.transition;
  const flat = stack.reducedMotion || stack.options.transition !== "roll";
  const [scales, setScales] = useState<Record<string, number>>({});
  const reporters = useRef(new Map<string, (scale: number) => void>());
  const reportScale = (id: string) => {
    const existing = reporters.current.get(id);
    if (existing) return existing;
    const reporter = (scale: number) =>
      setScales((current) => (current[id] === scale ? current : { ...current, [id]: scale }));
    reporters.current.set(id, reporter);
    return reporter;
  };

  const face = (entryIndex: number, placement: "front" | "next" | "prev") => {
    const entry = stack.entries[entryIndex];
    if (!entry) return null;
    const transform = {
      front: "rotateX(0deg) translateZ(var(--half))",
      next: "rotateX(-90deg) translateZ(var(--half))",
      prev: "rotateX(90deg) translateZ(var(--half))",
    }[placement];
    return (
      <Box
        key={`${entry.id}-${placement}`}
        className={classes.face}
        style={{ transform }}
        bg="var(--mantine-color-body)"
      >
        <ScaledWidget
          kind={entry.kind}
          box={box}
          mockIntegrationId={mockIntegrationId}
          maxScale={maxScale}
          onScale={reportScale(entry.id)}
        />
      </Box>
    );
  };

  const renderCube = () => {
    if (transition && !flat) {
      return (
        <div
          className={`${classes.cube} ${classes.anim} ${transition.direction === 1 ? classes.cubeNext : classes.cubePrev}`}
          onAnimationEnd={stack.finishTransition}
        >
          {face(transition.from, "front")}
          {face(transition.to, transition.direction === 1 ? "next" : "prev")}
        </div>
      );
    }
    if (transition && flat) {
      return (
        <>
          <Box className={`${classes.layer} ${classes.anim} ${classes.fadeOut}`}>
            <ScaledWidget
              kind={stack.entries[transition.from]?.kind ?? "clock"}
              box={box}
              mockIntegrationId={mockIntegrationId}
              maxScale={maxScale}
            />
          </Box>
          <Box className={`${classes.layer} ${classes.anim} ${classes.fadeIn}`} onAnimationEnd={stack.finishTransition}>
            <ScaledWidget
              kind={stack.entries[transition.to]?.kind ?? "clock"}
              box={box}
              mockIntegrationId={mockIntegrationId}
              maxScale={maxScale}
            />
          </Box>
        </>
      );
    }
    return <div className={classes.cube}>{face(stack.index, "front")}</div>;
  };

  return (
    <Card
      ref={sizeRef}
      p={0}
      radius="md"
      withBorder
      h="100%"
      data-proto-stack="b"
      onMouseEnter={() => stack.setHovered(true)}
      onMouseLeave={() => stack.setHovered(false)}
      style={{ overflow: "hidden" }}
    >
      {stack.editing ? (
        <Filmstrip stack={stack} mockIntegrationId={mockIntegrationId} height={box.height} />
      ) : (
        <Box
          ref={gestureRef}
          tabIndex={0}
          role="group"
          aria-roledescription="widget cube"
          aria-label={`Widget cube, face ${stack.visibleIndex + 1} of ${stack.entries.length}: ${current ? getWidgetName(current.kind, t) : ""}`}
          className={classes.stackFocus}
          onKeyDown={stackKeyHandler(stack)}
          onFocus={() => stack.setFocused(true)}
          onBlur={() => stack.setFocused(false)}
          pos="relative"
          w={box.width}
          h={box.height}
        >
          <div className={classes.cubeStage} style={{ "--half": `${box.height / 2}px` } as CSSProperties}>
            {renderCube()}
          </div>
        </Box>
      )}
      <Footer stack={stack} current={current?.kind} scale={scales[current?.id ?? ""] ?? 1} />
    </Card>
  );
};

const Footer = ({
  stack,
  current,
  scale,
}: {
  stack: StackApi;
  current?: keyof typeof widgetCatalogIcons;
  scale: number;
}) => {
  const t = useI18n();
  const Icon = current ? widgetCatalogIcons[current] : null;
  const animated = stack.deadline !== null && !stack.reducedMotion;
  return (
    <Box
      pos="absolute"
      bottom={0}
      left={0}
      right={0}
      h={FOOTER}
      style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
    >
      {stack.options.indicator === "bar" || animated ? (
        <Box pos="absolute" top={-1} left={0} right={0} h={2} style={{ overflow: "hidden" }}>
          {animated && (
            <span
              key={stack.deadline}
              className={classes.barFill}
              style={{ animationDuration: `${stack.options.intervalSeconds}s` }}
            />
          )}
        </Box>
      ) : null}
      <Group h="100%" px={6} gap={4} wrap="nowrap" justify="space-between">
        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
          {Icon && stack.options.showTitle && <Icon size={14} />}
          {stack.options.showTitle && current && (
            <Text size="xs" fw={600} truncate="end">
              {getWidgetName(current, t)}
            </Text>
          )}
          <Text size="10px" c="dimmed" style={{ flex: "none" }}>
            {Math.round(scale * 100)}%
          </Text>
        </Group>
        <Group gap={2} wrap="nowrap">
          {stack.editing ? (
            <Button size="compact-xs" leftSection={<IconCheck size={12} />} onClick={() => stack.setEditing(false)}>
              Done
            </Button>
          ) : (
            <>
              <ActionIcon size={24} variant="subtle" color="gray" aria-label="Previous face" onClick={stack.previous}>
                <IconChevronUp size={14} />
              </ActionIcon>
              {stack.options.indicator !== "none" && (
                <Text size="xs" fw={600} miw={30} ta="center">
                  {stack.visibleIndex + 1} / {stack.entries.length}
                </Text>
              )}
              <ActionIcon size={24} variant="subtle" color="gray" aria-label="Next face" onClick={() => stack.next()}>
                <IconChevronDown size={14} />
              </ActionIcon>
              <ActionIcon
                size={24}
                variant="subtle"
                color="gray"
                aria-label="Edit cube faces"
                onClick={() => stack.setEditing(true)}
              >
                <IconPencil size={14} />
              </ActionIcon>
            </>
          )}
          <Popover
            opened={stack.optionsOpen}
            onChange={stack.setOptionsOpen}
            width={300}
            position="top-end"
            withinPortal
            shadow="md"
          >
            <Popover.Target>
              <ActionIcon
                size={24}
                variant={stack.optionsOpen ? "light" : "subtle"}
                color="gray"
                aria-label="Cube options"
                onClick={() => stack.setOptionsOpen(!stack.optionsOpen)}
              >
                <IconSettings size={14} />
              </ActionIcon>
            </Popover.Target>
            <Popover.Dropdown>
              <ScrollArea.Autosize mah="60vh">
                <StackOptionsForm
                  stack={stack}
                  extra={
                    <Switch
                      label="Scale small widgets up"
                      description="Up to 160% so a clock fills the face"
                      checked={stack.options.scaleUpSmall}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        stack.setOptions((options) => ({ ...options, scaleUpSmall: checked }));
                      }}
                    />
                  }
                />
              </ScrollArea.Autosize>
            </Popover.Dropdown>
          </Popover>
        </Group>
      </Group>
    </Box>
  );
};

const Filmstrip = ({
  stack,
  mockIntegrationId,
  height,
}: {
  stack: StackApi;
  mockIntegrationId: string | null;
  height: number;
}) => {
  const t = useI18n();
  const tileHeight = Math.max(height - 56, 60);
  const tileWidth = Math.round(tileHeight * 1.2);
  return (
    <ScrollArea h={height} type="auto" offsetScrollbars>
      <Group gap="sm" p="sm" wrap="nowrap" align="stretch" h={height - 12}>
        {stack.entries.map((entry, entryIndex) => (
          <Stack key={entry.id} gap={4} style={{ flex: "none" }} w={tileWidth}>
            <Card withBorder p={0} radius="sm" h={tileHeight} pos="relative">
              <ScaledWidget
                kind={entry.kind}
                box={{ width: tileWidth - 2, height: tileHeight - 2 }}
                mockIntegrationId={mockIntegrationId}
              />
              <ActionIcon
                pos="absolute"
                top={4}
                right={4}
                size="sm"
                radius="xl"
                color="red"
                aria-label={`Remove ${getWidgetName(entry.kind, t)}`}
                disabled={stack.entries.length < 2}
                onClick={() => stack.remove(entry.id)}
              >
                <IconX size={12} />
              </ActionIcon>
            </Card>
            <Group gap={2} justify="space-between" wrap="nowrap">
              <ActionIcon
                size="sm"
                variant="default"
                aria-label="Move earlier"
                disabled={entryIndex === 0}
                onClick={() => stack.move(entry.id, -1)}
              >
                <IconChevronLeft size={12} />
              </ActionIcon>
              <Text size="xs" truncate="end">
                {entryIndex + 1}. {getWidgetName(entry.kind, t)}
              </Text>
              <ActionIcon
                size="sm"
                variant="default"
                aria-label="Move later"
                disabled={entryIndex === stack.entries.length - 1}
                onClick={() => stack.move(entry.id, 1)}
              >
                <IconChevronRight size={12} />
              </ActionIcon>
            </Group>
          </Stack>
        ))}
        <Menu withinPortal>
          <Menu.Target>
            <Button
              variant="default"
              h={tileHeight}
              w={Math.min(tileWidth, 110)}
              style={{ flex: "none", borderStyle: "dashed" }}
              aria-label="Add face"
            >
              <Stack gap={4} align="center">
                <IconPlus size={18} />
                <Text size="xs">Add face</Text>
              </Stack>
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
      </Group>
    </ScrollArea>
  );
};
