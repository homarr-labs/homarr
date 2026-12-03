"use client";

// PROTOTYPE (throwaway) — Variant D: segmented header + rolling body. Closest to tabs, but the body is a fixed box:
// widgets reflow to exactly that box and scroll inside it, with a fade cue when more content is below.
import { useEffect, useRef, useState } from "react";
import {
  ActionIcon,
  Box,
  Card,
  Group,
  Menu,
  Modal,
  SegmentedControl,
  Text,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { useElementSize, useMediaQuery } from "@mantine/hooks";
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconDots,
  IconPencil,
  IconPlus,
  IconSettings,
  IconX,
} from "@tabler/icons-react";

import { getWidgetName } from "@homarr/definitions";
import { useI18n } from "@homarr/translation/client";
import { widgetCatalogIcons } from "@homarr/ui/widget-icons";

import type { StackApi } from "./_stack-model";
import { stackCatalog } from "./_stack-model";
import { StackOptionsForm } from "./_stack-options-form";
import { WidgetSlot } from "./_widget-slot";

import classes from "./prototype.module.css";

const HEADER = 40;

export const VariantD = ({ stack, mockIntegrationId }: { stack: StackApi; mockIntegrationId: string | null }) => {
  const t = useI18n();
  const isMobile = useMediaQuery("(max-width: 600px)");
  const { ref: sizeRef, width, height } = useElementSize();
  const { ref: headerRef, height: measuredHeader } = useElementSize();
  const headerHeight = measuredHeader || HEADER;
  const body = { width: Math.max(width - 2, 0), height: Math.max(height - headerHeight - 2, 0) };
  const iconOnly = width / Math.max(stack.entries.length, 1) < 150;
  const transition = stack.transition;
  const fade = stack.reducedMotion || stack.options.transition === "fade";
  const animated = stack.deadline !== null && !stack.reducedMotion;

  const layerClass = (role: "in" | "out") => {
    if (!transition) return "";
    if (fade) return role === "in" ? classes.fadeIn : classes.fadeOut;
    if (transition.direction === 1) return role === "in" ? classes.slideInNext : classes.slideOutNext;
    return role === "in" ? classes.slideInPrev : classes.slideOutPrev;
  };

  const layer = (entryIndex: number, role: "in" | "out" | "idle") => {
    const entry = stack.entries[entryIndex];
    if (!entry) return null;
    return (
      <Box
        key={`${entry.id}-${role}`}
        className={`${classes.layer} ${role === "idle" ? "" : `${classes.anim} ${layerClass(role)}`}`}
        onAnimationEnd={role === "in" ? stack.finishTransition : undefined}
        aria-hidden={role === "out" || undefined}
        role="tabpanel"
      >
        <ScrollCue>
          <WidgetSlot kind={entry.kind} width={body.width} height={body.height} mockIntegrationId={mockIntegrationId} />
        </ScrollCue>
      </Box>
    );
  };

  return (
    <Card
      ref={sizeRef}
      withBorder
      p={0}
      radius="md"
      h="100%"
      data-proto-stack="d"
      onMouseEnter={() => stack.setHovered(true)}
      onMouseLeave={() => stack.setHovered(false)}
      style={{ overflow: "hidden" }}
    >
      <Group
        ref={headerRef}
        mih={HEADER}
        px={4}
        gap={4}
        wrap="nowrap"
        pos="relative"
        style={{ borderBottom: "1px solid var(--mantine-color-default-border)", flex: "none" }}
      >
        {stack.editing ? (
          <EditableSegments stack={stack} />
        ) : (
          <SegmentedControl
            size="xs"
            radius="md"
            style={{ flex: 1, minWidth: 0 }}
            className={classes.stackFocus}
            value={stack.entries[stack.visibleIndex]?.id ?? ""}
            onKeyDownCapture={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                stack.next();
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                stack.previous();
              }
            }}
            onFocus={() => stack.setFocused(true)}
            onBlur={() => stack.setFocused(false)}
            onChange={(id) => {
              const target = stack.entries.findIndex((entry) => entry.id === id);
              stack.goTo(target, target > stack.visibleIndex ? 1 : -1, "user");
            }}
            data={stack.entries.map((entry) => {
              const Icon = widgetCatalogIcons[entry.kind];
              const name = getWidgetName(entry.kind, t);
              return {
                value: entry.id,
                label: iconOnly ? (
                  <Tooltip label={name}>
                    <Group justify="center" aria-label={name}>
                      <Icon size={16} />
                    </Group>
                  </Tooltip>
                ) : (
                  <Group gap={6} wrap="nowrap" justify="center">
                    <Icon size={14} style={{ flex: "none" }} />
                    {stack.options.showTitle && <span>{name}</span>}
                  </Group>
                ),
              };
            })}
          />
        )}
        <SegmentMenu stack={stack} />
        {stack.options.indicator !== "none" && animated && (
          <Box pos="absolute" left={0} right={0} bottom={-1} h={2} style={{ overflow: "hidden" }}>
            <span
              key={stack.deadline}
              className={classes.barFill}
              style={{ animationDuration: `${stack.options.intervalSeconds}s` }}
            />
          </Box>
        )}
      </Group>
      <div className={classes.segmentStage} data-proto-body>
        {transition ? (
          <>
            {layer(transition.from, "out")}
            {layer(transition.to, "in")}
          </>
        ) : (
          layer(stack.index, "idle")
        )}
      </div>
      <Modal
        opened={stack.optionsOpen}
        onClose={() => stack.setOptionsOpen(false)}
        title="Container options"
        fullScreen={isMobile}
      >
        <StackOptionsForm stack={stack} />
      </Modal>
    </Card>
  );
};

const ScrollCue = ({ children }: { children: React.ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const scroller = ref.current?.querySelector<HTMLElement>("[data-proto-widget]");
    if (!scroller) return;
    const update = () => setMore(scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    scroller.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", update);
    };
  }, []);
  return (
    <Box ref={ref} pos="relative" h="100%">
      {children}
      {more && <div className={classes.scrollHint} data-proto-scroll-hint />}
    </Box>
  );
};

const SegmentMenu = ({ stack }: { stack: StackApi }) => {
  if (stack.editing)
    return (
      <Tooltip label="Done">
        <ActionIcon size="md" aria-label="Done editing" onClick={() => stack.setEditing(false)}>
          <IconCheck size={14} />
        </ActionIcon>
      </Tooltip>
    );
  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <ActionIcon size="md" variant="subtle" color="gray" aria-label="Container menu">
          <IconDots size={14} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => stack.setEditing(true)}>
          Edit widgets
        </Menu.Item>
        <Menu.Item leftSection={<IconSettings size={14} />} onClick={() => stack.setOptionsOpen(true)}>
          Container options
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
};

const EditableSegments = ({ stack }: { stack: StackApi }) => {
  const t = useI18n();
  return (
    <Group gap={4} wrap="wrap" style={{ flex: 1, minWidth: 0 }} py={4}>
      {stack.entries.map((entry, entryIndex) => {
        const Icon = widgetCatalogIcons[entry.kind];
        const active = entryIndex === stack.visibleIndex;
        return (
          <Group
            key={entry.id}
            gap={2}
            wrap="nowrap"
            px={4}
            h={30}
            style={{
              flex: "none",
              borderRadius: 8,
              border: `1px dashed var(--mantine-color-${active ? "blue-5" : "default-border"})`,
            }}
          >
            <ActionIcon
              size={18}
              variant="subtle"
              color="gray"
              aria-label="Move left"
              disabled={entryIndex === 0}
              onClick={() => stack.move(entry.id, -1)}
            >
              <IconChevronLeft size={12} />
            </ActionIcon>
            <UnstyledButton onClick={() => stack.goTo(entryIndex, entryIndex > stack.visibleIndex ? 1 : -1, "user")}>
              <Group gap={4} wrap="nowrap">
                <Icon size={14} />
                <Text size="xs">{getWidgetName(entry.kind, t)}</Text>
              </Group>
            </UnstyledButton>
            <ActionIcon
              size={18}
              variant="subtle"
              color="gray"
              aria-label="Move right"
              disabled={entryIndex === stack.entries.length - 1}
              onClick={() => stack.move(entry.id, 1)}
            >
              <IconChevronRight size={12} />
            </ActionIcon>
            <ActionIcon
              size={18}
              variant="subtle"
              color="red"
              aria-label={`Remove ${getWidgetName(entry.kind, t)}`}
              disabled={stack.entries.length < 2}
              onClick={() => stack.remove(entry.id)}
            >
              <IconX size={12} />
            </ActionIcon>
          </Group>
        );
      })}
      <Menu withinPortal>
        <Menu.Target>
          <ActionIcon
            size={30}
            variant="default"
            aria-label="Add widget"
            style={{ flex: "none", borderStyle: "dashed" }}
          >
            <IconPlus size={14} />
          </ActionIcon>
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
  );
};
