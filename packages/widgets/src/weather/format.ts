import type { RouterOutputs } from "@homarr/api";
import { formatDuration, metricToImperial } from "@homarr/common";

import { formatLocalizedDate, formatLocalizedTime } from "../common/locale";
import { formatTemperatureFromCelsius, toPreferredTemperature } from "../common/temperature";

export type WeatherData = NonNullable<RouterOutputs["widget"]["weather"]["atLocation"]>;
export type DailyWeatherData = WeatherData["daily"][number];

export const weatherTemperatureDecimals = (disableTemperatureDecimals: boolean) => (disableTemperatureDecimals ? 0 : 1);

export const getPreferredUnit = (
  value: number | null | undefined,
  isFahrenheit = false,
  disableTemperatureDecimals = false,
): string =>
  formatTemperatureFromCelsius(value, isFahrenheit, weatherTemperatureDecimals(disableTemperatureDecimals)) ?? "?";

export const getPreferredWindSpeed = (value: number | null | undefined, useImperialSpeed = false): string => {
  if (value === null || value === undefined) return "?";
  return (useImperialSpeed ? metricToImperial(value) : value).toFixed(1);
};

export const getPreferredTime = (value: string | null | undefined, locale = "en-US", timeZone?: string): string => {
  if (!value) return "?";
  return formatLocalizedTime(value, locale, { timeZone });
};

export const getPreferredDate = (value: string, locale: string, options: Intl.DateTimeFormatOptions): string =>
  formatLocalizedDate(value, locale, options);

export const getPreferredDaylightDuration = (value: number | null | undefined): string => {
  if (value === null || value === undefined) return "?";
  return formatDuration(value * 1000);
};

export interface HourlyChartRow {
  observedAt: string;
  temperature: number | null;
  apparentTemperature: number | null;
  precipitationProbability: number | null;
  precipitation: number | null;
  weatherCode: number | null;
  relativeHumidity: number | null;
  windSpeed: number | null;
  windGusts: number | null;
}

export const getHourlyChartData = (weather: WeatherData, isFahrenheit: boolean): HourlyChartRow[] =>
  weather.hourly.map((hour) => ({
    ...hour,
    temperature: toPreferredTemperature(hour.temperature, isFahrenheit),
    apparentTemperature: toPreferredTemperature(hour.apparentTemperature, isFahrenheit),
  }));
