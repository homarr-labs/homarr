import dayjs from "dayjs";
import { z } from "zod/v4";

import { ResponseError } from "@homarr/common/server";
import { cancelBodyAsync, fetchWithTrustedCertificatesAsync } from "@homarr/core/infrastructure/http";

import type { IntegrationInput, IntegrationTestingInput } from "../base/integration";
import { Integration } from "../base/integration";
import type { SessionStore } from "../base/session-store";
import { createSessionStore } from "../base/session-store";
import { TestConnectionError } from "../base/test-connection/test-connection-error";
import type { TestingResult } from "../base/test-connection/test-connection-service";
import type { ISystemHealthMonitoringIntegration } from "../interfaces/health-monitoring/health-monitoring-integration";
import type { SystemHealthMonitoring } from "../types";

// Glances 5 only serves /api/5 and Glances 4 only serves /api/4.
type GlancesApiVersion = 4 | 5;

interface GlancesSession {
  version: string;
  // Sessions stored before Glances 5 support have no API version and belong to Glances 4.
  apiVersion?: GlancesApiVersion;
  sensorsSplit?: boolean;
  smartSplit?: boolean;
}

const fetchGlancesAsync = async (url: URL, signal?: AbortSignal) => {
  const response = await fetchWithTrustedCertificatesAsync(url, { headers: { "User-Agent": "Homarr" }, signal });
  if (!response.ok && response.body) await cancelBodyAsync(response);
  return response;
};

export class GlancesIntegration extends Integration implements ISystemHealthMonitoringIntegration {
  private readonly sessionStore: SessionStore<GlancesSession>;

  constructor(integration: IntegrationInput) {
    super(integration);
    this.sessionStore = createSessionStore(integration);
  }

  public async getSystemInfoAsync(): Promise<SystemHealthMonitoring> {
    const session = await this.sessionStore.getAsync();

    if (session == null) {
      return await this.getSystemInfoForSessionAsync(await this.detectApiAsync());
    }

    try {
      return await this.getSystemInfoForSessionAsync(session);
    } catch (error) {
      // Glances may have been upgraded or downgraded since the session was stored.
      const currentSession = await this.detectApiAsync().catch(() => undefined);
      if (currentSession == null || currentSession.apiVersion === (session.apiVersion ?? 4)) throw error;

      return await this.getSystemInfoForSessionAsync(currentSession);
    }
  }

  private async getSystemInfoForSessionAsync(session: GlancesSession): Promise<SystemHealthMonitoring> {
    const apiVersion = session.apiVersion ?? 4;

    // Fetch in parallel until this peer has supplied the plugin in /all.
    // Only remember the response shape, never the readings themselves.
    const statsRequest = this.getAllStatsAsync(apiVersion);
    const sensorsController = session.sensorsSplit !== false ? new AbortController() : undefined;
    const smartController = session.smartSplit !== false ? new AbortController() : undefined;
    let sensorsRequest: Promise<number | undefined> | undefined;
    let smartRequest: Promise<SystemHealthMonitoring["smart"]> | undefined;
    if (sensorsController) sensorsRequest = this.getCpuTempAsync(apiVersion, sensorsController.signal);
    if (smartController) smartRequest = this.getSmartAsync(apiVersion, smartController.signal);

    const stats = await statsRequest.catch((error: unknown) => {
      sensorsController?.abort();
      smartController?.abort();
      throw error;
    });
    const sensors = schemas[apiVersion].sensors.safeParse(stats.sensors);
    const smartDevices = schemas[apiVersion].smart.safeParse(stats.smart);
    const sensorsSplit = !sensors.success;
    const smartSplit = !smartDevices.success;

    if (sensors.success) {
      sensorsController?.abort();
      sensorsRequest = Promise.resolve(parseGlancesCpuTempFromSensors(sensors.data));
    } else sensorsRequest ??= this.getCpuTempAsync(apiVersion);
    if (smartDevices.success) {
      smartController?.abort();
      smartRequest = Promise.resolve(smartDevices.data.flatMap(mapGlancesSmartDevice));
    } else smartRequest ??= this.getSmartAsync(apiVersion);

    let sessionUpdate = Promise.resolve();
    if (session.apiVersion == null || session.sensorsSplit !== sensorsSplit || session.smartSplit !== smartSplit) {
      sessionUpdate = this.sessionStore.setAsync({
        version: session.version,
        apiVersion,
        sensorsSplit,
        smartSplit,
      });
    }
    const [cpuTemp, smart] = await Promise.all([sensorsRequest, smartRequest, sessionUpdate]);

    let cpuCoreCount: SystemHealthMonitoring["cpuCoreCount"];
    if (apiVersion === 5) {
      if (stats.cpu && "cpucore" in stats.cpu) cpuCoreCount = stats.cpu.cpucore;
      cpuCoreCount ??= stats.percpu.some((core) => core === null) ? null : stats.percpu.length || null;
    }

    let network: SystemHealthMonitoring["network"] = null;
    for (const reading of stats.network) {
      if (reading.bytes_recv_rate_per_sec == null || reading.bytes_sent_rate_per_sec == null) continue;
      network ??= { down: 0, up: 0 };
      network.down += reading.bytes_recv_rate_per_sec;
      network.up += reading.bytes_sent_rate_per_sec;
    }
    return {
      cpuUtilization: stats.cpu?.total ?? null,
      ...(cpuCoreCount !== undefined && { cpuCoreCount }),
      cpuCores: stats.percpu.flatMap((core) => {
        if (core?.total == null) return [];
        return [{ id: core.cpu_number, utilization: core.total }];
      }),
      memUsedInBytes: stats.mem?.used ?? null,
      memAvailableInBytes: stats.mem ? stats.mem.total - stats.mem.used : null,
      network,
      availablePkgUpdates: null,
      version: session.version,
      fileSystem: (stats.fs ?? []).map((fileSystem) => ({
        deviceName: fileSystem.device_name,
        used: `${fileSystem.used}`,
        available: `${fileSystem.free}`,
        size: fileSystem.size,
        percentage: fileSystem.percent,
      })),
      uptime: stats.uptime,
      rebootRequired: null,
      cpuModelName: stats.quicklook?.cpu_name ?? "Unknown",
      loadAverage: null,
      smart,
      cpuTemp,
      gpu: (stats.gpu ?? []).map((gpu) => ({
        gpuId: gpu.gpu_id,
        name: gpu.name,
        memoryUtilization: gpu.mem ?? null,
        processorUtilization: gpu.proc ?? null,
        temperature: gpu.temperature ?? null,
        fanSpeed: gpu.fan_speed ?? null,
      })),
    };
  }

  private async probeApiAsync() {
    const response = await fetchGlancesAsync(this.url("/api/5/version"));
    if (response.ok) {
      const { version } = versionSchemaV5.parse(await response.json());
      return { version, apiVersion: 5 } as const;
    }
    if (response.status === 404) return null;
    if (response.status === 401 || response.status === 403) {
      const fallback = await this.getGlances4VersionAsync().catch(() => null);
      if (fallback && /^4\.\d[\w.+-]*$/.test(fallback.version)) return fallback;
    }
    throw new ResponseError(response);
  }

  private async getGlances4VersionAsync() {
    const response = await fetchGlancesAsync(this.url("/api/4/version"));
    if (!response.ok) throw new ResponseError(response);
    return { version: (await response.text()).trim().replace(/^"(.*)"$/, "$1"), apiVersion: 4 } as const;
  }

  private async detectApiAsync() {
    return (await this.probeApiAsync()) ?? (await this.getGlances4VersionAsync());
  }

  private async getCpuTempAsync(apiVersion: GlancesApiVersion, signal?: AbortSignal): Promise<number | undefined> {
    // CPU temperature is optional data, so a transport error or payload drift on
    // /sensors must not fail the whole getSystemInfoAsync() call.
    try {
      const response = await fetchGlancesAsync(this.url(`/api/${apiVersion}/sensors`), signal);
      if (!response.ok) return undefined;

      const sensors = schemas[apiVersion].sensors.parse(await response.json());
      return parseGlancesCpuTempFromSensors(sensors);
    } catch {
      return undefined;
    }
  }

  private async getSmartAsync(
    apiVersion: GlancesApiVersion,
    signal?: AbortSignal,
  ): Promise<SystemHealthMonitoring["smart"]> {
    // The SMART plugin is disabled by default (Glances answers 400), so a missing
    // or unexpected /smart response must not fail getSystemInfoAsync().
    try {
      const response = await fetchGlancesAsync(this.url(`/api/${apiVersion}/smart`), signal);
      if (!response.ok) return [];

      const devices = schemas[apiVersion].smart.parse(await response.json());
      return devices.flatMap(mapGlancesSmartDevice);
    } catch {
      return [];
    }
  }

  private async getAllStatsAsync(apiVersion: GlancesApiVersion) {
    const response = await fetchGlancesAsync(this.url(`/api/${apiVersion}/all`));
    if (!response.ok) throw new ResponseError(response);
    return schemas[apiVersion].all.parse(await response.json());
  }

  protected async testingAsync(_: IntegrationTestingInput): Promise<TestingResult> {
    if ((await this.probeApiAsync())?.apiVersion === 5) return { success: true };

    const response = await fetchGlancesAsync(this.url("/api/4/status"));
    if (!response.ok) return TestConnectionError.StatusResult(response);

    await cancelBodyAsync(response);
    return { success: true };
  }
}

// Glances is written in python and uses the following code to format uptime:
// from datetime import datetime
// uptime = datetime.now() - datetime.fromtimestamp(1773395580)
// str(uptime).split(".")[0]
// This results in one of the following formats:
// - 71 days, 9:51:35
// - 1 day, 9:50:23
// - 9:51:24
// - 0:22:02
// - 0:00:17
// See https://github.com/nicolargo/glances/blob/4139b10c5c3a98afc67a19ae67d66d2d94d7db6a/glances/plugins/uptime/__init__.py#L58
const regex = /^(?:(?<days>\d+) days?, )?(?<hours>\d+):(?<minutes>\d+):(?<seconds>\d+)$/m;

const cpuTotalSchema = z.number().min(0).max(100);
const cpuCoreSchema = z.object({ cpu_number: z.number().int().min(0), total: cpuTotalSchema });
const cpuCoreSchemaV5 = cpuCoreSchema.extend({ total: cpuTotalSchema.nullish() });

const allSchema = z.object({
  sensors: z.unknown().optional(),
  smart: z.unknown().optional(),
  percpu: z.array(cpuCoreSchema).catch([]).default([]),
  cpu: z.object({ total: cpuTotalSchema }).nullish(),
  mem: z
    .object({
      total: z.number().min(0),
      used: z.number().min(0),
    })
    .nullish(),
  network: z
    .array(
      z.object({
        bytes_sent_rate_per_sec: z.number().min(0).nullish(),
        bytes_recv_rate_per_sec: z.number().min(0).nullish(),
      }),
    )
    .catch([]),
  fs: z
    .array(
      z.object({
        device_name: z.string(),
        used: z.number().min(0),
        free: z.number().min(0),
        size: z.number().min(0).optional().catch(undefined),
        percent: z.number().min(0).max(100),
      }),
    )
    .nullish(),
  uptime: z
    .string()
    .regex(new RegExp(regex))
    .transform((uptime) => {
      const match = regex.exec(uptime);
      if (!match?.groups) {
        throw new Error(`Unable to parse uptime value '${uptime}' with regex.`);
      }

      const days = "days" in match.groups ? Number(match.groups.days) : undefined;
      const hours = "hours" in match.groups ? Number(match.groups.hours) : undefined;
      const minutes = "minutes" in match.groups ? Number(match.groups.minutes) : undefined;
      const seconds = "seconds" in match.groups ? Number(match.groups.seconds) : undefined;

      return dayjs.duration({ days, hours, minutes, seconds }).as("seconds");
    }),
  quicklook: z
    .object({
      cpu_name: z.string(),
    })
    .nullish(),
  gpu: z
    .array(
      z.object({
        gpu_id: z.string(),
        name: z.string(),
        mem: z.number().nullable().optional(),
        proc: z.number().nullable().optional(),
        temperature: z.number().nullable().optional(),
        fan_speed: z.number().nullable().optional(),
      }),
    )
    .nullish(),
});

const sensorsSchema = z.array(
  z.object({
    label: z.string(),
    value: z.number(),
    type: z.string().optional(),
  }),
);

// Glances 5 wraps list plugins as { data: [...] }.
const collectionSchemaV5 = <TOutput>(items: z.ZodType<TOutput>) =>
  z
    .object({ data: z.unknown() })
    .nullish()
    .transform((collection): unknown => collection?.data ?? undefined)
    .pipe(items);

const versionSchemaV5 = z.object({ version: z.string().trim().min(1) });

// Same output as allSchema, so both API versions share the mapping.
const allSchemaV5 = allSchema.extend({
  percpu: collectionSchemaV5(z.array(cpuCoreSchemaV5.nullable().catch(null))).catch([]),
  cpu: z
    .object({ total: cpuTotalSchema.nullish(), cpucore: z.number().int().positive().optional().catch(undefined) })
    .nullish(),
  network: collectionSchemaV5(
    z
      .array(
        z
          // The rates are bytes per second and null until Glances has two samples of an interface.
          .object({ bytes_sent: z.number().min(0).nullish(), bytes_recv: z.number().min(0).nullish() })
          .transform((network) => ({
            bytes_sent_rate_per_sec: network.bytes_sent,
            bytes_recv_rate_per_sec: network.bytes_recv,
          })),
      )
      .default([]),
  ),
  fs: collectionSchemaV5(allSchema.shape.fs),
  uptime: z
    .object({ seconds: z.number().min(0).nullish() })
    .nullish()
    .transform((uptime) => uptime?.seconds ?? null),
  gpu: collectionSchemaV5(allSchema.shape.gpu),
});

const sensorsSchemaV5 = collectionSchemaV5(sensorsSchema);

const cpuTempLabelPriority = ["CPU", "Package id 0"] as const;

export const parseGlancesCpuTempFromSensors = (sensors: z.infer<typeof sensorsSchema>): number | undefined => {
  const temperatureSensors = sensors.filter(
    (sensor) => sensor.type === "temperature_core" || sensor.type === "temperature",
  );

  for (const label of cpuTempLabelPriority) {
    const match = temperatureSensors.find((sensor) => sensor.label === label);
    if (match) {
      return match.value;
    }
  }

  const firstCore = temperatureSensors[0];
  if (firstCore) {
    return firstCore.value;
  }

  return undefined;
};

// Glances (pySMART) returns one object per disk: "DeviceName" is "<device> <model>",
// every other object value is a SMART attribute (ATA) or an NVMe health log entry.
const smartAttributeSchema = z.object({
  name: z.string().nullable().optional(),
  key: z.string().nullable().optional(),
  value: z.union([z.string(), z.number()]).nullable().optional(),
  raw: z.union([z.string(), z.number()]).nullable().optional(),
  when_failed: z.string().nullable().optional(),
});

const smartSchema = z.array(z.object({ DeviceName: z.string() }).catchall(z.unknown()));

// Glances 5 lists the attributes in an array instead of numbered keys.
const smartSchemaV5 = collectionSchemaV5(
  z.array(
    z
      .object({ name: z.string(), attributes: z.array(z.unknown()) })
      .transform(({ name, attributes }): z.infer<typeof smartSchema>[number] => ({ ...attributes, DeviceName: name })),
  ),
);

const schemas = {
  4: { all: allSchema, sensors: sensorsSchema, smart: smartSchema },
  5: { all: allSchemaV5, sensors: sensorsSchemaV5, smart: smartSchemaV5 },
};

const ataTemperatureNames = ["Temperature_Celsius", "Airflow_Temperature_Cel"] as const;

const mapGlancesSmartDevice = (device: z.infer<typeof smartSchema>[number]): SystemHealthMonitoring["smart"] => {
  const attributes = Object.values(device).flatMap((value) => {
    const result = smartAttributeSchema.safeParse(value);
    return result.success ? [result.data] : [];
  });

  // ATA: when_failed is "-" unless the attribute crossed its threshold. NVMe: critical warning bitmask.
  const failedAttributes = attributes
    .filter((attribute) => attribute.when_failed && attribute.when_failed !== "-")
    .flatMap((attribute) => attribute.name ?? attribute.key ?? []);
  const criticalWarningValue = attributes.find((attribute) => attribute.key === "criticalWarning")?.value;
  const criticalWarningCount = criticalWarningValue == null ? Number.NaN : Number(criticalWarningValue);
  const isNvme = Number.isFinite(criticalWarningCount);

  // Glances lists a device even when no health attribute was read (or all are hidden by hide_attributes).
  // Without ATA thresholds or an NVMe critical warning there is no verdict, so the widget shows N/A.
  const hasAtaThresholds = attributes.some((attribute) => typeof attribute.when_failed === "string");
  if (!hasAtaThresholds && !isNvme) return [];

  const hasCriticalWarning = isNvme && criticalWarningCount !== 0;
  const healthy = failedAttributes.length === 0 && !hasCriticalWarning;

  return [
    {
      deviceName: `/dev/${device.DeviceName.split(" ")[0]}`,
      temperature: getSmartTemperature(attributes),
      overallStatus: healthy ? "PASSED" : "FAILED",
      healthy,
      statusReason: getSmartStatusReason(failedAttributes, isNvme, hasCriticalWarning),
    },
  ];
};

const getSmartStatusReason = (
  failedAttributes: string[],
  isNvme: boolean,
  hasCriticalWarning: boolean,
): SystemHealthMonitoring["smart"][number]["statusReason"] => {
  if (failedAttributes.length > 0) return { type: "attributesFailed", attributes: failedAttributes };
  if (hasCriticalWarning) return { type: "criticalWarning" };
  return { type: isNvme ? "noCriticalWarning" : "attributesWithinThresholds" };
};

const getSmartTemperature = (attributes: z.infer<typeof smartAttributeSchema>[]): number | null => {
  const nvmeTemperature = attributes.find((attribute) => attribute.key === "_temperature")?.value;
  if (typeof nvmeTemperature === "number") return nvmeTemperature;

  for (const name of ataTemperatureNames) {
    // ATA raw values may carry extra data, e.g. "35 (Min/Max 20/45)".
    const raw = attributes.find((attribute) => attribute.name === name)?.raw;
    const temperature = Number.parseInt(String(raw ?? ""), 10);
    if (!Number.isNaN(temperature)) return temperature;
  }

  return null;
};
