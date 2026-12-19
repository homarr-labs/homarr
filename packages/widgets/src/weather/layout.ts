export type CompactWeatherTier = "micro" | "compact" | "standard" | "roomy";

export interface CompactWeatherLayout {
  tier: CompactWeatherTier;
  forecastDays: number;
  showCity: boolean;
  showCondition: boolean;
  showHighLow: boolean;
  showSecondary: boolean;
}

const compactWeatherMinWidth = 140;
const compactWeatherMinHeight = 65;
const compactWeatherRowHeight = 24.5;
const compactWeatherForecastHeight = 63;
const forecastDayWidth = 45;
const roomyWeatherExtraPadding = 12;

const compactWeatherBreakpoints = [
  { tier: "roomy", minWidth: 500, minHeight: 280 },
  { tier: "standard", minWidth: 280, minHeight: 180 },
  { tier: "compact", minWidth: 160, minHeight: 120 },
  { tier: "micro", minWidth: 0, minHeight: 0 },
] as const satisfies readonly { tier: CompactWeatherTier; minWidth: number; minHeight: number }[];

export const getCompactWeatherLayout = (
  width: number,
  height: number,
  hasForecast: boolean,
  configuredDays: number,
  displayScale = 1,
  enabledRows = { city: true, secondary: true },
): CompactWeatherLayout => {
  const breakpoint = compactWeatherBreakpoints.find(
    ({ minHeight, minWidth }) => width >= minWidth && height >= minHeight,
  );
  const tier = breakpoint?.tier ?? "micro";
  const displayWidth = width * displayScale;
  const extraPadding = tier === "roomy" ? roomyWeatherExtraPadding : 0;
  let spareHeight = height * displayScale - compactWeatherMinHeight - extraPadding;

  if (tier === "micro" || spareHeight < 0 || displayWidth < compactWeatherMinWidth) {
    return {
      tier: "micro",
      forecastDays: 0,
      showCity: false,
      showCondition: false,
      showHighLow: false,
      showSecondary: false,
    };
  }

  const reserveRow = (rowHeight: number) => {
    if (spareHeight < rowHeight) return false;
    spareHeight -= rowHeight;
    return true;
  };
  let fittingForecastDays = Math.floor(Math.max(0, width - 24) / 64);
  if (tier === "compact") fittingForecastDays = Math.floor(width / 92);
  const visibleDays = Math.floor((displayWidth - 8 - extraPadding) / forecastDayWidth);
  const showForecast = hasForecast && reserveRow(compactWeatherForecastHeight);
  const showCondition = reserveRow(compactWeatherRowHeight);
  const showSecondary =
    tier !== "compact" && enabledRows.secondary && !hasForecast && reserveRow(compactWeatherRowHeight);
  const showCity = (tier !== "compact" || width >= 220) && enabledRows.city && reserveRow(compactWeatherRowHeight);

  return {
    tier,
    forecastDays: showForecast ? Math.min(configuredDays, fittingForecastDays, visibleDays) : 0,
    showCity,
    showCondition,
    showHighLow: true,
    showSecondary,
  };
};

export const getAdvancedWeatherLayout = (width: number, height: number) => ({
  chartHeight: height >= 520 ? 200 : 150,
  dailyColumns: width >= 700 ? 4 : width >= 480 ? 3 : width >= 320 ? 2 : 1,
  hourlyTickStep: width >= 520 ? 3 : 6,
  metricColumns: width >= 700 ? 3 : width >= 420 ? 2 : 1,
  showChartAxes: width >= 520,
});
