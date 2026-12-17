import { describe, expect, test } from "vitest";

import { cpuUsageColor, memoryUsageColor } from "../shared";

const mebibyte = 1024 * 1024;
const gibibyte = 1024 * mebibyte;

describe("memoryUsageColor", () => {
  test.each([
    { usageBytes: 876 * mebibyte, limitBytes: 60 * gibibyte, expected: "green" },
    { usageBytes: 2 * gibibyte, limitBytes: 4 * gibibyte, expected: "yellow" },
    { usageBytes: 3 * gibibyte, limitBytes: 4 * gibibyte, expected: "orange" },
    { usageBytes: 3.8 * gibibyte, limitBytes: 4 * gibibyte, expected: "red" },
    { usageBytes: 100 * mebibyte, limitBytes: 128 * mebibyte, expected: "orange" },
  ])("colors $usageBytes of $limitBytes bytes $expected", ({ usageBytes, limitBytes, expected }) => {
    expect(memoryUsageColor(usageBytes, limitBytes, "running")).toBe(expected);
  });

  test.each([
    { usageBytes: 100 * mebibyte, expected: "green" },
    { usageBytes: 200 * mebibyte, expected: "yellow" },
    { usageBytes: 400 * mebibyte, expected: "orange" },
    { usageBytes: 600 * mebibyte, expected: "red" },
  ])("falls back to fixed thresholds for $usageBytes bytes without a limit", ({ usageBytes, expected }) => {
    expect(memoryUsageColor(usageBytes, 0, "running")).toBe(expected);
  });

  test("colors a stopped container with no usage red", () => {
    expect(memoryUsageColor(0, 16 * gibibyte, "exited")).toBe("red");
  });
});

describe("cpuUsageColor", () => {
  test.each([
    { usage: 10, expected: "green" },
    { usage: 50, expected: "yellow" },
    { usage: 75, expected: "orange" },
    { usage: 95, expected: "red" },
  ])("colors $usage% $expected", ({ usage, expected }) => {
    expect(cpuUsageColor(usage, "running")).toBe(expected);
  });

  test("colors a stopped container with no usage red", () => {
    expect(cpuUsageColor(0, "exited")).toBe("red");
  });
});
