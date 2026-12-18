import { Box, Group, Stack, Text } from "@mantine/core";

import { clientApi } from "@homarr/api/client";
import { zoomCompensatedSize } from "@homarr/ui";

import { formatTemperatureFromCelsius } from "../common/temperature";
import { AnimatedWeatherIcon } from "../weather/animated-icon";
import { WeatherDescription } from "../weather/icon";

interface ClockWeatherSummaryProps {
  latitude: number;
  longitude: number;
  locationName: string;
  isFahrenheit: boolean;
  animateIcon: boolean;
  colorByDayNight: boolean;
  dayColor: string;
  nightColor: string;
  detailed: boolean;
}

export const ClockWeatherSummary = ({
  latitude,
  longitude,
  locationName,
  isFahrenheit,
  animateIcon,
  colorByDayNight,
  dayColor,
  nightColor,
  detailed,
}: ClockWeatherSummaryProps) => {
  const weatherQuery = clientApi.widget.weather.atLocation.useQuery({ latitude, longitude });
  const weather = weatherQuery.data;

  if (!weather) return null;

  const formatTemperature = (value: number | null | undefined) =>
    formatTemperatureFromCelsius(value, isFahrenheit, 0) ?? "—";
  const temperature = formatTemperature(weather.current.temperature);
  const today = weather.daily[0];

  const weatherColor = colorByDayNight
    ? `var(--mantine-color-${weather.current.isDay ? dayColor : nightColor}-5)`
    : undefined;

  return (
    <Stack gap={detailed ? 3 : 2} align={detailed ? "flex-start" : "center"}>
      {detailed ? (
        <Group gap={5} wrap="nowrap">
          <AnimatedWeatherIcon
            animated={animateIcon}
            code={weather.current.weatherCode}
            isDay={weather.current.isDay}
            style={{ ...zoomCompensatedSize(28), ...(weatherColor ? { color: weatherColor } : undefined) }}
          />
          <Text size="sm" fw={600} c={weatherColor}>
            {temperature}
          </Text>
          <WeatherDescription weatherOnly weatherCode={weather.current.weatherCode} />
        </Group>
      ) : (
        <Stack gap={1} align="center">
          <AnimatedWeatherIcon
            animated={animateIcon}
            code={weather.current.weatherCode}
            isDay={weather.current.isDay}
            style={{ ...zoomCompensatedSize(26), ...(weatherColor ? { color: weatherColor } : undefined) }}
          />
          <Text size="xs" c={weatherColor ?? "dimmed"}>
            {temperature}
          </Text>
        </Stack>
      )}
      {detailed && (
        <Box>
          <Text size="xs" fw={600} lineClamp={1}>
            {locationName}
          </Text>
          <Text size="xs" c="dimmed">
            {formatTemperature(today?.maxTemperature)} / {formatTemperature(today?.minTemperature)}
          </Text>
        </Box>
      )}
    </Stack>
  );
};
