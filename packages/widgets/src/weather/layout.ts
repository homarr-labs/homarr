export type CompactWeatherTier = "micro" | "compact" | "standard" | "roomy";

export interface CompactWeatherLayout {
  tier: CompactWeatherTier;
  forecastDays: number;
  showCity: boolean;
  showCondition: boolean;
  showHighLow: boolean;
  showSecondary: boolean;
}

const compactWeatherMinHeight = 65;
const compactWeatherRowHeight = 25;
const compactWeatherForecastHeight = 64;

const compactWeatherBreakpoints = [
  { tier: "roomy", minWidth: 500, minHeight: 280 },
  { tier: "standard", minWidth: 280, minHeight: 140 },
  { tier: "compact", minWidth: 140, minHeight: compactWeatherMinHeight },
  { tier: "micro", minWidth: 0, minHeight: 0 },
] as const satisfies readonly { tier: CompactWeatherTier; minWidth: number; minHeight: number }[];

export const getCompactWeatherLayout = (
  width: number,
  height: number,
  hasForecast: boolean,
  configuredDays: number,
): CompactWeatherLayout => {
  const breakpoint = compactWeatherBreakpoints.find(
    ({ minHeight, minWidth }) => width >= minWidth && height >= minHeight,
  );
  const tier = breakpoint?.tier ?? "micro";

  if (tier === "micro") {
    return {
      tier: "micro",
      forecastDays: 0,
      showCity: false,
      showCondition: false,
      showHighLow: false,
      showSecondary: false,
    };
  }

  let fittingForecastDays = Math.floor(Math.max(0, width - 24) / 64);
  if (tier === "compact") fittingForecastDays = Math.floor(width / 92);
  const forecastDays = Math.min(configuredDays, Math.max(1, fittingForecastDays));

  if (tier === "roomy") {
    return {
      tier,
      forecastDays: hasForecast ? forecastDays : 0,
      showCity: true,
      showCondition: true,
      showHighLow: true,
      showSecondary: true,
    };
  }

  let spareHeight = height - compactWeatherMinHeight;
  const fits = (rowHeight: number) => {
    if (spareHeight < rowHeight) return false;
    spareHeight -= rowHeight;
    return true;
  };
  const showCondition = fits(compactWeatherRowHeight);
  const showForecast = hasForecast && fits(compactWeatherForecastHeight);
  const showSecondary = tier === "standard" && !hasForecast && fits(compactWeatherRowHeight);
  const showCity = (tier === "standard" || width >= 220) && fits(compactWeatherRowHeight);

  return {
    tier,
    forecastDays: showForecast ? forecastDays : 0,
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
