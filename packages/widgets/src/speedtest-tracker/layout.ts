/**
 * - tile: about one grid cell; the speeds and ping as three short lines
 * - strip: wide and short; one row of values, with the speed history beside them when there is room
 * - column: narrow and tall; one value per row with the history below
 * - board: the values as cards with the history, averages and ping history below, as far as the height allows
 */
export type SpeedtestLayoutKind = "tile" | "strip" | "column" | "board";

export interface SpeedtestLayoutInput {
  width: number;
  height: number;
  showLatestResult: boolean;
  showStats: boolean;
  showRecentResults: boolean;
  showPingGraph: boolean;
  hasLatestResult: boolean;
  hasStats: boolean;
  hasHistory: boolean;
  /** A line naming the sources sits above the content when more than one integration is selected. */
  hasSourceLine: boolean;
}

export interface SpeedtestLayout {
  kind: SpeedtestLayoutKind;
  /** Which values the main section shows; the averages take its place when the latest result is turned off. */
  values: "latest" | "averages" | null;
  showChart: boolean;
  /** The averages as their own section below the latest values. */
  showAverages: boolean;
  showPingChart: boolean;
  /** Whether the values have room for their labels. */
  showLabels: boolean;
  /** How many columns the value list of the column layout uses. */
  valueColumns: 1 | 2;
  /** Smaller values for widgets of about one grid cell, or a strip too narrow for an icon beside each value. */
  dense: boolean;
}

const TILE_WIDTH = 170;
// Below this a row of four values truncates, so short widgets stack them instead
const TILE_SHORT_WIDTH = 320;
const TILE_LABEL_WIDTH = 200;
const STRIP_HEIGHT = 150;
// Below this the value cards of the board layout truncate a speed like "2.3 Gb/s"
const COLUMN_WIDTH = 360;
const COLUMN_TWO_UP_WIDTH = 280;
const DENSE_WIDTH = 140;
const STRIP_CHART_WIDTH = 520;
const STRIP_LABEL_HEIGHT = 96;
// Four values with an icon beside each need about 100px apiece for speeds like "943.2 Mb/s"
const STRIP_DENSE_WIDTH = 450;
const COLUMN_LABEL_WIDTH = 200;

// Approximate heights at a board scale of 1, used to decide which sections fit
const PADDING = 20;
const GAP = 10;
const SOURCE_LINE = 18;
const SECTION_LABEL = 18;
const BOARD_VALUES = 64;
const COLUMN_ROW = 24;
const CHART_MIN = 64;
const PING_CHART_MIN = 48;
const BOARD_AVERAGES = SECTION_LABEL + 44;

export const getSpeedtestLayout = (input: SpeedtestLayoutInput): SpeedtestLayout => {
  const { width, height } = input;
  const values =
    input.showLatestResult && input.hasLatestResult ? "latest" : input.showStats && input.hasStats ? "averages" : null;
  const chartAvailable = input.showRecentResults && input.hasHistory;
  const averagesAvailable = values === "latest" && input.showStats && input.hasStats;

  const kind: SpeedtestLayoutKind =
    width < TILE_WIDTH || (width < TILE_SHORT_WIDTH && height < STRIP_HEIGHT)
      ? "tile"
      : height < STRIP_HEIGHT
        ? "strip"
        : width < COLUMN_WIDTH
          ? "column"
          : "board";

  if (kind === "tile") {
    return {
      kind,
      values,
      // Without values the tile still shows the speed history rather than nothing
      showChart: values === null && chartAvailable,
      showAverages: false,
      showPingChart: false,
      showLabels: width >= TILE_LABEL_WIDTH,
      valueColumns: 1,
      dense: width < DENSE_WIDTH,
    };
  }

  if (kind === "strip") {
    return {
      kind,
      values,
      showChart: chartAvailable && (values === null || width >= STRIP_CHART_WIDTH),
      showAverages: false,
      showPingChart: false,
      showLabels: height >= STRIP_LABEL_HEIGHT,
      valueColumns: 1,
      dense: width < STRIP_DENSE_WIDTH,
    };
  }

  const valueColumns = kind === "column" && width >= COLUMN_TWO_UP_WIDTH ? 2 : 1;
  const columnRows = (count: number) => COLUMN_ROW * Math.ceil(count / valueColumns);

  let remaining = height - PADDING - (input.hasSourceLine ? SOURCE_LINE + GAP : 0);
  if (values !== null) {
    remaining -= SECTION_LABEL + (kind === "board" ? BOARD_VALUES : columnRows(4));
  }
  const fits = (sectionHeight: number) => remaining >= (values === null ? 0 : GAP) + sectionHeight;
  const take = (sectionHeight: number) => {
    remaining -= GAP + sectionHeight;
    return true;
  };

  const showChart = chartAvailable && fits(SECTION_LABEL + CHART_MIN) && take(SECTION_LABEL + CHART_MIN);
  const averagesHeight = kind === "board" ? BOARD_AVERAGES : SECTION_LABEL + columnRows(3);
  const showAverages = averagesAvailable && fits(averagesHeight) && take(averagesHeight);
  const showPingChart =
    showChart && input.showPingGraph && fits(SECTION_LABEL + PING_CHART_MIN) && take(SECTION_LABEL + PING_CHART_MIN);

  return {
    kind,
    values,
    showChart,
    showAverages,
    showPingChart,
    // Two values side by side leave no room for labels once a speed reads like "943.2 Mb/s"
    showLabels: kind === "board" || (valueColumns === 1 && width >= COLUMN_LABEL_WIDTH),
    valueColumns,
    dense: false,
  };
};
