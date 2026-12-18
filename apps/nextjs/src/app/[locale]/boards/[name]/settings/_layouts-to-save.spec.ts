import { describe, expect, it } from "vitest";

import { getLayoutsToSave } from "./_layouts-to-save";

const mobile = { id: "mobile", name: "Mobile", breakpoint: 0 };
const base = { id: "base", name: "Base", breakpoint: 768 };
const wide = { id: "wide", name: "Wide", breakpoint: 1400 };
const tablet = { id: "tablet", name: "Tablet", breakpoint: 900 };

describe("getLayoutsToSave", () => {
  it("keeps a layout another session added after the form loaded", () => {
    const loadedLayouts = [mobile, base, wide];
    const submittedLayouts = [mobile, base, { ...wide, name: "Wide screen" }];

    const layouts = getLayoutsToSave(submittedLayouts, loadedLayouts, [mobile, base, tablet, wide]);

    expect(layouts).toEqual([mobile, base, { ...wide, name: "Wide screen" }, tablet]);
  });

  it("still removes a layout that was removed in the form", () => {
    const layouts = getLayoutsToSave([mobile, base], [mobile, base, wide], [mobile, base, wide]);

    expect(layouts).toEqual([mobile, base]);
  });

  it("keeps the submitted values of loaded layouts", () => {
    const renamedBase = { ...base, name: "Desktop" };

    const layouts = getLayoutsToSave([mobile, renamedBase], [mobile, base], [mobile, { ...base, name: "Other" }]);

    expect(layouts).toEqual([mobile, renamedBase]);
  });
});
