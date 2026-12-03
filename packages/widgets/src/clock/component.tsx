"use client";

import { Box, Center } from "@mantine/core";
import dayjs from "dayjs";
import advancedFormat from "dayjs/plugin/advancedFormat";

import type { WidgetComponentProps } from "../definition";
import { AdvancedClockView } from "./advanced-view";
import { clockTimeFormatShowsSeconds } from "./format";
import { CompactClock, getClockSize } from "./compact-clock";
import { useCurrentTime } from "./use-current-time";
import { ClockWeatherSummary } from "./weather-summary";
import { getResolvedLocalTimeZone, isTimeZoneSupported } from "./world-clock";

dayjs.extend(advancedFormat);

export default function ClockWidget({
  options,
  width,
  height,
  displayMode,
  displayScale = 1,
}: WidgetComponentProps<"clock">) {
  if (displayMode === "advanced") return <AdvancedClock options={options} />;
  const size = getClockSize(width, height, displayScale);
  const showWeatherCorner = options.showWeather && size !== "xs";

  return (
    <CompactClock options={options} size={size}>
      {showWeatherCorner && (
        <Box pos="absolute" top={2} left={4}>
          <ClockWeatherSummary
            latitude={options.weatherLocation.latitude}
            longitude={options.weatherLocation.longitude}
            locationName={options.weatherLocation.name}
            isFahrenheit={options.isWeatherFormatFahrenheit}
            animateIcon={options.animateWeatherIcon}
            colorByDayNight={options.colorWeatherByDayNight}
            dayColor={options.dayWeatherColor}
            nightColor={options.nightWeatherColor}
            detailed={false}
          />
        </Box>
      )}
    </CompactClock>
  );
}

const AdvancedClock = ({ options }: Pick<WidgetComponentProps<"clock">, "options">) => {
  const showSeconds = clockTimeFormatShowsSeconds(options.customTimeFormat);
  const time = useCurrentTime({ showSeconds });
  const requestedTimeZone = options.useCustomTimezone ? options.timezone : getResolvedLocalTimeZone();
  const primaryTimeZoneInvalid = !isTimeZoneSupported(requestedTimeZone);
  const primaryTimeZone = primaryTimeZoneInvalid ? "UTC" : requestedTimeZone;
  const zonedTime = time === null ? null : dayjs(time).tz(primaryTimeZone);

  if (time && zonedTime) {
    return (
      <AdvancedClockView
        now={time}
        options={options}
        primaryTime={zonedTime}
        primaryTimeZone={primaryTimeZone}
        primaryTimeZoneInvalid={primaryTimeZoneInvalid}
      />
    );
  }
  return <Center h="100%">--:--</Center>;
};
