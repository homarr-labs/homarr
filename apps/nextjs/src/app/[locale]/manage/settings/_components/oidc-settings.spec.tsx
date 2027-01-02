// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { RouterOutputs } from "@homarr/api";

import messages from "../../../../../../../../packages/translation/src/lang/en.json";
import { OidcSettings } from "./oidc-settings";

const mocks = vi.hoisted(() => ({ useMutation: vi.fn(), mutate: vi.fn() }));

vi.mock("@homarr/api/client", () => ({
  clientApi: { serverSettings: { testOidcDiscovery: { useMutation: mocks.useMutation } } },
}));

const callbackUrl = "https://homarr.example.com/api/auth/callback/oidc";
const discoveryUrl = "https://auth.example.com/.well-known/openid-configuration";

describe("OidcSettings", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    Reflect.deleteProperty(navigator, "clipboard");
    vi.unstubAllGlobals();
  });

  const renderAsync = async (options: {
    isEnabled?: boolean;
    data?: RouterOutputs["serverSettings"]["testOidcDiscovery"];
    isError?: boolean;
  }) => {
    mocks.useMutation.mockReturnValue({
      mutate: mocks.mutate,
      isPending: false,
      data: options.data,
      isError: options.isError ?? false,
    });
    await act(async () =>
      root.render(
        <NextIntlClientProvider locale="en" messages={messages}>
          <MantineProvider>
            <OidcSettings callbackUrl={callbackUrl} isEnabled={options.isEnabled ?? true} />
          </MantineProvider>
        </NextIntlClientProvider>,
      ),
    );
  };

  const findTestButton = () =>
    Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Test discovery");
  const clickCopyAsync = async () =>
    await act(async () => host.querySelector<HTMLButtonElement>("button[aria-label='Copy']")?.click());

  test("shows and copies the callback url", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await renderAsync({});

    expect(host.querySelector("input")?.value).toBe(callbackUrl);
    await clickCopyAsync();

    expect(writeText).toHaveBeenCalledWith(callbackUrl);
    expect(host.querySelector("button[aria-label='Copied']")).not.toBeNull();
  });

  test("asks to copy manually when the clipboard is unavailable", async () => {
    await renderAsync({});
    await clickCopyAsync();

    expect(host.textContent).toContain("Could not copy. Select the URL and copy it manually.");
  });

  test("starts the discovery test and shows what it found", async () => {
    await renderAsync({
      data: {
        success: true,
        discoveryUrl,
        issuer: "https://auth.example.com",
        endpoints: {
          authorization_endpoint: "https://auth.example.com/authorize",
          token_endpoint: "https://auth.example.com/token",
          userinfo_endpoint: "https://auth.example.com/userinfo",
        },
      },
    });
    await act(async () => findTestButton()?.click());

    expect(mocks.mutate).toHaveBeenCalledOnce();
    const alertText = host.querySelector("[role='alert']")?.textContent;
    expect(alertText).toContain("Discovery document is valid");
    expect(alertText).toContain("https://auth.example.com/authorize");
    expect(alertText).toContain("https://auth.example.com/token");
    expect(alertText).toContain("https://auth.example.com/userinfo");
  });

  test.each([
    [{ reason: "timeout" }, "did not respond in time"],
    [{ reason: "requestFailed", details: "self-signed certificate" }, "self-signed certificate"],
    [{ reason: "unexpectedStatus", status: 404 }, "responded with 404"],
    [{ reason: "invalidDocument" }, "not a valid discovery document"],
    [
      { reason: "issuerMismatch", expectedIssuer: "https://one.example", actualIssuer: "https://two.example" },
      "AUTH_OIDC_ISSUER is https://one.example, but the discovery document contains the issuer https://two.example",
    ],
    [{ reason: "missingEndpoints", endpoints: ["token_endpoint"] }, "token_endpoint"],
  ] as const)("explains the failure %o", async (failure, expectedText) => {
    await renderAsync({
      data: { success: false, discoveryUrl, ...failure } as RouterOutputs["serverSettings"]["testOidcDiscovery"],
    });

    const alertText = host.querySelector("[role='alert']")?.textContent;
    expect(alertText).toContain("Discovery test failed");
    expect(alertText).toContain(expectedText);
    expect(alertText).toContain(discoveryUrl);
  });

  test("shows an error when the test could not be run", async () => {
    await renderAsync({ isError: true });

    expect(host.querySelector("[role='alert']")?.textContent).toContain("The test could not be run");
  });

  test("shows the callback url but no test button while OIDC is not enabled", async () => {
    await renderAsync({ isEnabled: false });

    expect(host.querySelector("input")?.value).toBe(callbackUrl);
    expect(findTestButton()).toBeUndefined();
    expect(host.textContent).toContain("Add oidc to AUTH_PROVIDERS");
  });
});
