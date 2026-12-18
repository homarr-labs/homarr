type TemperatureDecimals = 0 | 1 | 2;

export function toPreferredTemperature(celsius: number | null | undefined, fahrenheit: boolean) {
  if (typeof celsius !== "number" || !Number.isFinite(celsius)) return null;
  if (!fahrenheit) return celsius;
  const converted = celsius * 1.8 + 32;
  return Number.isFinite(converted) ? converted : null;
}

export function temperatureUnit(fahrenheit: boolean) {
  return fahrenheit ? "°F" : "°C";
}

export function formatTemperatureValue(value: number | null, decimals: TemperatureDecimals, unit = "") {
  if (value === null || !Number.isFinite(value)) return null;
  const formatted = value.toFixed(decimals);
  if (Number(formatted) === 0) return `${(0).toFixed(decimals)}${unit}`;
  return `${formatted}${unit}`;
}

export function formatTemperatureFromCelsius(
  celsius: number | null | undefined,
  fahrenheit: boolean,
  decimals: TemperatureDecimals,
  separator = "",
) {
  const value = toPreferredTemperature(celsius, fahrenheit);
  return formatTemperatureValue(value, decimals, separator + temperatureUnit(fahrenheit));
}
