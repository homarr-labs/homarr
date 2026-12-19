export interface SmartHomeForecastDay {
  time: number;
  condition: string;
  temperatureHigh: number | null;
  temperatureLow: number | null;
  precipitationProbability: number | null;
}

export interface SmartHomeEntityAttributes {
  supportedFeatures?: number;
  brightness?: number;
  colorTempKelvin?: number;
  minColorTempKelvin?: number;
  maxColorTempKelvin?: number;
  rgbColor?: [number, number, number];
  colorMode?: string;
  colorModes?: string[];
  effect?: string;
  effects?: string[];
  currentTemperature?: number;
  targetTemperature?: number;
  targetTemperatureLow?: number;
  targetTemperatureHigh?: number;
  minTemperature?: number;
  maxTemperature?: number;
  temperatureStep?: number;
  defaultTemperatureRangeStep?: number;
  temperatureUnit?: string;
  hvacModes?: string[];
  hvacAction?: string;
  presetMode?: string;
  presetModes?: string[];
  fanMode?: string;
  fanModes?: string[];
  currentHumidity?: number;
  targetHumidity?: number;
  minHumidity?: number;
  maxHumidity?: number;
  mode?: string;
  modes?: string[];
  position?: number;
  coverPositionUnknown?: boolean;
  tiltPosition?: number;
  percentage?: number;
  percentageStep?: number;
  oscillating?: boolean;
  direction?: string;
  mediaTitle?: string;
  mediaArtist?: string;
  mediaAlbum?: string;
  mediaSeriesTitle?: string;
  mediaContentType?: string;
  mediaSource?: string;
  sources?: string[];
  appName?: string;
  volume?: number;
  isMuted?: boolean;
  mediaDuration?: number;
  mediaPosition?: number;
  mediaPositionUpdatedAt?: number;
  shuffle?: boolean;
  repeat?: string;
  batteryLevel?: number;
  options?: string[];
  /** Display names of `options` (and of an enum sensor's states) when the server names them, e.g. Homey's "Standard" for "2". */
  optionLabels?: Record<string, string>;
  min?: number;
  max?: number;
  step?: number;
  humidity?: number;
  pressure?: number;
  windSpeed?: number;
  windSpeedUnit?: string;
  installedVersion?: string;
  latestVersion?: string;
  releaseSummary?: string;
  releaseUrl?: string;
  inProgress?: boolean;
  lastTriggered?: number;
  currentRunCount?: number;
  zone?: string;
  codeRequired?: boolean;
  codeFormat?: string;
  status?: string;
  fanSpeed?: string;
  fanSpeeds?: string[];
  nextSetting?: number;
  nextRising?: number;
  remaining?: string;
  duration?: string;
  finishesAt?: number;
  message?: string;
  startTime?: number;
  endTime?: number;
  location?: string;
  pictureUrl?: string;
}

export interface SmartHomeEntityDevice {
  id: string;
  name: string;
  /** Name of the entity within its device, or null when the entity represents the device itself. */
  entityName: string | null;
  /** Manufacturer and model when the smart home server knows them. */
  model?: string | null;
}

export interface SmartHomeEntity {
  id: string;
  domain: string;
  name: string;
  areaId: string | null;
  device?: SmartHomeEntityDevice | null;
  state: string;
  icon: string | null;
  deviceClass: string | null;
  stateClass: string | null;
  unit: string | null;
  lastChanged: number;
  lastUpdated: number;
  contextId?: string;
  attributes: SmartHomeEntityAttributes;
}

export interface SmartHomeActionReceipt {
  contextId: string;
}

export interface SmartHomeArea {
  id: string;
  name: string;
  floorId: string | null;
  icon: string | null;
  temperatureEntityId: string | null;
  humidityEntityId: string | null;
}

export interface SmartHomeFloor {
  id: string;
  name: string;
  level: number | null;
  icon: string | null;
}

export interface SmartHomeCatalogEntity {
  id: string;
  domain: string;
  name: string;
  areaId: string | null;
  deviceId?: string | null;
  icon: string | null;
  deviceClass: string | null;
  /** The unit of the entity's state, e.g. "%"; tells which views fit it before its state is loaded. */
  unit?: string | null;
  hidden: boolean;
}

export interface SmartHomeCatalogDevice {
  id: string;
  name: string;
  areaId: string | null;
  /** Manufacturer and model when the smart home server knows them, e.g. "Shelly Plus 2PM". */
  model?: string | null;
}

export interface SmartHomeCatalog {
  entities: SmartHomeCatalogEntity[];
  devices?: SmartHomeCatalogDevice[];
  areas: SmartHomeArea[];
  floors: SmartHomeFloor[];
}

export interface SmartHomeEntitySelection {
  entityIds?: string[];
  areaIds?: string[];
  /** Every visible entity of these devices, regardless of the domain filter that applies to rooms. */
  deviceIds?: string[];
  domains?: string[];
  excludedEntityIds?: string[];
}

export const SMART_HOME_ENTITY_LIMIT = 400;

export class SmartHomeSelectionLimitError extends Error {
  public constructor(
    public readonly count: number,
    public readonly limit = SMART_HOME_ENTITY_LIMIT,
  ) {
    super(`Selected ${count} Home Assistant entities; the maximum is ${limit}. Narrow the selection.`);
    this.name = "SmartHomeSelectionLimitError";
  }
}

export interface SmartHomeSnapshot {
  entities: SmartHomeEntity[];
  areas: SmartHomeArea[];
  updatedAt: number;
}

export interface SmartHomeHistoryPoint {
  time: number;
  value: number | null;
}

export interface SmartHomeHistorySeries {
  entityId: string;
  points: SmartHomeHistoryPoint[];
}

/**
 * A live camera stream the browser can play. HLS URLs from Home Assistant carry their own short-lived access token;
 * WebRTC (Homey) is negotiated through Homarr, which passes the browser's offer on and returns the answer. No other
 * credential reaches the browser either way.
 */
export interface SmartHomeIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export type SmartHomeCameraStream =
  | { kind: "hls"; url: string }
  /** The browser negotiates a WebRTC session through Homarr; ICE servers the integration recommends, if any. */
  | { kind: "webrtc"; iceServers?: SmartHomeIceServer[] };

/** What a camera's WebRTC session reports back while it is set up: the answer, extra candidates, or why it failed. */
export type SmartHomeWebRtcMessage =
  | { type: "answer"; sdp: string }
  | { type: "candidate"; candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }
  | { type: "error"; message: string };

export interface SmartHomeEntityPatch {
  changed: SmartHomeEntity[];
  removed: string[];
  areas?: SmartHomeArea[];
}

export type SmartHomeAction =
  | { type: "toggle" }
  | { type: "turnOn" }
  | { type: "turnOff" }
  | { type: "setBrightness"; value: number }
  | { type: "setColorTemp"; value: number }
  | { type: "setRgbColor"; value: [number, number, number] }
  | { type: "setEffect"; value: string }
  | { type: "setTemperature"; value: number }
  | { type: "setTemperatureRange"; low: number; high: number }
  | { type: "setHvacMode"; value: string }
  | { type: "setPresetMode"; value: string }
  | { type: "setFanMode"; value: string }
  | { type: "setHumidity"; value: number }
  | { type: "setMode"; value: string }
  | { type: "setPosition"; value: number }
  | { type: "setTiltPosition"; value: number }
  | { type: "open" }
  | { type: "close" }
  | { type: "stop" }
  | { type: "lock"; code?: string }
  | { type: "unlock"; code?: string }
  | { type: "openLatch"; code?: string }
  | { type: "mediaPlayPause" }
  | { type: "mediaPlay" }
  | { type: "mediaPause" }
  | { type: "mediaNext" }
  | { type: "mediaPrevious" }
  | { type: "setVolume"; value: number }
  | { type: "setMuted"; value: boolean }
  | { type: "selectSource"; value: string }
  | { type: "trigger" }
  | { type: "selectOption"; value: string }
  | { type: "setValue"; value: number }
  | { type: "setFanPercentage"; value: number }
  | { type: "setOscillating"; value: boolean }
  | { type: "increment" }
  | { type: "decrement" }
  | { type: "vacuumStart" }
  | { type: "vacuumPause" }
  | { type: "vacuumReturn" }
  | { type: "vacuumLocate" }
  | { type: "alarmArm"; mode: "away" | "home" | "night" | "vacation" | "custom_bypass"; code?: string }
  | { type: "alarmDisarm"; code?: string }
  | { type: "install" }
  | { type: "timerStart" }
  | { type: "timerPause" }
  | { type: "timerCancel" };
