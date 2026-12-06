import { describe, expect, test } from "vitest";

import { recasaosSummarySchema, toSystemHealthMonitoring } from "../recasaos-summary";

// Real replies from a ReCasaOS box, adjusted to the final contract.
const fullSummary = {
  "schema": 1,
  "version": "0.4.95",
  "update": {
    "available": true,
    "latest": "0.5.282"
  },
  "uptime_seconds": 15822,
  "reboot_required": false,
  "load": {
    "1": 2.04,
    "5": 4.71,
    "15": 4.57
  },
  "cpu": {
    "model": "AMD Ryzen 9 5900X 12-Core Processor",
    "percent": 0.3,
    "cores": [
      1.1,
      0,
      0.2,
      0,
      0.7,
      0.2,
      0.7,
      0,
      0,
      0.2,
      0.2,
      0,
      0.5,
      0,
      0.9,
      0.2,
      0.2,
      0,
      0.7,
      0.2,
      0.2,
      0.2,
      0,
      0.5
    ],
    "temperature": null
  },
  "memory": {
    "total": 67378257920,
    "used": 2427498496,
    "available": 64323436544
  },
  "network": {
    "up": 0,
    "down": 0
  },
  "gpu": [],
  "volumes": [
    {
      "name": "System",
      "mount_point": "/",
      "size": 10737418240,
      "used": 1073741824,
      "available": 9663676416
    }
  ],
  "disks": [
    {
      "name": "vda",
      "model": "System",
      "temperature": null,
      "smart": "unavailable",
      "healthy": true
    },
    {
      "name": "vdb",
      "model": null,
      "temperature": null,
      "smart": "unavailable",
      "healthy": true
    }
  ],
  "errors": []
};

const partialSummary = {
  "schema": 1,
  "version": "0.4.95",
  "update": {
    "available": true,
    "latest": "0.5.282"
  },
  "uptime_seconds": 15824,
  "reboot_required": false,
  "load": {
    "1": 1.88,
    "5": 4.63,
    "15": 4.55
  },
  "cpu": {
    "model": "AMD Ryzen 9 5900X 12-Core Processor",
    "percent": 0.4,
    "cores": [
      1.4,
      0,
      0,
      0,
      2.9,
      0,
      0,
      0,
      1.4,
      0.7,
      0.7,
      0,
      0,
      0.7,
      1.4,
      0,
      0,
      0,
      0.7,
      1.4,
      0,
      0,
      0,
      0
    ],
    "temperature": null
  },
  "memory": {
    "total": 67378257920,
    "used": 2393657344,
    "available": 64357277696
  },
  "network": {
    "up": 0,
    "down": 0
  },
  "gpu": [],
  "volumes": [],
  "disks": [],
  "errors": [
    "disks",
    "storage"
  ]
};

const map = (overrides: Record<string, unknown> = {}) =>
  toSystemHealthMonitoring(recasaosSummarySchema.parse({ ...fullSummary, ...overrides }));
const cpuWith = (extra: Record<string, unknown>) => ({ ...fullSummary.cpu, ...extra });

describe("ReCasaOS summary", () => {
  test("maps a full summary", () => {
    const result = toSystemHealthMonitoring(recasaosSummarySchema.parse(fullSummary));

    expect(result).toMatchObject({
      version: "0.4.95",
      cpuModelName: "AMD Ryzen 9 5900X 12-Core Processor",
      cpuUtilization: 0.3,
      memUsedInBytes: 2427498496,
      memAvailableInBytes: 64323436544,
      uptime: 15822,
      loadAverage: { "1min": 2.04, "5min": 4.71, "15min": 4.57 },
      network: { up: 0, down: 0 },
      rebootRequired: false,
      availablePkgUpdates: 1,
      cpuTemp: undefined,
      fileSystem: [
        { deviceName: "System", used: "1073741824", available: "9663676416", size: 10737418240, percentage: 10 },
      ],
      gpu: [],
    });
    expect(result.cpuCores).toHaveLength(24);
    expect(result.cpuCores?.[0]).toEqual({ id: 0, utilization: 1.1 });
    expect(result.smart).toHaveLength(2);
    expect(result.smart[1]).toEqual({
      deviceName: "vdb",
      temperature: null,
      overallStatus: "unavailable",
      healthy: true,
    });
  });

  test("keeps a partial summary", () => {
    const result = toSystemHealthMonitoring(recasaosSummarySchema.parse(partialSummary));

    expect(result.fileSystem).toEqual([]);
    expect(result.smart).toEqual([]);
  });

  test.each([{ cpu: null }, { memory: null }])("throws when CPU and memory usage are missing (%o)", (overrides) => {
    expect(() => map(overrides)).toThrow(/could not read CPU and memory usage/);
  });

  test("reads missing parts as empty", () => {
    expect(map({ version: null }).version).toBe("");
    expect(map({ update: null }).availablePkgUpdates).toBe(0);
    expect(map({ update: { available: false, latest: null } }).availablePkgUpdates).toBe(0);
    expect(map({ uptime_seconds: null }).uptime).toBe(0);
    expect(map({ load: null }).loadAverage).toBeNull();
    expect(map({ network: null }).network).toBeNull();
    expect(map({ cpu: cpuWith({ model: null }) }).cpuModelName).toBe("");
    expect(map({ cpu: cpuWith({ temperature: 41 }) }).cpuTemp).toBe(41);
  });

  test("computes GPU memory without dividing by zero", () => {
    const gpu = {
      id: "0000:00:02.0",
      name: "Intel UHD 630",
      vendor: "intel",
      load: 8,
      memory_used: 0,
      memory_total: 0,
      temperature: null,
    };

    expect(map({ gpu: [gpu] }).gpu[0]).toEqual({
      gpuId: "0000:00:02.0",
      name: "Intel UHD 630",
      processorUtilization: 8,
      memoryUtilization: 0,
      temperature: null,
      fanSpeed: null,
    });
    expect(map({ gpu: [{ ...gpu, memory_used: 2147483648, memory_total: 8589934592 }] }).gpu[0]?.memoryUtilization).toBe(
      25,
    );
    expect(map({ gpu: [{ ...gpu, load: null, memory_used: null, memory_total: null }] }).gpu[0]).toMatchObject({
      processorUtilization: 0,
      memoryUtilization: 0,
    });
  });

  test("reads missing CPU cores as none", () => {
    expect(map({ cpu: cpuWith({ cores: null }) }).cpuCores).toEqual([]);
  });

  test("gives zero percent for an empty volume", () => {
    const volume = { ...fullSummary.volumes[0], size: 0, used: 0, available: 0 };

    expect(map({ volumes: [volume] }).fileSystem[0]?.percentage).toBe(0);
  });

  test("schema accepts forward-compatible replies", () => {
    const disk = { ...fullSummary.disks[0], serial: "new-field" };

    expect(recasaosSummarySchema.safeParse({ ...fullSummary, apps: 3 }).success).toBe(true);
    expect(recasaosSummarySchema.safeParse({ ...fullSummary, disks: [disk] }).success).toBe(true);
    expect(recasaosSummarySchema.safeParse({ ...fullSummary, disks: [{ ...disk, model: null }] }).success).toBe(true);
    expect(recasaosSummarySchema.safeParse({ ...fullSummary, errors: ["something-new"] }).success).toBe(true);
    expect(recasaosSummarySchema.safeParse({ ...fullSummary, gpu: null }).success).toBe(true);
  });

  test("schema rejects other versions", () => {
    const { schema: _schema, ...withoutSchema } = fullSummary;

    expect(recasaosSummarySchema.safeParse({ ...fullSummary, schema: 2 }).success).toBe(false);
    expect(recasaosSummarySchema.safeParse(withoutSchema).success).toBe(false);
  });
});
