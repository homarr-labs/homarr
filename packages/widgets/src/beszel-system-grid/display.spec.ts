import { describe, expect, test } from "vitest";

import { isBeszelGpuMetricApplicable, isBeszelGridMetricVisible } from "./display";

describe("Beszel grid metric visibility", () => {
  test("honors compact configuration", () => {
    expect(isBeszelGridMetricVisible(false, false)).toBe(false);
    expect(isBeszelGridMetricVisible(true, false)).toBe(true);
  });

  test("forces configured-off metrics in advanced mode when applicable", () => {
    expect(isBeszelGridMetricVisible(false, true)).toBe(true);
    expect(isBeszelGridMetricVisible(false, true, false)).toBe(false);
  });
});

describe("Beszel GPU metric applicability", () => {
  const row = (gpu: number, reportedGpu?: boolean) => ({
    gpu,
    reportedMetrics:
      reportedGpu === undefined
        ? undefined
        : { sample: true, cores: true, gpu: reportedGpu, netBytes: true, services: true },
  });

  test("keeps a GPU that reported exactly 0% visible instead of hiding it", () => {
    expect(isBeszelGpuMetricApplicable(row(0, true))).toBe(true);
  });

  test("keeps showing nonzero GPU values", () => {
    expect(isBeszelGpuMetricApplicable(row(42, true))).toBe(true);
  });

  test("hides systems that did not report a GPU", () => {
    expect(isBeszelGpuMetricApplicable(row(0, false))).toBe(false);
  });

  test("falls back to the raw value for rows without reportedMetrics", () => {
    expect(isBeszelGpuMetricApplicable(row(0))).toBe(false);
    expect(isBeszelGpuMetricApplicable(row(12))).toBe(true);
  });
});
