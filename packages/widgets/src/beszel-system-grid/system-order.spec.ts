import { describe, expect, test } from "vitest";

import { applyBeszelSystemOrder, flattenBeszelOrderSystems } from "./system-order";

describe("applyBeszelSystemOrder", () => {
  const systems = [
    { rowKey: "i1:s1", name: "alpha" },
    { rowKey: "i1:s2", name: "beta" },
    { rowKey: "i2:s3", name: "gamma" },
  ];
  const keys = (order: string[] | undefined) => applyBeszelSystemOrder(systems, order).map((s) => s.rowKey);

  test("keeps automatic order when no order is configured", () => {
    expect(keys(undefined)).toEqual(["i1:s1", "i1:s2", "i2:s3"]);
    expect(keys([])).toEqual(["i1:s1", "i1:s2", "i2:s3"]);
  });

  test("orders listed systems first in the configured order", () => {
    expect(keys(["i2:s3", "i1:s1"])).toEqual(["i2:s3", "i1:s1", "i1:s2"]);
  });

  test("appends unlisted systems after listed ones, keeping their relative order", () => {
    expect(keys(["i1:s2"])).toEqual(["i1:s2", "i1:s1", "i2:s3"]);
  });

  test("ignores order entries for systems that no longer exist", () => {
    expect(keys(["gone:s9", "i2:s3"])).toEqual(["i2:s3", "i1:s1", "i1:s2"]);
  });

  test("does not mutate the input array", () => {
    const input = [...systems];
    applyBeszelSystemOrder(systems, ["i2:s3", "i1:s2", "i1:s1"]);
    expect(systems).toEqual(input);
  });
});

describe("flattenBeszelOrderSystems", () => {
  test("builds integration-qualified keys and sorts by name", () => {
    const items = flattenBeszelOrderSystems([
      {
        integrationId: "i1",
        integrationName: "Hub",
        systems: [
          { id: "s2", name: "zeta", status: "up" },
          { id: "s1", name: "alpha", status: "down" },
        ],
      },
      { integrationId: "i2", integrationName: "Other", systems: [{ id: "s3", name: "mid", status: "up" }] },
    ]);
    expect(items.map((item) => item.rowKey)).toEqual(["i1:s1", "i2:s3", "i1:s2"]);
    expect(items[0]).toMatchObject({ name: "alpha", status: "down", integrationName: "Hub" });
  });

  test("returns an empty list for no results", () => {
    expect(flattenBeszelOrderSystems([])).toEqual([]);
  });
});
