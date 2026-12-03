"use client";

import { createElement } from "react";
import type { PropsWithChildren } from "react";
import { Box, Stack, Text, Title } from "@mantine/core";
import dayjs from "dayjs";
import advancedFormat from "dayjs/plugin/advancedFormat";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";

import classes from "./compact-clock.module.css";
import { clockDisplayDefaults, clockTimeFormatShowsSeconds, resolveClockTimeFormat } from "./format";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(advancedFormat);

const elementName = "homarr-clock-value";

// Render browser-local time independently of board hydration. Each value owns
// its text, so replacing a heading when its card resizes also reconnects its clock.
if (typeof customElements !== "undefined" && !customElements.get(elementName)) {
  class ClockValueElement extends HTMLElement {
    static observedAttributes = ["data-format", "data-time-zone"];
    static nearViewport =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                const element = entry.target as ClockValueElement;
                element.visible = entry.isIntersecting;
                if (element.visible) element.refresh();
                else window.clearTimeout(element.timer);
              }
            },
            { rootMargin: "200px" },
          );

    private visible = true;
    private timer?: number;
    private queued = false;

    connectedCallback() {
      ClockValueElement.nearViewport?.observe(this);
      this.queueRefresh();
    }
    disconnectedCallback() {
      ClockValueElement.nearViewport?.unobserve(this);
      window.clearTimeout(this.timer);
    }
    attributeChangedCallback() {
      if (this.isConnected) this.queueRefresh();
    }
    private queueRefresh() {
      if (this.queued) return;
      this.queued = true;
      queueMicrotask(() => {
        this.queued = false;
        this.refresh();
      });
    }
    private refresh() {
      window.clearTimeout(this.timer);
      if (!this.isConnected || !this.visible) return;
      const now = Date.now();
      const zone = this.dataset.timeZone;
      let value = dayjs(now);
      if (zone) {
        try {
          value = value.tz(zone);
        } catch {
          value = value.utc();
        }
      }
      const format = this.dataset.format || clockDisplayDefaults.customTimeFormat;
      const text = value.format(format);
      if (this.textContent !== text) this.textContent = text;
      if (this.parentElement instanceof HTMLTimeElement) this.parentElement.dateTime = value.toISOString();
      let period = 60_000;
      if (clockTimeFormatShowsSeconds(format)) period = 1_000;
      this.timer = window.setTimeout(() => this.refresh(), period - (now % period));
    }
  }
  customElements.define(elementName, ClockValueElement);
}

const clockValue = (format: string, zone: string | undefined, placeholder?: string) =>
  createElement(elementName, {
    className: classes.value,
    "data-format": format,
    "data-time-zone": zone,
    "data-placeholder": placeholder,
    suppressHydrationWarning: true,
  });

export const getClockSize = (width: number, height: number, displayScale: number) => {
  const axis = Math.min(width, height * 1.5) * displayScale;
  if (axis < 128) return "xs";
  if (axis < 196) return "sm";
  return "md";
};

interface CompactClockProps {
  options: Record<string, unknown>;
  size: ReturnType<typeof getClockSize>;
}

export const CompactClock = ({ options, size, children }: PropsWithChildren<CompactClockProps>) => {
  const savedFormat = options.customTimeFormat;
  const timeFormat = resolveClockTimeFormat(
    typeof savedFormat === "string" ? savedFormat : clockDisplayDefaults.customTimeFormat,
    options.is24HourFormat !== false,
  );
  let dateFormat: string | undefined;
  if (options.showDate !== false) {
    dateFormat = typeof options.dateFormat === "string" ? options.dateFormat : clockDisplayDefaults.dateFormat;
  }
  let zone: string | undefined;
  if (options.useCustomTimezone === true) {
    zone = typeof options.timezone === "string" ? options.timezone : clockDisplayDefaults.timezone;
  }
  let order: 2 | 4 | 6 = 2;
  if (size === "xs") order = 6;
  if (size === "sm") order = 4;

  return (
    <Box className="clock-widget-container" h="100%" pos="relative">
      {children}
      <Stack className="clock-text-stack" h="100%" align="center" justify="safe center" gap={size}>
        {options.customTitleToggle === true && typeof options.customTitle === "string" && (
          <Text className="clock-customTitle-text" size={size} ta="center">
            {options.customTitle}
          </Text>
        )}
        <Title className="clock-time-text" fw={700} order={order} lh="1">
          <time suppressHydrationWarning>{clockValue(timeFormat, zone, "--:--")}</time>
        </Title>
        {dateFormat && (
          <Text className="clock-date-text" size={size} lineClamp={1}>
            {clockValue(dateFormat, zone)}
          </Text>
        )}
      </Stack>
    </Box>
  );
};
