import { describe, expect, test } from "vitest";

import { storageDeviceNamesMatch } from "@homarr/common/storage";

import { recasaosSummarySchema, toSystemHealthMonitoring } from "../recasaos-summary";
import { fullSummary } from "./full-summary.fixture";

const partialSummary = {
  schema: 1,
  version: "0.4.95",
  update: {
    available: true,
    latest: "0.5.282",
  },
  uptime_seconds: 15824,
  reboot_required: false,
  load: {
    "1": 1.88,
    "5": 4.63,
    "15": 4.55,
  },
  cpu: {
    model: "AMD Ryzen 9 5900X 12-Core Processor",
    percent: 0.4,
    cores: [1.4, 0, 0, 0, 2.9, 0, 0, 0, 1.4, 0.7, 0.7, 0, 0, 0.7, 1.4, 0, 0, 0, 0.7, 1.4, 0, 0, 0, 0],
    temperature: null,
  },
  memory: {
    total: 67378257920,
    used: 2393657344,
    available: 64357277696,
  },
  network: {
    up: 0,
    down: 0,
  },
  gpu: [],
  volumes: [],
  disks: [],
  errors: ["disks", "storage"],
};

const map = (overrides: Record<string, unknown> = {}) =>
  toSystemHealthMonitoring(recasaosSummarySchema.parse({ ...fullSummary, ...overrides }));
const cpuWith = (extra: Record<string, unknown>) => ({ ...fullSummary.cpu, ...extra });

const smartShownFor = (result: ReturnType<typeof map>) =>
  result.fileSystem.map(({ deviceName }) => ({
    volume: deviceName,
    healthy: result.smart.find((entry) => storageDeviceNamesMatch(entry.deviceName, deviceName))?.healthy,
  }));

describe("ReCasaOS summary", () => {
  test("maps a full summary", () => {
    const result = toSystemHealthMonitoring(recasaosSummarySchema.parse(fullSummary));

    expect(result).toMatchObject({
      version: "0.4.95",
      cpuModelName: "AMD Ryzen 9 5900X 12-Core Processor",
      cpuUtilization: 0.3,
      memUsedInBytes: 2427498496,
      memAvailableInBytes: 64950759424,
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
    expect(result.smart).toEqual([
      {
        deviceName: "System",
        physicalDeviceName: "vda",
        temperature: null,
        overallStatus: "unavailable",
        healthy: null,
      },
      { deviceName: "vdb", physicalDeviceName: "vdb", temperature: null, overallStatus: "unavailable", healthy: null },
    ]);
  });

  test("never reports negative available memory", () => {
    expect(map({ memory: { total: 100, used: 150, available: 0 } }).memAvailableInBytes).toBe(0);
  });

  test("an unhealthy disk makes its volume unhealthy", () => {
    const disks = [{ name: "vda", temperature: 61, smart: "failed", healthy: false }];

    expect(map({ disks }).smart).toEqual([
      { deviceName: "System", physicalDeviceName: "vda", temperature: 61, overallStatus: "failed", healthy: false },
    ]);
  });

  test("a volume without a matching disk leaves physical drives separate", () => {
    const { disk: _disk, ...withoutDisk } = fullSummary.volumes[0] ?? { disk: "" };

    const drives = [{ deviceName: "vda" }, { deviceName: "vdb" }];
    expect(map({ volumes: [{ ...fullSummary.volumes[0], disk: "sdz" }] }).smart).toMatchObject(drives);
    expect(map({ volumes: [withoutDisk] }).smart).toMatchObject(drives);
  });

  test("two volumes with the same name keep their own SMART status", () => {
    const volume = { name: "Backup", size: 100, used: 10, available: 90 };
    const volumes = [
      { ...volume, mount_point: "/media/first", disk: "vda" },
      { ...volume, mount_point: "/media/second", disk: "vdb" },
    ];
    const disks = [
      { name: "vda", temperature: 30, smart: "passed", healthy: true },
      { name: "vdb", temperature: 61, smart: "failed", healthy: false },
    ];
    const result = map({ volumes, disks });

    expect(result.fileSystem.map((fileSystem) => fileSystem.deviceName)).toEqual([
      "Backup (/media/first)",
      "Backup (/media/second)",
    ]);
    expect(result.smart).toEqual([
      {
        deviceName: "Backup (/media/first)",
        physicalDeviceName: "vda",
        temperature: 30,
        overallStatus: "passed",
        healthy: true,
      },
      {
        deviceName: "Backup (/media/second)",
        physicalDeviceName: "vdb",
        temperature: 61,
        overallStatus: "failed",
        healthy: false,
      },
    ]);
  });

  const sizes = { size: 100, used: 10, available: 90 };

  test("volumes named like partitions of one disk but on two disks each show their own SMART result", () => {
    const volumes = [
      { ...sizes, name: "sda1", mount_point: "/media/a", disk: "sdb" },
      { ...sizes, name: "sda2", mount_point: "/media/b", disk: "sdc" },
    ];
    const disks = [
      { name: "sdb", temperature: 30, smart: "passed", healthy: true },
      { name: "sdc", temperature: 61, smart: "failed", healthy: false },
    ];
    const result = map({ volumes, disks });

    expect(smartShownFor(result)).toEqual([
      { volume: "sda1 (/media/a)", healthy: true },
      { volume: "sda2 (/media/b)", healthy: false },
    ]);
  });

  test("partitions of the same disk keep their names and share their disk's SMART result", () => {
    const volumes = [
      { ...sizes, name: "sda1", mount_point: "/media/a", disk: "sda" },
      { ...sizes, name: "sda2", mount_point: "/media/b", disk: "sda" },
      { ...sizes, name: "nvme0n1p1", mount_point: "/media/c", disk: "nvme0n1" },
    ];
    const disks = [
      { name: "sda", temperature: 61, smart: "failed", healthy: false },
      { name: "nvme0n1", temperature: 40, smart: "passed", healthy: true },
    ];
    const result = map({ volumes, disks });

    expect(smartShownFor(result)).toEqual([
      { volume: "sda1", healthy: false },
      { volume: "sda2", healthy: false },
      { volume: "nvme0n1p1", healthy: true },
    ]);
  });

  test.each([
    {
      volumes: [
        { name: "Backup", mount_point: "/a", disk: "vda" },
        { name: "Backup", mount_point: "/b", disk: "vdb" },
        { name: "Backup (/a)", mount_point: "/c", disk: "vdc" },
      ],
      expected: ["Backup (/a) 2", "Backup (/b)", "Backup (/a)"],
    },
    {
      volumes: [
        { name: "Backup", mount_point: null, disk: "vda" },
        { name: "Backup", mount_point: "/b", disk: "vdb" },
        { name: "Backup (1)", mount_point: "/c", disk: "vdc" },
      ],
      expected: ["Backup (1) 2", "Backup (/b)", "Backup (1)"],
    },
  ])("a generated name never takes another volume's name ($expected)", ({ volumes, expected }) => {
    const disks = ["vda", "vdb", "vdc"].map((name, index) => ({
      name,
      temperature: 30 + index,
      smart: "passed",
      healthy: true,
    }));
    const result = map({ volumes: volumes.map((volume) => ({ ...volume, ...sizes })), disks });

    expect(result.fileSystem.map((fileSystem) => fileSystem.deviceName)).toEqual(expected);
    expect(result.smart.map((entry) => [entry.deviceName, entry.temperature])).toEqual([
      [expected[0], 30],
      [expected[1], 31],
      [expected[2], 32],
    ]);
  });

  test("keeps a partial summary", () => {
    const result = toSystemHealthMonitoring(recasaosSummarySchema.parse(partialSummary));

    expect(result.fileSystem).toEqual([]);
    expect(result.smart).toEqual([]);
  });

  test.each([{ cpu: null }, { memory: null }])("keeps independent readings when usage is missing (%o)", (overrides) => {
    const result = map(overrides);
    expect(result.cpuUtilization).toBe(overrides.cpu === null ? null : fullSummary.cpu.percent);
    expect(result.memUsedInBytes).toBe(overrides.memory === null ? null : fullSummary.memory.used);
    expect(result.fileSystem).toHaveLength(1);
  });

  test("reads missing parts as empty", () => {
    expect(map({ version: null }).version).toBe("");
    expect(map({ update: null }).availablePkgUpdates).toBeNull();
    expect(map({ update: { available: false, latest: null } }).availablePkgUpdates).toBe(0);
    expect(map({ uptime_seconds: null }).uptime).toBeNull();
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
      memoryUtilization: null,
      temperature: null,
      fanSpeed: null,
    });
    expect(
      map({ gpu: [{ ...gpu, memory_used: 2147483648, memory_total: 8589934592 }] }).gpu[0]?.memoryUtilization,
    ).toBe(25);
  });

  test("keeps a GPU temperature without inventing load or memory figures", () => {
    const gpu = {
      id: "0000:01:00.0",
      name: "Radeon",
      vendor: "amd",
      load: null,
      memory_used: null,
      memory_total: null,
      temperature: 50,
    };

    expect(map({ gpu: [gpu] }).gpu).toMatchObject([
      { processorUtilization: null, memoryUtilization: null, temperature: 50 },
    ]);
    expect(map({ gpu: [{ ...gpu, temperature: null, memory_used: 0, memory_total: 0 }] }).gpu).toEqual([]);
    expect(map({ gpu: [{ ...gpu, load: 5 }] }).gpu).toHaveLength(1);
    expect(map({ gpu: [{ ...gpu, memory_used: 1, memory_total: 4 }] }).gpu[0]?.memoryUtilization).toBe(25);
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
    expect(recasaosSummarySchema.safeParse({ ...fullSummary, gpu: null }).success).toBe(true);
  });

  test("schema rejects other versions", () => {
    const { schema: _schema, ...withoutSchema } = fullSummary;

    expect(recasaosSummarySchema.safeParse({ ...fullSummary, schema: 2 }).success).toBe(false);
    expect(recasaosSummarySchema.safeParse(withoutSchema).success).toBe(false);
  });
});
