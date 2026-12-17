import { describe, expect, it } from "vitest";

import { hasDrawableHistory } from "./history";

describe("hasDrawableHistory", () => {
  it.each([
    [[], false],
    [[5], false],
    [[null, null], false],
    [[5, null, 7], false],
    [[0, 0], true],
    [[null, 5, 7], true],
  ])("%j -> %s", (history, expected) => {
    expect(hasDrawableHistory(history)).toBe(expected);
  });
});
