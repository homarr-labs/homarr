export type CompactWeatherTier = "micro" | "compact" | "standard" | "roomy";

export interface CompactWeatherLayout {
  tier: CompactWeatherTier;
  forecastDays: number;
  showCity: boolean;
  showCondition: boolean;
  showHighLow: boolean;
  showSecondary: boolean;
}

const compactWeatherRowsHeight = 89;
const compactWeatherRowHeight = 24.5;
const compactWeatherForecastHeight = 63;
const roomyWeatherExtraPadding = 12;

const fitCompactWeatherRows = (
  layout: CompactWeatherLayout,
  displayedHeight: number,
  hasForecast: boolean,
  enabledRows: { city: boolean; secondary: boolean },
): CompactWeatherLayout => {
  let spareHeight = displayedHeight - compactWeatherRowsHeight;
  if (layout.tier === "roomy") spareHeight -= roomyWeatherExtraPadding;
  const fits = (rowHeight: number) => {
    if (spareHeight < rowHeight) return false;
    spareHeight -= rowHeight;
    return true;
  };
  const showForecast = layout.forecastDays > 0 && fits(compactWeatherForecastHeight);
  const showSecondary = layout.showSecondary && enabledRows.secondary && !hasForecast && fits(compactWeatherRowHeight);
  const showCity = layout.showCity && enabledRows.city && fits(compactWeatherRowHeight);
  return { ...layout, forecastDays: showForecast ? layout.forecastDays : 0, showCity, showSecondary };
};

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

  // The condition, temperature and high/low row need about 90 displayed pixels including padding.
  // Keep the logical breakpoints for larger layouts and their forecast capacity.
  if (tier === "micro" || height * displayScale < 90) {
    return {
      tier: "micro",
      forecastDays: 0,
      showCity: false,
      showCondition: false,
      showHighLow: false,
      showSecondary: false,
    };
  }

  const displayedHeight = height * displayScale;
  if (tier === "compact") {
    return fitCompactWeatherRows(
      {
        tier: "compact",
        forecastDays: hasForecast ? Math.min(configuredDays, Math.max(1, Math.floor(width / 92))) : 0,
        showCity: width >= 220,
        showCondition: true,
        showHighLow: true,
        showSecondary: false,
      },
      displayedHeight,
      hasForecast,
      enabledRows,
    );
  }

  const availableForecastWidth = Math.max(0, width - 24);
  return fitCompactWeatherRows(
    {
      tier,
      forecastDays: hasForecast ? Math.min(configuredDays, Math.max(1, Math.floor(availableForecastWidth / 64))) : 0,
      showCity: true,
      showCondition: true,
      showHighLow: true,
      showSecondary: true,
    },
    displayedHeight,
    hasForecast,
    enabledRows,
  );
};

export const getAdvancedWeatherLayout = (width: number, height: number) => ({
  chartHeight: height >= 520 ? 200 : 150,
  dailyColumns: width >= 700 ? 4 : width >= 480 ? 3 : width >= 320 ? 2 : 1,
  hourlyTickStep: width >= 520 ? 3 : 6,
  metricColumns: width >= 700 ? 3 : width >= 420 ? 2 : 1,
  showChartAxes: width >= 520,
});
