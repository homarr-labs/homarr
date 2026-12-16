import dayjs from "dayjs";
import { z } from "zod/v4";

import { ResponseError } from "@homarr/common/server";
import { fetchWithTrustedCertificatesAsync } from "@homarr/core/infrastructure/http";

import type { IntegrationInput, IntegrationTestingInput } from "../base/integration";
import { Integration } from "../base/integration";
import type { SessionStore } from "../base/session-store";
import { createSessionStore } from "../base/session-store";
import { TestConnectionError } from "../base/test-connection/test-connection-error";
import type { TestingResult } from "../base/test-connection/test-connection-service";
import type { ISystemHealthMonitoringIntegration } from "../interfaces/health-monitoring/health-monitoring-integration";
import type { SystemHealthMonitoring } from "../types";

export class GlancesIntegration extends Integration implements ISystemHealthMonitoringIntegration {
  private readonly sessionStore: SessionStore<{ version: string; sensorsSplit?: boolean; smartSplit?: boolean }>;

  constructor(integration: IntegrationInput) {
    super(integration);
    this.sessionStore = createSessionStore(integration);
  }

  public async getSystemInfoAsync(): Promise<SystemHealthMonitoring> {
    let session = await this.sessionStore.getAsync();

    if (session == null) {
      await this.sessionStore.setAsync({
        version: await this.getGlancesVersionAsync(),
      });

      // update the store to re-use the values below.
      session = await this.sessionStore.getAsync();
    }

    if (session == null) throw new Error("Session was unexpectitly null");

    // Fetch in parallel until this peer has supplied the plugin in /all.
    // Only remember the response shape, never the readings themselves.
    const statsRequest = this.getAllStatsAsync();
    const sensorsController = session.sensorsSplit !== false ? new AbortController() : undefined;
    const smartController = session.smartSplit !== false ? new AbortController() : undefined;
    let sensorsRequest: Promise<number | undefined> | undefined;
    let smartRequest: Promise<SystemHealthMonitoring["smart"]> | undefined;
    if (sensorsController) sensorsRequest = this.getCpuTempAsync(sensorsController.signal);
    if (smartController) smartRequest = this.getSmartAsync(smartController.signal);

    const stats = await statsRequest.catch((error: unknown) => {
      sensorsController?.abort();
      smartController?.abort();
      throw error;
    });
    const sensors = sensorsSchema.safeParse(stats.sensors);
    const smartDevices = smartSchema.safeParse(stats.smart);
    const sensorsSplit = !sensors.success;
    const smartSplit = !smartDevices.success;

    if (sensors.success) {
      sensorsController?.abort();
      sensorsRequest = Promise.resolve(parseGlancesCpuTempFromSensors(sensors.data));
    } else sensorsRequest ??= this.getCpuTempAsync();
    if (smartDevices.success) {
      smartController?.abort();
      smartRequest = Promise.resolve(smartDevices.data.flatMap(mapGlancesSmartDevice));
    } else smartRequest ??= this.getSmartAsync();

    let sessionUpdate = Promise.resolve();
    if (session.sensorsSplit !== sensorsSplit || session.smartSplit !== smartSplit) {
      sessionUpdate = this.sessionStore.setAsync({
        ...session,
        sensorsSplit,
        smartSplit,
      });
    }
    const [cpuTemp, smart] = await Promise.all([sensorsRequest, smartRequest, sessionUpdate]);

    let network = null;
    if (stats.network.length > 0) {
      network = {
        down: stats.network.reduce((sum, net) => sum + net.bytes_recv_rate_per_sec, 0),
        up: stats.network.reduce((sum, net) => sum + net.bytes_sent_rate_per_sec, 0),
      };
    }
    return {
      cpuUtilization: stats.cpu?.total ?? null,
      cpuCores: stats.percpu.map((core) => ({ id: core.cpu_number, utilization: core.total })),
      memUsedInBytes: stats.mem?.used ?? null,
      memAvailableInBytes: stats.mem ? stats.mem.total - stats.mem.used : null,
      network,
      availablePkgUpdates: null,
      version: session.version,
      fileSystem: stats.fs.map((fileSystem) => ({
        deviceName: fileSystem.device_name,
        used: `${fileSystem.used}`,
        available: `${fileSystem.free}`,
        size: fileSystem.size,
        percentage: fileSystem.percent,
      })),
      uptime: stats.uptime.as("seconds"),
      rebootRequired: null,
      cpuModelName: stats.quicklook?.cpu_name ?? "Unknown",
      loadAverage: null,
      smart,
      cpuTemp,
      gpu: stats.gpu.map((gpu) => ({
        gpuId: gpu.gpu_id,
        name: gpu.name,
        memoryUtilization: gpu.mem ?? null,
        processorUtilization: gpu.proc ?? null,
        temperature: gpu.temperature ?? null,
        fanSpeed: gpu.fan_speed ?? null,
      })),
    };
  }

  private async getGlancesVersionAsync() {
    const response = await fetchWithTrustedCertificatesAsync(this.url("/api/4/version"));

    if (!response.ok) {
      throw new ResponseError(response);
    }

    return await response.text();
  }

  private async getCpuTempAsync(signal?: AbortSignal): Promise<number | undefined> {
    // CPU temperature is optional data, so a transport error or payload drift on
    // /api/4/sensors must not fail the whole getSystemInfoAsync() call.
    try {
      const response = await fetchWithTrustedCertificatesAsync(this.url("/api/4/sensors"), { signal });

      if (!response.ok) {
        return undefined;
      }

      const sensors = await sensorsSchema.parseAsync(await response.json());
      return parseGlancesCpuTempFromSensors(sensors);
    } catch {
      return undefined;
    }
  }

  private async getSmartAsync(signal?: AbortSignal): Promise<SystemHealthMonitoring["smart"]> {
    // The SMART plugin is disabled by default (Glances answers 400), so a missing
    // or unexpected /api/4/smart response must not fail getSystemInfoAsync().
    try {
      const response = await fetchWithTrustedCertificatesAsync(this.url("/api/4/smart"), { signal });

      if (!response.ok) {
        return [];
      }

      const devices = await smartSchema.parseAsync(await response.json());
      return devices.flatMap(mapGlancesSmartDevice);
    } catch {
      return [];
    }
  }

  private async getAllStatsAsync() {
    const response = await fetchWithTrustedCertificatesAsync(this.url("/api/4/all"));

    if (!response.ok) {
      throw new ResponseError(response);
    }

    return allSchema.parseAsync(await response.json());
  }

  protected async testingAsync(_: IntegrationTestingInput): Promise<TestingResult> {
    const response = await fetchWithTrustedCertificatesAsync(this.url("/api/4/status"), {
      headers: { "User-Agent": "Homarr" },
    });

    if (!response.ok) {
      return TestConnectionError.StatusResult(response);
    }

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

const allSchema = z.object({
  sensors: z.unknown().optional(),
  smart: z.unknown().optional(),
  percpu: z
    .array(z.object({ cpu_number: z.number().int().min(0), total: z.number().min(0).max(100) }))
    .catch([])
    .default([]),
  cpu: z
    .object({
      total: z.number().min(0).max(100),
    })
    .nullish(),
  mem: z
    .object({
      total: z.number().min(0),
      used: z.number().min(0),
    })
    .nullish(),
  network: z
    .array(
      z.object({
        bytes_sent_rate_per_sec: z.number().min(0),
        bytes_recv_rate_per_sec: z.number().min(0),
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
    .default([]),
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

      return dayjs.duration({ days, hours, minutes, seconds });
    }),
  quicklook: z
    .object({
      cpu_name: z.string(),
    })
    .optional(),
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
    .default([]),
});

const sensorsSchema = z.array(
  z.object({
    label: z.string(),
    value: z.number(),
    type: z.string().optional(),
  }),
);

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
