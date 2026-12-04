// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { WidgetComponentProps } from "../definition";
import NotificationsWidget from "./component";

const mocks = vi.hoisted(() => {
  const queryState = {
    data: [],
    isPending: false,
    isFetching: false,
    refetch: vi.fn(),
  };

  return {
    queryState,
    useNotificationsQuery: vi.fn(() => queryState),
    showErrorNotification: vi.fn(),
  };
});

vi.mock("@homarr/api/client", () => ({
  clientApi: {
    widget: {
      notifications: {
        getNotifications: { useQuery: mocks.useNotificationsQuery },
        deleteNotification: {
          useMutation: () => ({ isPending: false, mutate: vi.fn() }),
        },
      },
    },
    useUtils: () => ({
      widget: {
        notifications: {
          getNotifications: { invalidate: vi.fn() },
        },
      },
    }),
  },
}));

vi.mock("@homarr/auth/client", () => ({
  useIntegrationsWithInteractAccess: () => [],
}));

vi.mock("@homarr/notifications", () => ({
  showErrorNotification: mocks.showErrorNotification,
}));

vi.mock("@homarr/boards/context", () => ({
  useOptionalBoard: () => undefined,
}));

vi.mock("@homarr/common", () => ({
  useTimeAgo: () => "now",
}));

vi.mock("@homarr/translation/client", () => ({
  useI18n: (namespace: string) => (key: string) => {
    const translations: Record<string, string> = {
      refreshFailed: "Could not refresh notifications",
      refreshFailedMessage: "The notifications could not be refreshed. Please try again.",
      "action.refresh": "Refresh",
      "action.loading": "Loading",
      error: "Error",
      noItems: "No notifications",
    };
    if (namespace === "common") {
      return translations[key] ?? key;
    }
    return translations[key] ?? key;
  },
}));

vi.mock("@homarr/ui", () => ({
  iconSizes: { xs: {}, md: {} },
}));

vi.mock("../common/application-url", () => ({
  getSafeApplicationUrl: () => null,
  SAFE_NEW_TAB_REL: "noopener noreferrer",
}));

vi.mock("../common/query-state", () => ({
  getUsableWidgetQueryData: (query: { data: unknown }) => query.data,
}));

vi.mock("./notification-body", () => ({
  NotificationBody: ({ body }: { body: string }) => body,
}));

vi.mock("./display", () => ({
  getNotificationDisplay: () => ({ showLogos: false, showSource: false, bodyLineClamp: 2 }),
}));

const widgetProps: WidgetComponentProps<"notifications"> = {
  options: { hideLogos: false, messageFormat: "auto" },
  integrationIds: ["gotify"],
  itemId: undefined,
  boardId: undefined,
  isEditMode: false,
  setOptions: () => undefined,
  width: 240,
  height: 180,
  displayMode: "compact",
};

describe("NotificationsWidget refresh", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryState.data = [];
    mocks.queryState.isPending = false;
    mocks.queryState.isFetching = false;
    mocks.queryState.refetch.mockResolvedValue({ status: "success" });

    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      media: "",
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }));

    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  test("refetches with throwOnError and reports failures", async () => {
    await act(() =>
      root.render(
        <MantineProvider env="test">
          <NotificationsWidget {...widgetProps} />
        </MantineProvider>,
      ),
    );

    const refreshButton = host.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]');
    expect(refreshButton).not.toBeNull();
    if (!refreshButton) throw new Error("Refresh button was not rendered");
    await act(() => refreshButton.click());

    expect(mocks.queryState.refetch).toHaveBeenCalledWith({ throwOnError: true });
    expect(mocks.showErrorNotification).not.toHaveBeenCalled();

    mocks.queryState.refetch.mockRejectedValueOnce(new Error("Refresh failed"));
    const refreshButtonAfterFailure = host.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]');
    expect(refreshButtonAfterFailure).not.toBeNull();
    if (!refreshButtonAfterFailure) throw new Error("Refresh button was not rendered");
    await act(() => refreshButtonAfterFailure.click());

    expect(mocks.showErrorNotification).toHaveBeenCalledWith({
      title: "Could not refresh notifications",
      message: "The notifications could not be refreshed. Please try again.",
    });
  });
});
