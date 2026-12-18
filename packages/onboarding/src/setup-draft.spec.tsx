// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { clearSetupDraft, useSetupDraftValue } from "./setup-draft";

let setAnalyticsEnabled: (value: boolean) => void = () => undefined;

const AnalyticsChoice = () => {
  const [analyticsEnabled, setValue] = useSetupDraftValue("analyticsEnabled", true);
  setAnalyticsEnabled = setValue;
  return <span>{analyticsEnabled ? "on" : "off"}</span>;
};

const renderChoice = () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<AnalyticsChoice />));
  return { container, unmount: () => act(() => root.unmount()) };
};

describe("useSetupDraftValue", () => {
  afterEach(() => window.sessionStorage.clear());

  it("keeps a turned-off choice when setup is loaded again", () => {
    const firstLoad = renderChoice();
    act(() => setAnalyticsEnabled(false));
    firstLoad.unmount();

    const secondLoad = renderChoice();

    expect(secondLoad.container.textContent).toBe("off");
    secondLoad.unmount();
  });

  it("starts from the default after setup clears the draft", () => {
    const firstLoad = renderChoice();
    act(() => setAnalyticsEnabled(false));
    firstLoad.unmount();
    clearSetupDraft();

    const secondLoad = renderChoice();

    expect(secondLoad.container.textContent).toBe("on");
    secondLoad.unmount();
  });
});
