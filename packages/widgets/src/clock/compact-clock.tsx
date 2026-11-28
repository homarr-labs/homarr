"use client";

import { createElement } from "react";
import type { PropsWithChildren } from "react";
import { Box, Stack, Text, Title } from "@mantine/core";
import dayjs from "dayjs";
import advancedFormat from "dayjs/plugin/advancedFormat";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";

import { clockDisplayDefaults, clockTimeFormatShowsSeconds, resolveClockTimeFormat } from "./format";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(advancedFormat);

const elementName = "homarr-clock-face";

// A compact clock is readable as soon as its HTML and this module arrive.
// The browser owns local time and the tick deadline, including while React is
// hydrating the surrounding board. The advanced view has its own React clock.
if (typeof customElements !== "undefined" && !customElements.get(elementName)) {
  customElements.define(
    elementName,
    class extends HTMLElement {
      static observedAttributes = ["data-time-format", "data-date-format", "data-time-zone"];
      private timer?: number;

      connectedCallback() {
        queueMicrotask(() => this.updateTime());
      }

      attributeChangedCallback() {
        if (this.isConnected) this.connectedCallback();
      }

      disconnectedCallback() {
        window.clearTimeout(this.timer);
      }

      private updateTime() {
        window.clearTimeout(this.timer);
        if (!this.isConnected) return;
        const time = this.querySelector("time");
        if (!time) return;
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
        const format = this.dataset.timeFormat || clockDisplayDefaults.customTimeFormat;
        time.dateTime = value.toISOString();
        time.textContent = value.format(format);
        const date = this.querySelector(".clock-date-text");
        if (date && this.dataset.dateFormat) date.textContent = value.format(this.dataset.dateFormat);
        let period = 60_000;
        if (clockTimeFormatShowsSeconds(format)) period = 1_000;
        this.timer = window.setTimeout(() => this.updateTime(), period - (now % period));
      }
    },
  );
}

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
      {createElement(
        elementName,
        {
          "data-time-format": timeFormat,
          "data-time-zone": zone,
          "data-date-format": dateFormat,
          style: { display: "contents" },
        },
        <Stack className="clock-text-stack" h="100%" align="center" justify="safe center" gap={size}>
          {options.customTitleToggle === true && typeof options.customTitle === "string" && (
            <Text className="clock-customTitle-text" size={size} ta="center">
              {options.customTitle}
            </Text>
          )}
          <Title className="clock-time-text" fw={700} order={order} lh="1">
            <time suppressHydrationWarning>--:--</time>
          </Title>
          {dateFormat && (
            <Text className="clock-date-text" size={size} lineClamp={1} suppressHydrationWarning>
              {" "}
            </Text>
          )}
        </Stack>,
      )}
    </Box>
  );
};
