"use client";

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, SyntheticEvent } from "react";
import { ActionIcon, Box, Group, Modal, Popover, ScrollArea, Slider, Text } from "@mantine/core";
import { useInterval } from "@mantine/hooks";
import {
  IconAirConditioning,
  IconAlertTriangle,
  IconArrowBackUp,
  IconBattery1,
  IconBuildingEstate,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconCloud,
  IconCloudFog,
  IconCloudRain,
  IconCloudSnow,
  IconCloudStorm,
  IconDroplet,
  IconFlame,
  IconHome,
  IconLoader2,
  IconLock,
  IconLockOpen,
  IconLockPassword,
  IconMinus,
  IconMoon,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerSkipBack,
  IconPlayerSkipForward,
  IconPlayerStop,
  IconPlus,
  IconPower,
  IconRefresh,
  IconShieldCheck,
  IconShieldOff,
  IconSnowflake,
  IconSun,
  IconVolume,
  IconVolumeOff,
  IconWind,
} from "@tabler/icons-react";

import { useI18n } from "@homarr/translation/client";
import type { TablerIcon } from "@homarr/ui";
import {
  getClimateTemperatureMode,
  getLightCapabilities,
  getSmartHomeMediaPosition,
  supportsSmartHomeAction,
} from "@homarr/integrations/types";

import {
  formatEntityState,
  formatOption,
  formatNumber,
  formatRelativeTime,
  getForecastMessage,
  getPrimaryAction,
  requiresConfirmation,
  stepNumber,
} from "../semantics";
import { useCameraLive } from "../camera-live";
import { useSmartHomeIntegrationId } from "../live";
import { MEDIA_DETAILS_BUTTON_SIZE, MediaActions, MediaDetailsTrigger } from "../media-actions";
import { SmartHomeInteractionProvider, useSmartHomeEntity, useSmartHomeInteractionBlock } from "../store";
import type { HaAction, HaDomain, HaEntity } from "../types";
import { Dial, HoldButton, KeyButton, PillSlider, RoundButton } from "./controls";
import { EntityHistoryGraph } from "./history-graph";
import {
  entityNeedsCode,
  gateNotice,
  getClimateReadout,
  getTargetRange,
  isGateBlocked,
  runCodeGate,
} from "./capabilities";
import type { CodeGate } from "./capabilities";
import { CodePrompt } from "./code-prompt";
import { LightColorPresets } from "./color-controls";
import { DetailMeta, DetailPanel } from "./detail-panel";
import { DetailTrigger } from "./detail-trigger";
import { getHistoryValues } from "./history";
import {
  clamp,
  DetailContext,
  DetailProvider,
  getTier,
  Measured,
  TileEntityContext,
  useCodeGate,
  useDeviceControlDisabled,
  useEntityDetailOpener,
  useLoadableImage,
  useRunner,
  useShowsPart,
} from "./hooks";
import type { DetailApi } from "./hooks";
import classes from "./styles.module.css";
import { Head, Tile, useEntityTheme } from "./theme";
import type { EntityTheme } from "./theme";

export interface ControlProps {
  entity: HaEntity;
  width: number;
  height: number;
}

const conditionIcons: Record<string, TablerIcon> = {
  sunny: IconSun,
  "clear-night": IconMoon,
  partlycloudy: IconCloud,
  cloudy: IconCloud,
  rainy: IconCloudRain,
  pouring: IconCloudRain,
  snowy: IconCloudSnow,
  fog: IconCloudFog,
  lightning: IconCloudStorm,
  windy: IconWind,
};

const hvacIcons: Record<string, TablerIcon> = {
  off: IconPower,
  heat: IconFlame,
  cool: IconSnowflake,
  auto: IconRefresh,
  heat_cool: IconSun,
  dry: IconDroplet,
  fan_only: IconWind,
};

const formatClock = (seconds: number) => {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${rest}`;
  return `${minutes}:${rest}`;
};

interface SliderSpec {
  value: number | null;
  min?: number;
  max?: number;
  tapToToggle?: boolean;
  caption: string;
  zeroLabel: string;
  toAction: (value: number) => HaAction;
  tapAction: HaAction | null;
}

interface SliderControlProps extends ControlProps {
  spec: SliderSpec;
  theme: EntityTheme;
  extras?: (sideWidth: number, bodyHeight: number) => ReactNode;
}

export const TILE_PADDING = 12;
// Round button sizes (styles.module.css) and the gap of the big media transport row.
const transportButtons = {
  roomy: { side: 44, main: 72 },
  compact: { side: 40, main: 52 },
  tight: { side: 32, main: 52 },
} as const;
const TRANSPORT_GAP = 16;
const TRANSPORT_GAP_MIN = 6;
// The wide (one row) media tile: gaps of `.mediaRow` and `.transport`, the play and volume button sizes, and the
// least width that keeps a title and artist readable.
const WIDE_ROW_GAP = 12;
const WIDE_BUTTON_GAP = 6;
const WIDE_PLAY_SIZE = 52;
const WIDE_VOLUME_SIZE = 34;
const WIDE_TITLE_MIN = 96;
// Heights of the media tile's rows, to decide which optional rows fit.
const MEDIA_HEAD_HEIGHT = 58;
const MEDIA_ROW_GAP = 8;
const PROGRESS_ROW_HEIGHT = 22;
const MINI_TITLE_HEIGHT = 20;
const MINI_GAP = 6;
// Room around the mini player's buttons (`.mediaMini .transport`), so they can grow on hover and cast their shadow.
const MINI_TRANSPORT_PAD = 6;
const MINI_ART_MIN = 36;
const MINI_ART_MAX = 64;
const MINI_ART_MIN_WIDTH = 110;
const MINI_PROGRESS_MIN_WIDTH = 120;
const VOLUME_BESIDE_TITLE_MIN_WIDTH = 300;
// The cover-first layout: title and artist below the cover take this height.
const HERO_TITLE_HEIGHT = 40;
const HERO_ART_MIN = 120;
const HERO_ART_MAX = 300;
const PILL_GAP = 14;
const ROW_GAP = 12;
const HIT = 44;
const SLIDER_TRACK = 36;
const ROUND_SM = 40;
const BUTTON_GAP = 8;
const HEAD_HEIGHT = 48;
const WIDE_SLIDER_MIN_HEIGHT = TILE_PADDING * 2 + HEAD_HEIGHT + BUTTON_GAP + HIT;
const CLIMATE_FULL_MIN_HEIGHT = 168;
const CLIMATE_MODES_MIN_HEIGHT = 216;
const WIDE_STEPPER_MIN_HEIGHT = 128;
const WIDE_KEYPAD_MIN_HEIGHT = 112;
const WIDE_CHIPS_MIN_HEIGHT = 108;
const ROOMY_FULL_HEIGHT = 190;

const rowWidth = (count: number, size: number, gap: number) => count * size + Math.max(0, count - 1) * gap;

const sideWidthOf = (width: number) => {
  const inner = width - TILE_PADDING * 2;
  return inner - clamp(inner * 0.4, 64, 112) - PILL_GAP;
};

function SliderControl({ entity, width, height, spec, theme, extras }: SliderControlProps) {
  const { run, pending } = useRunner(entity);
  const [preview, setPreview] = useState<number | null>(null);
  const tier = getTier(width, height);
  const Icon = theme.Icon;
  const min = spec.min ?? 0;
  const max = spec.max ?? 100;
  const text = (shown: number) => {
    if (spec.value === null) return "—";
    if (shown === 0) return spec.zeroLabel;
    return `${shown}%`;
  };
  const tapAction = spec.tapAction;
  const tap = tapAction ? () => void run(tapAction) : undefined;
  const commit = (value: number) => void run(spec.toAction(value));
  const shownValue = preview ?? spec.value ?? min;
  const valueText = text(shownValue);
  const slider = {
    value: spec.value ?? min,
    min,
    max,
    label: `${entity.name} ${spec.caption.toLowerCase()}`,
    valueText: text,
    pending,
    disabled: theme.unavailable || spec.value === null || min >= max,
    onCommit: commit,
  };
  const toggle = (size: "sm" | "md") => (
    <RoundButton
      size={size}
      label={`Toggle ${entity.name}`}
      active={theme.active}
      pending={pending}
      onClick={tap}
      disabled={theme.unavailable || !tap}
    >
      <Icon size={18} stroke={1.8} />
    </RoundButton>
  );

  if (tier === "mini") {
    return (
      <Tile theme={theme} bare>
        <PillSlider
          {...slider}
          axis="vertical"
          onTap={spec.tapToToggle === false ? undefined : tap}
          className={classes.fillSlider}
          renderFooter={(shown) => (
            <span className={classes.miniText}>
              <span className={classes.name} title={entity.name}>
                {entity.name}
              </span>
              <span className={classes.state}>{text(shown)}</span>
            </span>
          )}
        >
          {() => (
            <div className={classes.miniOverlay}>
              <span className={classes.miniIcon} data-pending={pending}>
                <Icon size={18} stroke={1.8} />
              </span>
            </div>
          )}
        </PillSlider>
      </Tile>
    );
  }

  if (tier === "wide" && height < WIDE_SLIDER_MIN_HEIGHT) {
    return (
      <Tile theme={theme} className={classes.rowTile}>
        <Head name={entity.name} state={text(spec.value ?? min)} leading={toggle("md")} />
        <span
          className={classes.levelLine}
          style={{ width: `${spec.value === null || min >= max ? 0 : ((spec.value - min) / (max - min)) * 100}%` }}
          aria-hidden
        />
      </Tile>
    );
  }

  if (tier === "wide") {
    return (
      <Tile theme={theme}>
        <Head name={entity.name} state={text(shownValue)} leading={toggle("sm")} />
        <div className={classes.hSlider}>
          <PillSlider {...slider} axis="horizontal" track={SLIDER_TRACK} onPreview={setPreview} />
        </div>
      </Tile>
    );
  }

  return (
    <Tile theme={theme}>
      <Head
        name={entity.name}
        state={formatEntityState(entity)}
        trailing={
          <RoundButton
            size="sm"
            label={`Toggle ${entity.name}`}
            active={theme.active}
            pending={pending}
            onClick={tap}
            disabled={theme.unavailable || !tap}
          >
            <IconPower size={17} stroke={2} />
          </RoundButton>
        }
      />
      <div className={classes.fullBody}>
        <div className={classes.bigPill}>
          <PillSlider {...slider} axis="vertical" onPreview={setPreview}>
            {() => (
              <div className={classes.bigPillIcon}>
                <Icon size={26} stroke={1.6} />
              </div>
            )}
          </PillSlider>
        </div>
        <div className={classes.side}>
          <div className={classes.bigValue} style={{ fontSize: `clamp(16px, ${132 / valueText.length}cqi, 34px)` }}>
            {valueText}
          </div>
          <div className={classes.caption}>{spec.caption}</div>
          {extras?.(sideWidthOf(width), height - TILE_PADDING * 2 - HEAD_HEIGHT - 10)}
        </div>
      </div>
    </Tile>
  );
}

function LightControl(props: ControlProps) {
  const { entity } = props;
  const theme = useEntityTheme(entity);
  const attributes = entity.attributes;
  const on = entity.state === "on";
  const spec: SliderSpec = {
    value: on ? (attributes.brightness ?? 100) : 0,
    caption: "Brightness",
    zeroLabel: "Off",
    toAction: (value) => ({ type: "setBrightness", value }),
    tapAction: { type: "toggle" },
  };
  const extras = (sideWidth: number, bodyHeight: number) => {
    if (bodyHeight < 100 || sideWidth < 120) return null;
    return <LightColorPresets entity={entity} compact />;
  };
  return <SliderControl {...props} theme={theme} spec={spec} extras={extras} />;
}

function FanControl(props: ControlProps) {
  const { entity } = props;
  const theme = useEntityTheme(entity);
  const spec: SliderSpec = {
    value: entity.state === "on" ? (entity.attributes.percentage ?? null) : 0,
    caption: "Speed",
    zeroLabel: "Off",
    toAction: (value) => ({ type: "setFanPercentage", value }),
    tapAction: { type: "toggle" },
  };
  return <SliderControl {...props} theme={theme} spec={spec} />;
}

function HumidifierControl(props: ControlProps) {
  const { entity } = props;
  const theme = useEntityTheme(entity);
  const min = entity.attributes.minHumidity ?? 0;
  const max = entity.attributes.maxHumidity ?? 100;
  const target = entity.attributes.targetHumidity;
  let targetValue: number | null = null;
  if (target !== undefined && target >= min && target <= max) targetValue = target;
  const spec: SliderSpec = {
    value: targetValue,
    min,
    max,
    tapToToggle: false,
    caption: "Target humidity",
    zeroLabel: "0%",
    toAction: (value) => ({ type: "setHumidity", value }),
    tapAction: { type: "toggle" },
  };
  return <SliderControl {...props} theme={theme} spec={spec} />;
}

interface HoldControlProps extends ControlProps {
  action: HaAction;
  actionLabel: string;
  icon: TablerIcon;
  hint: string;
}

const withCodeNotice = (state: string, coded: boolean) => [state, coded && "code required"].filter(Boolean).join(" · ");

const holdHint = (gate: CodeGate, hold: boolean, hint: string, actionLabel: string) => {
  const verb = actionLabel.toLowerCase();
  const notice = gateNotice(gate, verb);
  if (notice) return notice;
  if (hold) return hint;
  return `Tap to ${verb}`;
};

const holdLabel = (gate: CodeGate, hold: boolean, actionLabel: string, name: string) => {
  const notice = gateNotice(gate, actionLabel.toLowerCase());
  if (notice) return `${actionLabel} ${name}: ${notice}`;
  if (hold) return `Hold to ${actionLabel} ${name}`;
  return `${actionLabel} ${name}`;
};

function HoldControl({ entity, width, height, action, actionLabel, icon: Icon, hint }: HoldControlProps) {
  const theme = useEntityTheme(entity);
  const { run, pending, done } = useRunner(entity);
  const tier = getTier(width, height);
  const hold = requiresConfirmation(entity, action);
  const battery = entity.attributes.batteryLevel;
  const lowBattery = battery !== undefined && battery < 20;
  const gate = useCodeGate(entity)(action);
  const coded = gate.kind !== "run";
  const state = withCodeNotice(formatEntityState(entity), coded && gate.kind !== "awaitingCode");
  const hintText = holdHint(gate, hold, hint, actionLabel);
  const GlyphIcon = coded ? IconLockPassword : Icon;
  const button = (size: number) => (
    <HoldButton
      label={holdLabel(gate, hold, actionLabel, entity.name)}
      hold={hold && !coded}
      size={size}
      active={theme.active}
      pending={pending}
      disabled={theme.unavailable || isGateBlocked(gate)}
      onConfirm={() => runCodeGate(gate, run)}
    >
      {done ? <IconCheck size={22} stroke={2.4} /> : <GlyphIcon size={22} stroke={1.7} />}
    </HoldButton>
  );

  if (tier === "mini") {
    return (
      <Tile theme={theme} className={`${classes.center} ${height < 96 ? classes.shortHold : ""}`}>
        {button(HIT)}
        <span className={classes.name} title={entity.name}>
          {entity.name}
        </span>
        {height >= 120 ? <span className={classes.state}>{state}</span> : null}
      </Tile>
    );
  }

  if (tier === "wide") {
    return (
      <Tile theme={theme} className={classes.rowTile}>
        {button(HIT)}
        <div className={classes.headText}>
          <span className={classes.name} title={entity.name}>
            {entity.name}
          </span>
          <span className={classes.state}>{state}</span>
          {lowBattery ? <BatteryChip level={battery} /> : null}
        </div>
        {theme.unavailable || width < 280 ? null : <span className={classes.hint}>{hintText}</span>}
      </Tile>
    );
  }

  return (
    <Tile theme={theme}>
      <Head name={entity.name} state={state} trailing={lowBattery ? <BatteryChip level={battery} /> : null} />
      <div className={classes.holdStage}>{button(HIT)}</div>
      <div className={classes.hintCenter}>{theme.unavailable ? "Unavailable" : hintText}</div>
    </Tile>
  );
}

function BatteryChip({ level }: { level: number }) {
  return (
    <span className={classes.batteryChip}>
      <IconBattery1 size={13} stroke={2} />
      {level}%
    </span>
  );
}

function LockControl(props: ControlProps) {
  const locked = props.entity.state === "locked";
  return (
    <HoldControl
      {...props}
      action={locked ? { type: "unlock" } : { type: "lock" }}
      actionLabel={locked ? "Unlock" : "Lock"}
      icon={locked ? IconLock : IconLockOpen}
      hint={locked ? "Hold to unlock" : "Tap to lock"}
    />
  );
}

function CoverButtonControl({ entity, width, height }: ControlProps) {
  const theme = useEntityTheme(entity);
  const { run, pending } = useRunner(entity);
  const tier = getTier(width, height);
  const actions = [
    { type: "open", label: "Open", Icon: IconChevronUp },
    { type: "stop", label: "Stop", Icon: IconPlayerStop },
    { type: "close", label: "Close", Icon: IconChevronDown },
  ] as const;
  const supported = actions.filter(({ type }) => supportsSmartHomeAction(entity, { type }));
  if (tier === "mini" || supported.length === 0) {
    if (entity.attributes.coverPositionUnknown) return <InfoControl entity={entity} width={width} height={height} />;
    return <ToggleControl entity={entity} width={width} height={height} />;
  }
  const controls = (
    <Group gap={BUTTON_GAP} wrap="nowrap" justify="center">
      {supported.map(({ type, label, Icon }) => (
        <RoundButton
          key={type}
          size="sm"
          label={`${label} ${entity.name}`}
          pending={pending}
          disabled={theme.unavailable}
          onClick={() => void run({ type })}
        >
          <Icon size={18} />
        </RoundButton>
      ))}
    </Group>
  );
  if (tier === "wide") {
    return (
      <Tile theme={theme} className={classes.rowTile}>
        <Head name={entity.name} state={formatEntityState(entity)} />
        {controls}
      </Tile>
    );
  }
  return (
    <Tile theme={theme}>
      <Head name={entity.name} state={formatEntityState(entity)} />
      <div className={classes.holdStage}>{controls}</div>
    </Tile>
  );
}

function CoverControl(props: ControlProps) {
  const { entity } = props;
  const { run } = useRunner(entity);
  const theme = useEntityTheme(entity);

  if (entity.deviceClass === "garage" && !entity.attributes.coverPositionUnknown) {
    const closed = entity.state === "closed";
    if (!supportsSmartHomeAction(entity, { type: closed ? "open" : "close" })) return <InfoControl {...props} />;
    return (
      <HoldControl
        {...props}
        action={closed ? { type: "open" } : { type: "close" }}
        actionLabel={closed ? "Open" : "Close"}
        icon={theme.Icon}
        hint={closed ? "Hold to open" : "Hold to close"}
      />
    );
  }

  if (!supportsSmartHomeAction(entity, { type: "setPosition", value: 0 })) return <CoverButtonControl {...props} />;

  const position = entity.attributes.position ?? null;
  const spec: SliderSpec = {
    value: position,
    caption: "Position",
    zeroLabel: "Closed",
    toAction: (value) => ({ type: "setPosition", value }),
    tapAction: getPrimaryAction(entity),
  };
  const extras = (sideWidth: number, bodyHeight: number) => {
    if (sideWidth < rowWidth(3, ROUND_SM, BUTTON_GAP) || bodyHeight < 110) return null;
    return (
      <div className={classes.coverButtons} role="group" aria-label={`${entity.name} position`}>
        <RoundButton
          size="sm"
          label={`Open ${entity.name}`}
          disabled={theme.unavailable || !supportsSmartHomeAction(entity, { type: "open" })}
          onClick={() => void run({ type: "open" })}
        >
          <IconChevronUp size={18} />
        </RoundButton>
        <RoundButton
          size="sm"
          label={`Stop ${entity.name}`}
          disabled={theme.unavailable || !supportsSmartHomeAction(entity, { type: "stop" })}
          onClick={() => void run({ type: "stop" })}
        >
          <IconPlayerStop size={16} />
        </RoundButton>
        <RoundButton
          size="sm"
          label={`Close ${entity.name}`}
          disabled={theme.unavailable || !supportsSmartHomeAction(entity, { type: "close" })}
          onClick={() => void run({ type: "close" })}
        >
          <IconChevronDown size={18} />
        </RoundButton>
      </div>
    );
  };
  return <SliderControl {...props} theme={theme} spec={spec} extras={extras} />;
}

function ToggleControl({ entity, width, height }: ControlProps) {
  const theme = useEntityTheme(entity);
  const { run, pending, done } = useRunner(entity);
  const tier = getTier(width, height);
  const action = getPrimaryAction(entity);
  const Icon = theme.Icon;
  const state = formatEntityState(entity);
  const trigger = action ? () => void run(action) : undefined;
  const glyph = (size: number) => (done ? <IconCheck size={size} stroke={2.4} /> : <Icon size={size} stroke={1.7} />);

  if (tier === "mini") {
    return (
      <Tile
        theme={theme}
        onClick={trigger}
        label={`${entity.name}, ${state}`}
        className={`${classes.center} ${classes.compactToggle}`}
      >
        <span className={classes.bigRound} data-active={theme.active} data-pending={pending}>
          {glyph(20)}
        </span>
        <span className={classes.name} title={entity.name}>
          {entity.name}
        </span>
        {height >= 104 ? <span className={classes.state}>{state}</span> : null}
      </Tile>
    );
  }

  if (tier === "wide") {
    return (
      <Tile theme={theme} className={classes.rowTile}>
        <RoundButton
          size="md"
          label={`${entity.name}, ${state}`}
          active={theme.active}
          pending={pending}
          disabled={theme.unavailable || !action}
          onClick={trigger}
        >
          {glyph(22)}
        </RoundButton>
        <div className={classes.headText}>
          <span className={classes.name} title={entity.name}>
            {entity.name}
          </span>
          <span className={classes.state}>{state}</span>
        </div>
      </Tile>
    );
  }

  return (
    <Tile theme={theme} className={classes.toggleTile}>
      <RoundButton
        size="md"
        label={`${entity.name}, ${state}`}
        active={theme.active}
        pending={pending}
        disabled={theme.unavailable || !action}
        onClick={trigger}
      >
        {glyph(22)}
      </RoundButton>
      <Head name={entity.name} state={state} />
    </Tile>
  );
}

function LaunchControl({ entity, width, height }: ControlProps) {
  return <ToggleControl entity={entity} width={width} height={height} />;
}

function ClimateControl({ entity, width, height }: ControlProps) {
  const theme = useEntityTheme(entity);
  const { run, pending } = useRunner(entity);
  const tier = getTier(width, height);
  const attributes = entity.attributes;
  const temperatureMode = getClimateTemperatureMode(entity);
  const range = temperatureMode === "range" ? getTargetRange(attributes) : null;
  const target = temperatureMode === "single" ? attributes.targetTemperature : undefined;
  const min = attributes.minTemperature ?? range?.low ?? target ?? 7;
  const max = attributes.maxTemperature ?? range?.high ?? target ?? 35;
  const unit = attributes.temperatureUnit ?? "°C";
  const step = attributes.temperatureStep ?? (unit === "°F" ? 1.0 : 0.5);
  const off = entity.state === "off" || theme.unavailable;
  const fixed = theme.unavailable || pending || (target === undefined && !range) || min >= max;
  const readout = getClimateReadout(entity);
  const state = formatEntityState(entity);
  const modes = attributes.hvacModes ?? [];
  const set = (value: number) => void run({ type: "setTemperature", value });
  const bump = (direction: number) => {
    if (fixed || target === undefined) return;
    set(clamp(Math.round((target + direction * step) * 100) / 100, min, max));
  };
  const actionLabel = attributes.hvacAction ? attributes.hvacAction.replace(/^\w/, (c) => c.toUpperCase()) : "";
  const showsPower = useShowsPart("power");
  const showsCurrent = useShowsPart("currentTemperature");
  const showsStepper = useShowsPart("stepper");
  const showsModes = useShowsPart("modes");
  const primary = getPrimaryAction(entity);
  const power = primary ? () => void run(primary) : undefined;
  const center = (size: number, shown: string) => (
    <>
      {size >= 104 ? <span className={classes.dialLabel}>{off ? "Off" : actionLabel}</span> : null}
      <span className={classes.dialTemp} style={{ fontSize: Math.max(13, size * Math.min(0.25, 1.15 / shown.length)) }}>
        {shown}
      </span>
      {showsCurrent && size >= 104 && attributes.currentTemperature !== undefined ? (
        <span className={classes.dialLabel}>Now {formatNumber(attributes.currentTemperature)}°</span>
      ) : null}
    </>
  );

  const dial = (size: number) => (
    <Dial
      value={target ?? null}
      range={range}
      emptyText={range ? `range ${readout}` : "no adjustable target reported in this mode"}
      min={min}
      max={max}
      step={step}
      current={showsCurrent ? attributes.currentTemperature : undefined}
      size={size}
      label={`${entity.name} target temperature`}
      pending={pending}
      muted={off}
      disabled={fixed}
      onCommit={set}
      onRangeCommit={(low, high) => void run({ type: "setTemperatureRange", low, high })}
    >
      {(shown, shownRange) => {
        if (shownRange) return center(size, `${formatNumber(shownRange.low)}–${formatNumber(shownRange.high)}°`);
        if (shown !== null) return center(size, `${formatNumber(shown)}°`);
        return center(size, readout);
      }}
    </Dial>
  );

  const compact = tier === "wide" || height < CLIMATE_FULL_MIN_HEIGHT;
  const sideWidth = rowWidth(2, ROUND_SM, BUTTON_GAP);
  const availableWidth = width - TILE_PADDING * 2 - ROW_GAP - sideWidth - 2;
  const stackedRange = range && compact && availableWidth < 120 && height >= HIT + 38;

  if (tier === "mini" || stackedRange) {
    return (
      <Tile theme={theme} className={classes.center}>
        {dial(clamp(Math.min(width - 20, height - 38), 44, 140))}
        <span className={classes.name} title={entity.name}>
          {entity.name}
        </span>
      </Tile>
    );
  }

  if (compact) {
    let size = Math.min(height - TILE_PADDING * 2, clamp(availableWidth, HIT, 120));
    if (range) size = Math.min(height - TILE_PADDING * 2, 120);
    return (
      <Tile theme={theme} className={classes.rowTile}>
        {dial(size)}
        <div className={classes.climateInfo}>
          <Head name={entity.name} state={state} />
          {showsStepper && !range && target !== undefined && height >= WIDE_STEPPER_MIN_HEIGHT ? (
            <div className={classes.stepper}>
              <RoundButton size="sm" label="Decrease temperature" disabled={fixed} onClick={() => bump(-1)}>
                <IconMinus size={16} />
              </RoundButton>
              <RoundButton size="sm" label="Increase temperature" disabled={fixed} onClick={() => bump(1)}>
                <IconPlus size={16} />
              </RoundButton>
            </div>
          ) : null}
        </div>
      </Tile>
    );
  }

  const showModes =
    showsModes &&
    modes.length > 1 &&
    height >= CLIMATE_MODES_MIN_HEIGHT &&
    width - TILE_PADDING * 2 >= rowWidth(modes.length, ROUND_SM, BUTTON_GAP);
  const chipsHeight = showModes ? ROUND_SM + BUTTON_GAP : 0;
  const available = height - TILE_PADDING * 2 - HEAD_HEIGHT - chipsHeight - BUTTON_GAP - 2;
  const flank = showsStepper && target !== undefined && width >= 184;
  const size = Math.max(40, Math.min(available, width - TILE_PADDING * 2 - 2 - Number(flank) * 80, 250));

  return (
    <Tile theme={theme}>
      <Head
        name={entity.name}
        state={state}
        trailing={
          showsPower ? (
            <RoundButton
              size="sm"
              label={`Toggle ${entity.name}`}
              active={!off}
              pending={pending}
              onClick={power}
              disabled={theme.unavailable || !primary || pending}
            >
              <IconPower size={17} stroke={2} />
            </RoundButton>
          ) : undefined
        }
      />
      <div className={classes.dialStage}>
        {flank ? (
          <RoundButton size="xs" label="Decrease temperature" disabled={fixed} onClick={() => bump(-1)}>
            <IconMinus size={16} />
          </RoundButton>
        ) : null}
        {dial(size)}
        {flank ? (
          <RoundButton size="xs" label="Increase temperature" disabled={fixed} onClick={() => bump(1)}>
            <IconPlus size={16} />
          </RoundButton>
        ) : null}
      </div>
      {showModes ? (
        <div className={classes.modeRow} role="group" aria-label={`${entity.name} HVAC mode`}>
          {modes.map((mode) => {
            const ModeIcon = hvacIcons[mode] ?? IconAirConditioning;
            return (
              <RoundButton
                key={mode}
                size="sm"
                label={`${mode.replace("_", " ")} mode`}
                active={entity.state === mode}
                disabled={theme.unavailable || pending}
                onClick={() => void run({ type: "setHvacMode", value: mode })}
              >
                <ModeIcon size={17} stroke={1.9} />
              </RoundButton>
            );
          })}
        </div>
      ) : null}
    </Tile>
  );
}

function MediaProgress({ entity }: { entity: HaEntity }) {
  const [now, setNow] = useState(0);
  const tick = useCallback(() => setNow(Date.now()), []);
  const { start, stop } = useInterval(tick, 1000);
  const duration = entity.attributes.mediaDuration ?? 0;
  const position = getSmartHomeMediaPosition(entity, now);
  const updatedAt = entity.attributes.mediaPositionUpdatedAt;
  const advancing = entity.state === "playing" && updatedAt !== undefined && position < duration;

  useEffect(() => {
    tick();
    if (advancing) start();
    return stop;
  }, [advancing, updatedAt, start, stop, tick]);

  const progress = duration > 0 ? clamp((position / duration) * 100, 0, 100) : 0;
  return (
    <div className={classes.progress}>
      <div className={classes.progressBar}>
        <div className={classes.progressFill} style={{ width: `${progress}%` }} />
      </div>
      <div className={classes.progressTimes}>
        <span>{formatClock(position)}</span>
        <span>{formatClock(duration)}</span>
      </div>
    </div>
  );
}

function MediaControl({ entity, width, height }: ControlProps) {
  const tMedia = useI18n("widget.smartHome-controls.device.media");
  const theme = useEntityTheme(entity);
  const { run, pending } = useRunner(entity);
  const openDetails = useEntityDetailOpener(entity.id);
  const detailsTrigger = openDetails && <MediaDetailsTrigger name={entity.name} onOpen={openDetails} />;
  const tier = getTier(width, height);
  const attributes = entity.attributes;
  const artwork = useLoadableImage(attributes.artworkUrl);
  const playing = entity.state === "playing";
  const idle = !(playing || entity.state === "paused");
  const volume = Math.round((attributes.volume ?? 0) * 100);
  const duration = attributes.mediaDuration ?? 0;
  const transportDisabled = theme.unavailable || entity.state === "off";
  const canPlayPause = supportsSmartHomeAction(entity, { type: "mediaPlayPause" });
  // Parts the layout element switched off are treated like ones the player does not have.
  const showsCover = useShowsPart("cover");
  const showsArtist = useShowsPart("artist");
  const showsProgress = useShowsPart("progress");
  const showsSkip = useShowsPart("skip");
  const showsVolume = useShowsPart("volume");
  const canPrevious = showsSkip && supportsSmartHomeAction(entity, { type: "mediaPrevious" });
  const canNext = showsSkip && supportsSmartHomeAction(entity, { type: "mediaNext" });
  const canSetVolume = showsVolume && supportsSmartHomeAction(entity, { type: "setVolume", value: 0 });
  const title = idle ? entity.name : (attributes.mediaTitle ?? entity.name);
  const subtitle = idle
    ? formatEntityState(entity)
    : showsArtist
      ? (attributes.mediaArtist ?? attributes.mediaSource ?? "")
      : "";
  const Icon = theme.Icon;
  const toggle = () => void run({ type: "mediaPlayPause" });
  const playGlyph = playing ? (
    <IconPlayerPause size={26} fill="currentColor" />
  ) : (
    <IconPlayerPlay size={26} fill="currentColor" />
  );

  // A control laid over the cover (the volume, where the title needs the row's width) appears on hover.
  const art = (size: number, overlay?: ReactNode, hero = false) => (
    <div className={classes.art} style={{ width: size, height: size }} data-playing={playing} data-hero={hero}>
      {artwork.src ? (
        <img src={artwork.src} alt="" className={classes.artImage} draggable={false} onError={artwork.onError} />
      ) : (
        <Icon size={size * 0.45} stroke={1.5} />
      )}
      {overlay ? <div className={classes.artOverlay}>{overlay}</div> : null}
    </div>
  );

  const volumeButton = (onCover: boolean) =>
    canSetVolume && attributes.volume !== undefined ? (
      <VolumeButton
        entity={entity}
        volume={volume}
        onCover={onCover}
        disabled={transportDisabled}
        onCommit={(value) => void run({ type: "setVolume", value: value / 100 })}
      />
    ) : null;

  if (tier === "mini") {
    // A narrow tile stacks what fits: cover beside title and artist (a now-playing row that costs no extra height),
    // with volume behind an icon there, and previous/next beside play when there is room.
    const miniWidth = width - TILE_PADDING * 2;
    const miniHeight = height - TILE_PADDING * 2;
    const miniMain = transportButtons.compact.main;
    // The button row with its room around it.
    const miniRow = miniMain + MINI_TRANSPORT_PAD * 2;
    const miniRowWidth =
      miniWidth - MINI_TRANSPORT_PAD * 2 - (openDetails ? MEDIA_DETAILS_BUTTON_SIZE + WIDE_BUTTON_GAP : 0);
    const miniPlay = !openDetails || miniRowWidth >= miniMain;
    // Only the skip buttons the player supports need room: play and one skip fit where two would not.
    const miniSkips = Number(canPrevious) + Number(canNext);
    const miniSide =
      miniRowWidth >= miniMain + miniSkips * (transportButtons.compact.side + TRANSPORT_GAP_MIN)
        ? "sm"
        : miniRowWidth >= miniMain + miniSkips * (transportButtons.tight.side + TRANSPORT_GAP_MIN)
          ? "xs"
          : null;
    // The cover needs its own height besides the playback row; a short tile drops it rather than clip the buttons.
    const miniArt = showsCover && miniWidth >= MINI_ART_MIN_WIDTH && miniHeight >= MINI_ART_MIN + MINI_GAP + miniRow;
    // The artist line goes before the play button would be cut off at the bottom.
    const miniSubtitle = !idle && subtitle !== "" && (miniArt || miniHeight >= MINI_ART_MIN + MINI_GAP + miniRow);
    const headHeight = miniArt || miniSubtitle ? MINI_ART_MIN : MINI_TITLE_HEIGHT;
    // Shorter still, only the buttons remain: a title cut in half helps no one.
    const miniHead = miniHeight >= MINI_TITLE_HEIGHT + MINI_GAP + miniRow;
    // The time bar takes a row when the player reports where it is and the tile has the height.
    const miniProgress =
      showsProgress &&
      duration > 0 &&
      attributes.mediaPosition !== undefined &&
      !idle &&
      // Elapsed and total time need room side by side; narrower, they would run into each other.
      miniWidth >= MINI_PROGRESS_MIN_WIDTH &&
      miniHeight >= headHeight + MINI_GAP + PROGRESS_ROW_HEIGHT + MINI_GAP + miniRow;
    // Spare height grows the cover, up to a size that still leaves room for the title beside it.
    const spare = miniHeight - (miniRow + MINI_GAP + (miniProgress ? PROGRESS_ROW_HEIGHT + MINI_GAP : 0));
    const miniArtSize = Math.max(MINI_ART_MIN, Math.min(spare, MINI_ART_MAX, Math.floor(miniWidth * 0.4)));
    const skipIcon = miniSide === "xs" ? 15 : 17;
    return (
      <Tile theme={theme} className={classes.mediaTile}>
        <div className={classes.mediaMini}>
          {miniHead ? (
            <div className={classes.mediaMiniHead} data-art={miniArt} data-single={!miniArt && !miniSubtitle}>
              {miniArt ? art(miniArtSize, volumeButton(true)) : null}
              <div className={classes.mediaMiniText}>
                <span className={classes.name} title={title} data-entity-name={title === entity.name}>
                  {title}
                </span>
                {miniSubtitle ? <span className={classes.state}>{subtitle}</span> : null}
              </div>
              {miniArt ? null : volumeButton(false)}
            </div>
          ) : null}
          {miniProgress && <MediaProgress entity={entity} />}
          <div className={classes.transport}>
            {canPrevious && miniSide ? (
              <RoundButton
                size={miniSide}
                label={tMedia("previous", { name: entity.name })}
                disabled={transportDisabled}
                onClick={() => void run({ type: "mediaPrevious" })}
              >
                <IconPlayerSkipBack size={skipIcon} fill="currentColor" />
              </RoundButton>
            ) : null}
            {miniPlay && (
              <RoundButton
                size="lg"
                label={tMedia(playing ? "pause" : "play", { name: entity.name })}
                pending={pending}
                disabled={transportDisabled || !canPlayPause}
                onClick={toggle}
              >
                {playGlyph}
              </RoundButton>
            )}
            {canNext && miniSide ? (
              <RoundButton
                size={miniSide}
                label={tMedia("next", { name: entity.name })}
                disabled={transportDisabled}
                onClick={() => void run({ type: "mediaNext" })}
              >
                <IconPlayerSkipForward size={skipIcon} fill="currentColor" />
              </RoundButton>
            ) : null}
            {detailsTrigger}
          </div>
        </div>
      </Tile>
    );
  }

  if (tier === "wide") {
    // One width budget for the row: the title keeps room to be read. What does not fit goes in this order: the
    // volume moves onto the cover (or goes when there is none), then "previous", then "next", then the cover.
    const availableRowWidth = width - TILE_PADDING * 2;
    const artSize = Math.min(height - 24, 56);
    let withArt = showsCover;
    let withPrevious = canPrevious;
    let withNext = canNext;
    let volumePlace: "row" | "cover" | null = canSetVolume && attributes.volume !== undefined ? "row" : null;
    const titleRoom = () =>
      availableRowWidth -
      (withArt ? artSize + WIDE_ROW_GAP : 0) -
      WIDE_ROW_GAP -
      WIDE_PLAY_SIZE -
      (openDetails ? MEDIA_DETAILS_BUTTON_SIZE + WIDE_BUTTON_GAP : 0) -
      (Number(withPrevious) + Number(withNext)) * (transportButtons.compact.side + WIDE_BUTTON_GAP) -
      (volumePlace === "row" ? WIDE_VOLUME_SIZE + WIDE_BUTTON_GAP : 0);
    if (titleRoom() < WIDE_TITLE_MIN && volumePlace === "row") volumePlace = withArt ? "cover" : null;
    if (titleRoom() < WIDE_TITLE_MIN && withPrevious && withNext) withPrevious = false;
    if (titleRoom() < WIDE_TITLE_MIN) {
      withPrevious = false;
      withNext = false;
    }
    if (titleRoom() < WIDE_TITLE_MIN) {
      withArt = false;
      const volumeOnCover = volumePlace === "cover";
      volumePlace = null;
      // Without the cover there may be room again for the skip buttons that were dropped for it.
      withPrevious = canPrevious;
      withNext = canNext;
      if (titleRoom() < WIDE_TITLE_MIN && withPrevious && withNext) withPrevious = false;
      if (titleRoom() < WIDE_TITLE_MIN) {
        withPrevious = false;
        withNext = false;
      }
      // The volume that was moved onto the cover goes back in the row if it still fits next to those buttons.
      if (volumeOnCover) {
        volumePlace = "row";
        if (titleRoom() < WIDE_TITLE_MIN) volumePlace = null;
      }
    }
    return (
      <Tile theme={theme} className={classes.mediaTile}>
        <div className={classes.mediaRow}>
          {withArt ? art(artSize, volumePlace === "cover" ? volumeButton(true) : undefined) : null}
          <div className={classes.headText}>
            <span className={classes.name} title={title} data-entity-name={title === entity.name}>
              {title}
            </span>
            <span className={classes.state}>{subtitle}</span>
          </div>
          <div className={classes.transport}>
            {withPrevious ? (
              <RoundButton
                size="sm"
                label={tMedia("previous", { name: entity.name })}
                disabled={transportDisabled}
                onClick={() => void run({ type: "mediaPrevious" })}
              >
                <IconPlayerSkipBack size={17} fill="currentColor" />
              </RoundButton>
            ) : null}
            <RoundButton
              size="lg"
              label={tMedia(playing ? "pause" : "play", { name: entity.name })}
              pending={pending}
              disabled={transportDisabled || !canPlayPause}
              onClick={toggle}
            >
              {playGlyph}
            </RoundButton>
            {withNext ? (
              <RoundButton
                size="sm"
                label={tMedia("next", { name: entity.name })}
                disabled={transportDisabled}
                onClick={() => void run({ type: "mediaNext" })}
              >
                <IconPlayerSkipForward size={17} fill="currentColor" />
              </RoundButton>
            ) : null}
            {volumePlace === "row" ? volumeButton(false) : null}
            {detailsTrigger}
          </div>
        </div>
      </Tile>
    );
  }

  // Height the tile needs besides its optional rows: padding, the title row and compact play controls.
  const baseHeight = TILE_PADDING * 2 + MEDIA_HEAD_HEIGHT + MEDIA_ROW_GAP + transportButtons.compact.main;
  // Volume is more useful than the progress bar, so it gets the room first.
  // Progress only with both ends known: without a position from the player, a bar would show made-up time.
  const showProgress =
    showsProgress &&
    duration > 0 &&
    attributes.mediaPosition !== undefined &&
    !idle &&
    height >= baseHeight + MEDIA_ROW_GAP + PROGRESS_ROW_HEIGHT;
  // The transport row must fit the tile's width: big buttons only with room for them. Previous/next stay as long as
  // possible: the spacing shrinks first, then the buttons beside play get smaller.
  const transportWidth = width - TILE_PADDING * 2;
  const roomyTransport =
    height >= (showProgress ? 210 : 180) &&
    transportWidth >= transportButtons.roomy.main + 2 * (transportButtons.roomy.side + TRANSPORT_GAP);
  const main = roomyTransport ? transportButtons.roomy.main : transportButtons.compact.main;
  const fitsSide = (side: number) => transportWidth >= main + 2 * (side + TRANSPORT_GAP_MIN);
  const sideSize = roomyTransport
    ? "md"
    : fitsSide(transportButtons.compact.side)
      ? "sm"
      : fitsSide(transportButtons.tight.side)
        ? "xs"
        : null;
  const side = roomyTransport
    ? transportButtons.roomy.side
    : sideSize === "sm"
      ? transportButtons.compact.side
      : transportButtons.tight.side;
  const skipIconSize = sideSize === "xs" ? 15 : 20;
  const transportGap = Math.max(
    TRANSPORT_GAP_MIN,
    Math.min(TRANSPORT_GAP, Math.floor((transportWidth - main - 2 * side) / 2)),
  );
  // With room to spare, the cover leads: large and centered above the title, as big as the free height allows.
  const heroReserve =
    TILE_PADDING * 2 +
    HERO_TITLE_HEIGHT +
    main +
    MEDIA_ROW_GAP * (showProgress ? 3 : 2) +
    (showProgress ? PROGRESS_ROW_HEIGHT : 0);
  const heroArtSize = Math.floor(Math.min(width - TILE_PADDING * 2, height - heroReserve, HERO_ART_MAX));
  const hero = showsCover && heroArtSize >= HERO_ART_MIN;
  const artSize = MEDIA_HEAD_HEIGHT;
  // Beside a small cover the title needs the row's width: the volume then sits on the cover instead.
  const volumeOnCover = showsCover && !hero && width < VOLUME_BESIDE_TITLE_MIN_WIDTH;

  return (
    <Tile theme={theme} className={classes.mediaTile}>
      <div className={classes.mediaFull} data-hero={hero}>
        {hero ? (
          <div className={classes.heroArt}>
            {artwork.src ? (
              <img
                src={artwork.src}
                alt=""
                className={classes.heroGlow}
                style={{ width: heroArtSize, height: heroArtSize }}
                draggable={false}
                aria-hidden
              />
            ) : null}
            {art(heroArtSize, undefined, true)}
          </div>
        ) : null}
        <div className={classes.mediaTop}>
          {showsCover && !hero ? art(artSize, volumeOnCover ? volumeButton(true) : undefined) : null}
          <div className={classes.headText} data-hero={hero}>
            <span className={classes.name} title={title} data-entity-name={title === entity.name}>
              {title}
            </span>
            <span className={classes.state}>{subtitle}</span>
          </div>
          {volumeOnCover ? null : volumeButton(false)}
          {detailsTrigger}
        </div>
        {showProgress && <MediaProgress entity={entity} />}
        <div className={classes.transportBig} style={{ gap: transportGap }}>
          {canPrevious && sideSize && (
            <RoundButton
              size={sideSize}
              label={tMedia("previous", { name: entity.name })}
              disabled={transportDisabled}
              onClick={() => void run({ type: "mediaPrevious" })}
            >
              <IconPlayerSkipBack size={skipIconSize} fill="currentColor" />
            </RoundButton>
          )}
          <RoundButton
            size={roomyTransport ? "xl" : "lg"}
            label={tMedia(playing ? "pause" : "play", { name: entity.name })}
            pending={pending}
            disabled={transportDisabled || !canPlayPause}
            onClick={toggle}
          >
            {playGlyph}
          </RoundButton>
          {canNext && sideSize && (
            <RoundButton
              size={sideSize}
              label={tMedia("next", { name: entity.name })}
              disabled={transportDisabled}
              onClick={() => void run({ type: "mediaNext" })}
            >
              <IconPlayerSkipForward size={skipIconSize} fill="currentColor" />
            </RoundButton>
          )}
        </div>
      </div>
    </Tile>
  );
}

const stopEvent = (event: SyntheticEvent) => event.stopPropagation();

/**
 * Volume behind an icon: a tap opens a slider above it, so the tile keeps its height for the track and controls.
 * The slider sits in a portal and does not let its taps reach the tile.
 */
function VolumeButton({
  entity,
  volume,
  onCover,
  disabled,
  onCommit,
}: {
  entity: HaEntity;
  volume: number;
  /** Laid over the cover: smaller, on a dark backdrop. */
  onCover: boolean;
  disabled: boolean;
  onCommit: (value: number) => void;
}) {
  const tMedia = useI18n("widget.smartHome-controls.device.media");
  const [opened, setOpenedState] = useState(false);
  const [draft, setDraft] = useState<number | null>(null);
  // The slider's latest position, also between renders, for the commit at the end of a drag.
  const latest = useRef<number | null>(null);
  // A drag that never ended (Escape, a cancelled touch, the player going away) is dropped: the slider shows the
  // device's volume again, and nothing is sent.
  const discardDraft = () => {
    latest.current = null;
    setDraft(null);
  };
  // The slider keeps following a touch the browser cancelled (it only ends a drag on touchend), so a cancel also
  // mounts a fresh slider: the old one stops listening and cannot commit that gesture later.
  const [gesture, setGesture] = useState(0);
  const cancelGesture = () => {
    discardDraft();
    setGesture((current) => current + 1);
  };
  const setOpened = (next: boolean) => {
    if (!next) discardDraft();
    setOpenedState(next);
  };
  // Inside a dialog (the entity's details) the slider opens within it, so it stays in the dialog's focus scope.
  const [dialog, setDialog] = useState<HTMLElement | null>(null);
  // A read-only view shows the volume but offers no slider that could not apply.
  const blocked = useDeviceControlDisabled(disabled || entity.readOnly === true);
  useEffect(() => {
    if (!blocked) return;
    latest.current = null;
    setDraft(null);
    setOpenedState(false);
  }, [blocked]);
  const shown = draft ?? volume;
  return (
    <Popover
      opened={opened && !blocked}
      onChange={setOpened}
      position="top"
      withArrow
      shadow="md"
      trapFocus
      returnFocus
      portalProps={dialog ? { target: dialog } : undefined}
    >
      <Popover.Target>
        <ActionIcon
          className={classes.volumeButton}
          variant="subtle"
          color="gray"
          radius="xl"
          size={onCover ? "md" : "lg"}
          data-on-cover={onCover}
          disabled={blocked}
          aria-label={tMedia("volume", { name: entity.name })}
          aria-expanded={opened && !blocked}
          // A press here opens the volume, never the entity's details by holding it.
          data-gesture="true"
          onPointerDown={stopEvent}
          onClick={(event) => {
            event.stopPropagation();
            setDialog(event.currentTarget.closest<HTMLElement>('[role="dialog"]'));
            setOpened(!opened);
          }}
        >
          {volume === 0 ? <IconVolumeOff size={onCover ? 15 : 18} /> : <IconVolume size={onCover ? 15 : 18} />}
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown onClick={stopEvent} onPointerDown={stopEvent}>
        <Group
          onPointerCancel={cancelGesture}
          onTouchCancel={cancelGesture}
          gap="sm"
          wrap="nowrap"
          w={210}
          // Escape on the slider closes only the slider, not the details it opened from: Mantine's modal skips keys
          // from elements marked like this (the slider cannot pass the mark to its thumb itself).
          ref={(node) => node?.querySelector('[role="slider"]')?.setAttribute("data-mantine-stop-propagation", "true")}
        >
          <Slider
            key={gesture}
            flex={1}
            min={0}
            max={100}
            value={shown}
            label={null}
            thumbLabel={tMedia("volume", { name: entity.name })}
            onChange={(value) => {
              latest.current = value;
              setDraft(value);
            }}
            onChangeEnd={(value) => {
              // The slider applies the last pointer move in an animation frame and may report the end before it:
              // the commit waits one frame and takes the final position.
              requestAnimationFrame(() => {
                const final = latest.current ?? value;
                latest.current = null;
                setDraft(null);
                onCommit(final);
              });
            }}
          />
          <Text size="sm" w={40} ta="right" style={{ fontVariantNumeric: "tabular-nums" }}>
            {shown}%
          </Text>
        </Group>
      </Popover.Dropdown>
    </Popover>
  );
}

/**
 * A camera: its snapshot, and while the tile is on screen a live view over it (see `useCameraLive`), with a badge
 * that tells whether it is live or still connecting.
 */
function CameraControl({ entity, width, height }: ControlProps) {
  const t = useI18n("widget.smartHome-controls.camera");
  const theme = useEntityTheme(entity);
  const editing = useSmartHomeInteractionBlock() === "editing";
  const camera = useCameraLive({ integrationId: useSmartHomeIntegrationId(), entity, enabled: !editing });
  const snapshot = useLoadableImage(entity.attributes.snapshotUrl ?? entity.attributes.pictureUrl);
  const image = camera.frame ?? snapshot.src;
  const recording = entity.state === "recording" || entity.state === "streaming";
  const Icon = theme.Icon;
  const tier = getTier(width, height);
  let badge = recording ? "LIVE" : "IDLE";
  if (camera.status) badge = t(camera.status);

  return (
    <Tile theme={theme} bare className={classes.cameraTile}>
      <div ref={camera.ref} className={classes.cameraMedia}>
        {image ? (
          <img
            src={image}
            alt={`${entity.name} snapshot`}
            className={classes.cameraImage}
            draggable={false}
            onError={camera.frame ? undefined : snapshot.onError}
          />
        ) : camera.status ? null : (
          <div className={classes.cameraEmpty}>
            <Icon size={32} stroke={1.4} />
          </div>
        )}
        {camera.player}
        {camera.status === "connecting" || camera.status === "reconnecting" ? (
          <div className={classes.cameraConnecting} aria-hidden>
            <IconLoader2 size={28} stroke={1.8} className={classes.spinning} />
          </div>
        ) : null}
      </div>
      <div className={classes.cameraShade} />
      <span className={classes.liveBadge} data-live={camera.status === "live" || (!camera.status && recording)}>
        <span className={classes.liveDot} />
        {badge}
      </span>
      <div className={classes.cameraFoot}>
        <span className={classes.name} title={entity.name}>
          {entity.name}
        </span>
        {tier === "mini" ? null : (
          <span className={classes.state}>Updated {formatRelativeTime(entity.lastChanged)}</span>
        )}
      </div>
    </Tile>
  );
}

const alarmModes: { mode: "home" | "away" | "night"; label: string; icon: TablerIcon }[] = [
  { mode: "home", label: "Home", icon: IconHome },
  { mode: "away", label: "Away", icon: IconBuildingEstate },
  { mode: "night", label: "Night", icon: IconMoon },
];

function AlarmControl({ entity, width, height }: ControlProps) {
  const theme = useEntityTheme(entity);
  const { run, pending } = useRunner(entity);
  const gateFor = useCodeGate(entity);
  const tier = getTier(width, height);
  const disarmed = entity.state === "disarmed";
  const triggered = entity.state === "triggered";
  const Icon = triggered ? IconAlertTriangle : theme.Icon;
  const coded = entityNeedsCode(entity);
  const state = withCodeNotice(formatEntityState(entity), coded);
  const disarm = { type: "alarmDisarm" } as const;
  const guarded = requiresConfirmation(entity, disarm);
  const disarmGate = gateFor(disarm);
  const disarmLabel = holdLabel(disarmGate, guarded, "Disarm", entity.name);

  const keys = (compact: boolean) => (
    <div className={classes.keypad} data-compact={compact} role="group" aria-label="Alarm mode">
      {alarmModes
        .filter(({ mode }) => supportsSmartHomeAction(entity, { type: "alarmArm", mode }))
        .map(({ mode, label, icon: ModeIcon }) => {
          const gate = gateFor({ type: "alarmArm", mode });
          return (
            <KeyButton
              key={mode}
              label={holdLabel(gate, false, `Arm ${label}`, entity.name)}
              hold={false}
              compact={compact}
              active={entity.state === `armed_${mode}`}
              disabled={theme.unavailable || isGateBlocked(gate)}
              onConfirm={() => runCodeGate(gate, run)}
            >
              <ModeIcon size={compact ? 20 : 22} stroke={1.8} />
              {compact ? null : <span>{label}</span>}
            </KeyButton>
          );
        })}
      <KeyButton
        label={disarmLabel}
        hold={guarded && disarmGate.kind === "run"}
        compact={compact}
        active={disarmed}
        disabled={theme.unavailable || disarmed || isGateBlocked(disarmGate)}
        onConfirm={() => runCodeGate(disarmGate, run)}
      >
        <IconShieldOff size={compact ? 20 : 22} stroke={1.8} />
        {compact ? null : <span>{guarded ? "Hold" : "Disarm"}</span>}
      </KeyButton>
    </div>
  );

  if (tier === "mini") {
    return (
      <Tile theme={{ ...theme, tinted: !disarmed }} className={classes.center}>
        <span className={classes.bigRound} data-active={!disarmed} data-pending={pending}>
          <Icon size={24} stroke={1.7} />
        </span>
        <span className={classes.name} title={entity.name}>
          {entity.name}
        </span>
        <span className={classes.state}>{state}</span>
      </Tile>
    );
  }

  if (tier === "wide") {
    return (
      <Tile theme={{ ...theme, tinted: !disarmed }}>
        <Head
          name={entity.name}
          state={state}
          leading={
            <span className={classes.miniIconStatic} data-active={!disarmed} data-pending={pending}>
              <Icon size={18} stroke={1.8} />
            </span>
          }
        />
        {height >= WIDE_KEYPAD_MIN_HEIGHT ? <div className={classes.keyStage}>{keys(true)}</div> : null}
      </Tile>
    );
  }

  return (
    <Tile theme={{ ...theme, tinted: !disarmed }}>
      <Head
        name={entity.name}
        state={state}
        leading={
          <span className={classes.miniIconStatic} data-active={!disarmed} data-pending={pending}>
            <Icon size={18} stroke={1.8} />
          </span>
        }
      />
      <div className={classes.keyStage}>{keys(false)}</div>
    </Tile>
  );
}

function SensorControl({ entity, width, height }: ControlProps) {
  const theme = useEntityTheme(entity);
  const tier = getTier(width, height);
  const Icon = theme.Icon;
  const value = formatEntityState(entity);
  const history = entity.history;
  const numericHistory = getHistoryValues(history ?? []);
  const range =
    numericHistory.length > 0 ? { min: Math.min(...numericHistory), max: Math.max(...numericHistory) } : null;
  const numeric = Number(entity.state);
  const unit = entity.unit && entity.unit !== "%" ? ` ${entity.unit}` : (entity.unit ?? "");
  const display = Number.isNaN(numeric) ? value : formatNumber(numeric);
  const suffix = Number.isNaN(numeric) ? "" : unit;

  return (
    <Tile theme={theme} bare className={classes.sensorTile}>
      {history ? <EntityHistoryGraph entity={entity} color={theme.accent} /> : null}
      <div className={classes.sensorBody} data-tier={tier}>
        <Head
          name={entity.name}
          state={tier === "mini" ? "" : `Changed ${formatRelativeTime(entity.lastChanged)}`}
          leading={
            <span className={classes.miniIconStatic} data-active>
              <Icon size={tier === "mini" ? 14 : 18} stroke={1.8} />
            </span>
          }
        />
        <div className={classes.sensorValue} data-tier={tier}>
          <span className={classes.sensorNumber}>{display}</span>
          <span className={classes.sensorUnit}>{suffix}</span>
        </div>
        {tier === "full" && range && height >= 190 ? (
          <div className={classes.range}>
            <span>Low {formatNumber(range.min)}</span>
            <span>High {formatNumber(range.max)}</span>
          </div>
        ) : null}
      </div>
    </Tile>
  );
}

function WeatherControl({ entity, width, height }: ControlProps) {
  const theme = useEntityTheme(entity);
  const tier = getTier(width, height);
  const attributes = entity.attributes;
  const Icon = theme.Icon;
  const forecast = attributes.forecast ?? [];
  const temperature = `${formatNumber(attributes.currentTemperature)}°`;
  const condition = formatEntityState(entity).split("· ")[1] ?? entity.state;
  const forecastMessage = getForecastMessage(entity);

  const days = (count: number) =>
    forecast.slice(0, count).map((day) => {
      const DayIcon = day.condition ? conditionIcons[day.condition] : undefined;
      return (
        <div key={day.time ?? day.day} className={classes.day}>
          <span className={classes.dayName}>{day.day}</span>
          {DayIcon ? <DayIcon size={20} stroke={1.6} aria-label={day.condition ?? undefined} /> : <span>—</span>}
          <span className={classes.dayTemp}>{formatNumber(day.high, 0)}°</span>
          <span className={classes.dayLow}>{formatNumber(day.low, 0)}°</span>
        </div>
      );
    });

  if (tier === "mini") {
    return (
      <Tile theme={theme} className={classes.center}>
        <Icon size={34} stroke={1.5} className={classes.weatherIcon} />
        <span className={classes.weatherTemp}>{temperature}</span>
        <span className={classes.state}>{condition}</span>
      </Tile>
    );
  }

  if (tier === "wide") {
    const count = clamp(Math.floor((width - 190) / 52), 0, 5);
    return (
      <Tile theme={theme} className={classes.rowTile}>
        <Icon size={46} stroke={1.3} className={classes.weatherIcon} />
        <div className={classes.headText}>
          <span className={classes.weatherTemp}>{temperature}</span>
          <span className={classes.state}>{condition}</span>
        </div>
        {count > 0 ? (
          <div className={classes.forecast}>
            {forecastMessage && <output className={classes.state}>{forecastMessage}</output>}
            {days(count)}
          </div>
        ) : null}
      </Tile>
    );
  }

  const count = clamp(Math.floor((width - 24) / 52), 2, 5);
  return (
    <Tile theme={theme}>
      <Head
        name={entity.name}
        state={`Humidity ${formatNumber(attributes.humidity)}% · Wind ${formatNumber(attributes.windSpeed)} ${attributes.windSpeedUnit ?? ""}`}
      />
      <div className={classes.weatherHero}>
        <Icon size={clamp(height * 0.22, 40, 72)} stroke={1.3} className={classes.weatherIcon} />
        <div className={classes.headText}>
          <span className={classes.weatherTempBig}>{temperature}</span>
          <span className={classes.state}>{condition}</span>
        </div>
      </div>
      {height >= 190 ? (
        <div className={classes.forecast}>
          {forecastMessage && <output className={classes.state}>{forecastMessage}</output>}
          {days(count)}
        </div>
      ) : null}
    </Tile>
  );
}

function VacuumControl({ entity, width, height }: ControlProps) {
  const theme = useEntityTheme(entity);
  const { run, pending, done } = useRunner(entity);
  const tier = getTier(width, height);
  const Icon = theme.Icon;
  const cleaning = entity.state === "cleaning";
  const state = formatEntityState(entity);
  const battery = entity.attributes.batteryLevel;
  const primary = getPrimaryAction(entity);
  const start = () => void run({ type: "vacuumStart" });
  const dock = () => void run({ type: "vacuumReturn" });
  const glyph = done ? <IconCheck size={22} stroke={2.4} /> : <Icon size={24} stroke={1.6} />;

  if (tier === "mini") {
    return (
      <Tile
        theme={theme}
        onClick={primary ? () => void run(primary) : undefined}
        label={`${entity.name}, ${state}`}
        className={classes.center}
      >
        <span className={classes.bigRound} data-active={theme.active} data-pending={pending}>
          {glyph}
        </span>
        <span className={classes.name} title={entity.name}>
          {entity.name}
        </span>
        <span className={classes.state}>{state}</span>
      </Tile>
    );
  }

  const roomy = tier === "full" && height >= ROOMY_FULL_HEIGHT;
  const buttons = (
    <div className={classes.vacuumButtons}>
      <RoundButton
        size={roomy ? "lg" : "md"}
        label="Start cleaning"
        active={cleaning}
        pending={pending}
        disabled={theme.unavailable}
        onClick={start}
      >
        <IconPlayerPlay size={20} fill="currentColor" />
      </RoundButton>
      <RoundButton size={roomy ? "lg" : "md"} label="Return to dock" disabled={theme.unavailable} onClick={dock}>
        <IconArrowBackUp size={20} />
      </RoundButton>
    </div>
  );

  if (tier === "wide") {
    return (
      <Tile theme={theme} className={classes.rowTile}>
        <span className={classes.bigRound} data-active={theme.active} data-pending={pending}>
          {glyph}
        </span>
        <div className={classes.headText}>
          <span className={classes.name} title={entity.name}>
            {entity.name}
          </span>
          <span className={classes.state}>{state}</span>
        </div>
        {buttons}
      </Tile>
    );
  }

  return (
    <Tile theme={theme}>
      <Head
        name={entity.name}
        state={state}
        trailing={
          battery === undefined ? null : (
            <span className={classes.batteryChip} data-low={battery < 20}>
              {battery}%
            </span>
          )
        }
      />
      <div className={classes.holdStage}>
        <span
          className={classes.bigRound}
          data-size={roomy ? "xl" : "md"}
          data-active={theme.active}
          data-pending={pending}
        >
          {glyph}
        </span>
      </div>
      {buttons}
    </Tile>
  );
}

function PersonControl({ entity, width, height }: ControlProps) {
  const theme = useEntityTheme(entity);
  const tier = getTier(width, height);
  const home = entity.state === "home";
  const state = formatEntityState(entity);
  const initial = entity.name.slice(0, 1).toUpperCase();
  const avatar = (size: number) => (
    <span className={classes.avatar} style={{ width: size, height: size, fontSize: size * 0.4 }} data-home={home}>
      {initial}
    </span>
  );

  if (tier === "mini") {
    return (
      <Tile theme={theme} className={classes.center}>
        {avatar(46)}
        <span className={classes.name} title={entity.name}>
          {entity.name}
        </span>
        <span className={classes.state}>{state}</span>
      </Tile>
    );
  }

  if (tier === "wide") {
    return (
      <Tile theme={theme} className={classes.rowTile}>
        {avatar(Math.min(64, height - 28))}
        <div className={classes.headText}>
          <span className={classes.name} title={entity.name}>
            {entity.name}
          </span>
          <span className={classes.state}>
            {state} · {formatRelativeTime(entity.lastChanged)}
          </span>
        </div>
      </Tile>
    );
  }

  return (
    <Tile theme={theme}>
      <Head name={entity.name} state={`Since ${formatRelativeTime(entity.lastChanged)}`} />
      <div className={classes.holdStage}>{avatar(clamp(Math.min(width, height) * 0.4, 56, 110))}</div>
      <div className={classes.hintCenter}>
        <span className={classes.statusPill} data-home={home}>
          <IconShieldCheck size={14} stroke={2} />
          {state}
        </span>
      </div>
    </Tile>
  );
}

function SelectControl({ entity, width, height }: ControlProps) {
  const theme = useEntityTheme(entity);
  const disabled = useDeviceControlDisabled(theme.unavailable);
  const { run, pending } = useRunner(entity);
  const tier = getTier(width, height);
  const options = entity.attributes.options ?? [];
  const Icon = theme.Icon;
  const next = options[(options.indexOf(entity.state) + 1) % Math.max(options.length, 1)];

  if (tier === "mini") {
    return (
      <Tile
        theme={theme}
        className={classes.center}
        label={`${entity.name}, ${formatEntityState(entity)}`}
        onClick={next ? () => void run({ type: "selectOption", value: next }) : undefined}
      >
        <span className={classes.bigRound} data-active data-pending={pending}>
          <Icon size={24} stroke={1.7} />
        </span>
        <span className={classes.name} title={entity.name}>
          {entity.name}
        </span>
        <span className={classes.state}>{formatEntityState(entity)}</span>
      </Tile>
    );
  }

  return (
    <Tile theme={theme}>
      <Head
        name={entity.name}
        state={formatEntityState(entity)}
        leading={
          <span className={classes.miniIconStatic} data-active data-pending={pending}>
            <Icon size={18} stroke={1.8} />
          </span>
        }
      />
      {tier === "full" || height >= WIDE_CHIPS_MIN_HEIGHT ? (
        <Box
          className={classes.chipsStage}
          data-tier={tier}
          role="group"
          tabIndex={0}
          aria-label={`${entity.name} options`}
        >
          {options.map((option) => (
            <button
              key={option}
              type="button"
              className={classes.chip}
              data-active={option === entity.state}
              aria-pressed={option === entity.state}
              disabled={disabled}
              onClick={() => void run({ type: "selectOption", value: option })}
            >
              {formatOption(entity, option)}
            </button>
          ))}
        </Box>
      ) : null}
    </Tile>
  );
}

function NumberControl({ entity, width, height }: ControlProps) {
  const t = useI18n("widget.smartHome-controls.number");
  const theme = useEntityTheme(entity);
  const disabled = useDeviceControlDisabled(theme.unavailable || entity.readOnly === true);
  const { run, pending } = useRunner(entity);
  const tier = getTier(width, height);
  const Icon = theme.Icon;
  const lower = stepNumber(entity, -1);
  const higher = stepNumber(entity, 1);
  const size = tier === "mini" ? "sm" : "md";

  return (
    <Tile theme={theme}>
      <Head
        name={entity.name}
        state={tier === "mini" ? "" : formatEntityState(entity)}
        leading={
          <span className={classes.miniIconStatic} data-active data-pending={pending}>
            <Icon size={18} stroke={1.8} />
          </span>
        }
      />
      <div className={classes.numberStepper}>
        <RoundButton
          size={size}
          label={t("decrease", { name: entity.name })}
          pending={pending}
          disabled={disabled || lower === null}
          onClick={() => lower !== null && void run({ type: "setValue", value: lower })}
        >
          <IconMinus size={18} stroke={2} />
        </RoundButton>
        <span className={classes.numberValue}>{formatEntityState(entity)}</span>
        <RoundButton
          size={size}
          label={t("increase", { name: entity.name })}
          pending={pending}
          disabled={disabled || higher === null}
          onClick={() => higher !== null && void run({ type: "setValue", value: higher })}
        >
          <IconPlus size={18} stroke={2} />
        </RoundButton>
      </div>
    </Tile>
  );
}

function InfoControl({ entity, width, height }: ControlProps) {
  const theme = useEntityTheme(entity);
  const disabled = useDeviceControlDisabled(theme.unavailable);
  const { run, pending } = useRunner(entity);
  const tier = getTier(width, height);
  const Icon = theme.Icon;
  const state = formatEntityState(entity);
  const alert = entity.domain === "update" && entity.state === "on";
  const install = alert ? () => void run({ type: "install" }) : undefined;

  if (tier === "mini") {
    return (
      <Tile theme={theme} className={classes.center}>
        <span className={classes.bigRound} data-active={theme.active} data-pending={pending}>
          <Icon size={24} stroke={1.7} />
        </span>
        <span className={classes.name} title={entity.name}>
          {entity.name}
        </span>
        <span className={classes.state}>{state}</span>
      </Tile>
    );
  }

  return (
    <Tile theme={theme} className={tier === "wide" ? classes.rowTile : undefined}>
      {tier === "wide" ? (
        <span className={classes.bigRound} data-active={theme.active} data-pending={pending}>
          <Icon size={24} stroke={1.7} />
        </span>
      ) : null}
      <Head name={entity.name} state={state} />
      {tier === "full" ? (
        <div className={classes.holdStage}>
          <span
            className={classes.bigRound}
            data-size={height >= ROOMY_FULL_HEIGHT ? "xl" : "md"}
            data-active={theme.active}
            data-pending={pending}
          >
            <Icon size={32} stroke={1.6} />
          </span>
        </div>
      ) : null}
      {install ? (
        <button
          type="button"
          className={classes.installButton}
          disabled={disabled}
          aria-label={`Install ${entity.name}`}
          aria-busy={pending}
          onClick={install}
        >
          Install
        </button>
      ) : (
        <div className={tier === "full" ? classes.hintCenter : undefined}>
          {tier === "full" ? `Changed ${formatRelativeTime(entity.lastChanged)}` : null}
        </div>
      )}
    </Tile>
  );
}

export interface EntityControlProps extends ControlProps {
  details?: boolean;
}

export function EntityControl({ entity, width, height, details = true }: EntityControlProps) {
  const detail = useContext(DetailContext);
  if (!details) {
    return (
      <DetailProvider value={null}>
        <TileEntityContext.Provider value={entity.id}>
          {renderControl({ entity, width, height })}
        </TileEntityContext.Provider>
      </DetailProvider>
    );
  }
  const control = (
    <DetailTrigger entityId={entity.id} name={entity.name}>
      <TileEntityContext.Provider value={entity.id}>
        {renderControl({ entity, width, height })}
      </TileEntityContext.Provider>
    </DetailTrigger>
  );
  if (detail !== undefined) return control;
  return <EntityDetailProvider>{control}</EntityDetailProvider>;
}

export function EntityDetailProvider({ children, disabled = false }: { children: ReactNode; disabled?: boolean }) {
  const [opened, setOpened] = useState<{ id: string; readOnly: boolean } | null>(null);
  const api = useMemo(
    (): DetailApi => ({ open: (id, options) => setOpened({ id, readOnly: options?.readOnly === true }) }),
    [],
  );
  const detail = (
    <EntityDetail
      entityId={disabled ? null : (opened?.id ?? null)}
      onClose={() => setOpened(null)}
      // A related entity opened from the detail keeps its restrictions.
      onOpen={(id) => setOpened((current) => ({ id, readOnly: current?.readOnly ?? false }))}
    />
  );
  return (
    <DetailProvider value={disabled ? null : api}>
      {children}
      {opened?.readOnly ? (
        <SmartHomeInteractionProvider blocked="readOnly">{detail}</SmartHomeInteractionProvider>
      ) : (
        detail
      )}
    </DetailProvider>
  );
}

const detailHeights: Partial<Record<HaDomain, number>> = {
  alarm_control_panel: 220,
  camera: 260,
  climate: 280,
  light: 240,
  media_player: 320,
  sensor: 160,
  weather: 220,
};

export interface EntityDetailProps {
  entityId: string | null;
  onClose: () => void;
  onOpen?: (entityId: string) => void;
}

export function EntityDetail({ entityId, onClose, onOpen }: EntityDetailProps) {
  const t = useI18n();
  const [codeSession, setCodeSession] = useState(0);
  const [related, setRelated] = useState<{ from: string; id: string } | null>(null);
  const shownId = (entityId !== null && related?.from === entityId && related.id) || entityId;
  const entity = useSmartHomeEntity(shownId ?? "");
  const editing = useSmartHomeInteractionBlock() === "editing";
  const open =
    onOpen ??
    ((id: string) => {
      if (entityId !== null) setRelated({ from: entityId, id });
    });
  const close = () => {
    setCodeSession((session) => session + 1);
    setRelated(null);
    onClose();
  };

  return (
    <Modal
      opened={entity !== undefined && !editing}
      onClose={close}
      title={entity?.name}
      closeButtonProps={{ "aria-label": t("common.action.close"), size: 44 }}
      centered
      size="60rem"
      scrollAreaComponent={entity?.domain === "media_player" ? ScrollArea.Autosize : undefined}
      xOffset="max(12px, env(safe-area-inset-left), env(safe-area-inset-right))"
      yOffset="max(12px, env(safe-area-inset-top), env(safe-area-inset-bottom))"
      classNames={{ content: classes.detailModal, title: classes.detailModalTitle }}
    >
      {entity && !editing ? (
        <DetailProvider value={null}>
          <div className={classes.root} data-preset="detail">
            <DetailMeta entity={entity} />
            <div className={classes.detailLayout}>
              <div className={classes.detailControls}>
                <CodePrompt key={`${entity.id}:${codeSession}`} entity={entity}>
                  <div
                    className={classes.detailStage}
                    data-domain={entity.domain}
                    style={{ height: detailHeights[entity.domain] ?? 180 }}
                  >
                    <Measured>
                      {(w, h) => <EntityControl entity={entity} width={w} height={h} details={false} />}
                    </Measured>
                  </div>
                  {entity.domain === "media_player" && <MediaActions entity={entity} />}
                </CodePrompt>
              </div>
              <div className={classes.detailInformation}>
                <DetailPanel entity={entity} onOpen={open} />
              </div>
            </div>
          </div>
        </DetailProvider>
      ) : null}
    </Modal>
  );
}

function renderControl(props: ControlProps) {
  const { entity } = props;
  switch (entity.domain) {
    case "light":
      return getLightCapabilities(entity.attributes).brightness ? (
        <LightControl {...props} />
      ) : (
        <ToggleControl {...props} />
      );
    case "fan":
      if (supportsSmartHomeAction(entity, { type: "setFanPercentage", value: 0 })) return <FanControl {...props} />;
      return <ToggleControl {...props} />;
    case "humidifier":
      return <HumidifierControl {...props} />;
    case "cover":
    case "valve":
      return entity.domain === "valve" ? <ToggleControl {...props} /> : <CoverControl {...props} />;
    case "lock":
      return <LockControl {...props} />;
    case "climate":
      return <ClimateControl {...props} />;
    case "media_player":
      return <MediaControl {...props} />;
    case "camera":
      return <CameraControl {...props} />;
    case "alarm_control_panel":
      return <AlarmControl {...props} />;
    case "sensor":
      return <SensorControl {...props} />;
    case "weather":
      return <WeatherControl {...props} />;
    case "vacuum":
      return <VacuumControl {...props} />;
    case "person":
      return <PersonControl {...props} />;
    case "input_select":
      return <SelectControl {...props} />;
    case "number":
      return <NumberControl {...props} />;
    case "scene":
    case "script":
    case "button":
      return <LaunchControl {...props} />;
    case "switch":
    case "input_boolean":
    case "automation":
      return <ToggleControl {...props} />;
    case "binary_sensor":
    case "sun":
    case "update":
      return <InfoControl {...props} />;
  }
}
