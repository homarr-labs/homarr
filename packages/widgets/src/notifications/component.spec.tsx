// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { WidgetComponentProps } from "../definition";
import NotificationsWidget from "./component";

const mocks = vi.hoisted(() => ({
  queryState: {
    data: [] as unknown[],
    isPending: false,
    isFetching: false,
  },
  deleteNotification: vi.fn(),
  invalidateNotifications: vi.fn(),
  showErrorNotification: vi.fn(),
}));

const createNotificationData = (gotifyIds = ["gotify-message"]) => [
  {
    integration: { id: "gotify", name: "Gotify", kind: "gotify" },
    data: gotifyIds.map((id) => ({ id, title: id, body: id, time: new Date(), href: null })),
  },
  {
    integration: { id: "home-assistant", name: "Home Assistant", kind: "homeAssistant" },
    data: [{ id: "ha-message", title: "HA message", body: "HA message", time: new Date(), href: null }],
  },
  {
    integration: { id: "restricted-gotify", name: "Restricted Gotify", kind: "gotify" },
    data: [{ id: "restricted-message", title: "Restricted", body: "Restricted", time: new Date(), href: null }],
  },
  {
    integration: { id: "unsupported", name: "Unsupported", kind: "mock" },
    data: [{ id: "unsupported-message", title: "Unsupported", body: "Unsupported", time: new Date(), href: null }],
  },
];

vi.mock("@homarr/api/client", () => ({
  clientApi: {
    widget: {
      notifications: {
        getNotifications: { useQuery: () => mocks.queryState },
        deleteNotification: { useMutation: () => ({ isPending: false, mutate: vi.fn() }) },
      },
    },
    useUtils: () => ({
      client: {
        widget: {
          notifications: {
            deleteNotification: { mutate: mocks.deleteNotification },
          },
        },
      },
      widget: {
        notifications: {
          getNotifications: { invalidate: mocks.invalidateNotifications },
        },
      },
    }),
  },
}));

vi.mock("@homarr/auth/client", () => ({
  useIntegrationsWithInteractAccess: () => [{ id: "gotify" }, { id: "home-assistant" }, { id: "unsupported" }],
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
  useI18n: () => (key: string) => key,
}));

vi.mock("@homarr/ui", async () => {
  const { InlineConfirmButton } = await import("../../../ui/src/components/inline-confirm-action");
  return { iconSizes: { xs: {}, md: {} }, InlineConfirmButton };
});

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
  integrationIds: ["gotify", "home-assistant"],
  itemId: undefined,
  boardId: undefined,
  isEditMode: false,
  setOptions: () => undefined,
  width: 240,
  height: 180,
  displayMode: "compact",
};

describe("NotificationsWidget bulk deletion", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryState.data = createNotificationData();
    mocks.queryState.isPending = false;
    mocks.queryState.isFetching = false;
    mocks.invalidateNotifications.mockResolvedValue(undefined);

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

  const renderWidget = async () => {
    await act(() =>
      root.render(
        <MantineProvider env="test">
          <NotificationsWidget {...widgetProps} />
        </MantineProvider>,
      ),
    );
  };

  afterEach(async () => {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  test("requires two clicks and invalidates once after deletions settle", async () => {
    let resolvePendingDelete!: () => void;
    const pendingDelete = new Promise<void>((resolve) => {
      resolvePendingDelete = resolve;
    });
    mocks.deleteNotification.mockImplementation(({ notificationId }: { notificationId: string }) => {
      if (notificationId === "ha-message") return Promise.reject(new Error("failed"));
      if (notificationId === "gotify-message") return pendingDelete;
      return Promise.resolve();
    });
    mocks.invalidateNotifications.mockRejectedValue(new Error("refresh failed"));

    await renderWidget();

    const bulkButton = host.querySelector<HTMLButtonElement>('button[aria-label="deleteAllButton"]');
    expect(bulkButton).not.toBeNull();
    if (!bulkButton) throw new Error("Bulk delete button was not rendered");

    await act(() => bulkButton.click());
    expect(mocks.deleteNotification).not.toHaveBeenCalled();

    const confirmButton = host.querySelector<HTMLButtonElement>('button[aria-label="deleteAllConfirmationPrompt"]');
    expect(confirmButton).not.toBeNull();
    if (!confirmButton) throw new Error("Bulk delete confirmation button was not rendered");

    await act(async () => {
      confirmButton.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mocks.deleteNotification).toHaveBeenCalledTimes(2);
    expect(mocks.deleteNotification).toHaveBeenCalledWith({
      integrationId: "gotify",
      notificationId: "gotify-message",
    });
    expect(mocks.deleteNotification).toHaveBeenCalledWith({
      integrationId: "home-assistant",
      notificationId: "ha-message",
    });
    expect(mocks.deleteNotification).not.toHaveBeenCalledWith({
      integrationId: "restricted-gotify",
      notificationId: "restricted-message",
    });
    expect(mocks.deleteNotification).not.toHaveBeenCalledWith({
      integrationId: "unsupported",
      notificationId: "unsupported-message",
    });
    expect(mocks.invalidateNotifications).not.toHaveBeenCalled();

    await act(async () => {
      resolvePendingDelete();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mocks.invalidateNotifications).toHaveBeenCalledOnce();
    expect(mocks.invalidateNotifications).toHaveBeenCalledWith({}, {}, { throwOnError: true });
    expect(mocks.showErrorNotification).toHaveBeenCalledTimes(2);
    expect(mocks.showErrorNotification).toHaveBeenNthCalledWith(1, {
      title: "deleteAllFailed",
      message: "deleteAllFailedMessage",
    });
    expect(mocks.showErrorNotification).toHaveBeenNthCalledWith(2, {
      title: "deleteAllFailed",
      message: "deleteAllFailedMessage",
    });
  });

  test("clears confirmation when the notification scope changes", async () => {
    await renderWidget();

    const bulkButton = host.querySelector<HTMLButtonElement>('button[aria-label="deleteAllButton"]');
    expect(bulkButton).not.toBeNull();
    if (!bulkButton) throw new Error("Bulk delete button was not rendered");

    await act(() => bulkButton.click());

    const originalNotifications = mocks.queryState.data;
    mocks.queryState.data = createNotificationData(["gotify-message", "new-gotify-message"]);
    await renderWidget();

    mocks.queryState.data = originalNotifications;
    await renderWidget();

    const freshBulkButton = host.querySelector<HTMLButtonElement>('button[aria-label="deleteAllButton"]');
    expect(freshBulkButton).not.toBeNull();
    if (!freshBulkButton) throw new Error("Bulk delete button was not reset after the scope changed");
    await act(() => freshBulkButton.click());

    expect(mocks.deleteNotification).not.toHaveBeenCalled();
    expect(host.querySelector('button[aria-label="deleteAllConfirmationPrompt"]')).not.toBeNull();
  });
});
