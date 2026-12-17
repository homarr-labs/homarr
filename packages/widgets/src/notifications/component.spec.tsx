// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { WidgetComponentProps } from "../definition";
import { createTrpcQueryKey } from "../trpc-query-key";
import NotificationsWidget from "./component";

const mocks = vi.hoisted(() => ({
  refreshNotificationsQuery: vi.fn(),
  showErrorNotification: vi.fn(),
  invalidateNotifications: vi.fn(),
  deleteNotifications: vi.fn(),
}));

const queryKey = (input: { integrationIds: string[] }) =>
  createTrpcQueryKey("widget.notifications.getNotifications", input);

const notificationTime = new Date("2026-12-11T10:00:00.000Z");
const createNotificationData = (gotifyIds = ["gotify-message"]) => [
  {
    integration: { id: "gotify", name: "Gotify", kind: "gotify", updatedAt: notificationTime, sourceRevision: "rev1" },
    data: gotifyIds.map((id) => ({ id, title: id, body: id, time: notificationTime, href: null })),
  },
  {
    integration: {
      id: "home-assistant",
      name: "Home Assistant",
      kind: "homeAssistant",
      updatedAt: notificationTime,
      sourceRevision: "rev2",
    },
    data: [
      {
        id: "ha-message",
        revision: "ha-revision",
        title: "HA message",
        body: "HA message",
        time: notificationTime,
        href: null,
      },
    ],
  },
  {
    integration: {
      id: "restricted-gotify",
      name: "Restricted Gotify",
      kind: "gotify",
      updatedAt: notificationTime,
      sourceRevision: "rev3",
    },
    data: [{ id: "restricted-message", title: "Restricted", body: "Restricted", time: notificationTime, href: null }],
  },
  {
    integration: {
      id: "unsupported",
      name: "Unsupported",
      kind: "mock",
      updatedAt: notificationTime,
      sourceRevision: "rev4",
    },
    data: [
      { id: "unsupported-message", title: "Unsupported", body: "Unsupported", time: notificationTime, href: null },
    ],
  },
];

vi.mock("@homarr/api/client", () => ({
  clientApi: {
    widget: {
      notifications: {
        getNotifications: { useQuery: () => ({ data: notificationData, isPending: false, isFetching: false }) },
        deleteNotification: { useMutation: () => ({ isPending: false, mutate: vi.fn() }) },
      },
    },
    useUtils: () => ({
      client: {
        widget: {
          notifications: {
            getNotifications: { query: mocks.refreshNotificationsQuery },
            deleteNotifications: { mutate: mocks.deleteNotifications },
          },
        },
      },
      widget: {
        notifications: {
          getNotifications: {
            queryOptions: (input: { integrationIds: string[] }) => ({ queryKey: queryKey(input) }),
            invalidate: mocks.invalidateNotifications,
          },
        },
      },
    }),
  },
}));

vi.mock("@homarr/auth/client", () => ({
  useIntegrationsWithInteractAccess: () => [{ id: "gotify" }, { id: "home-assistant" }, { id: "unsupported" }],
}));

vi.mock("@homarr/notifications", () => ({ showErrorNotification: mocks.showErrorNotification }));
vi.mock("@homarr/translation/client", () => ({
  useI18n: () => (key: string, values?: Record<string, string | number>) => {
    if (key === "deleteAllConfirmationMessage" && values) {
      return `Click again to delete ${values.count} notifications across ${values.integrations}`;
    }
    return key;
  },
}));

let notificationData = createNotificationData();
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
    notificationData = createNotificationData();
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
    const queryClient = new QueryClient();
    await act(() =>
      root.render(
        <MantineProvider env="test">
          <QueryClientProvider client={queryClient}>
            <NotificationsWidget {...widgetProps} />
          </QueryClientProvider>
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
    mocks.deleteNotifications.mockImplementation(async ({ integrationId }: { integrationId: string }) => {
      if (integrationId === "home-assistant") throw new Error("failed");
      await pendingDelete;
      return { hasFailures: false };
    });

    await renderWidget();

    const bulkButton = host.querySelector<HTMLButtonElement>('button[aria-label="deleteAllButton"]');
    expect(bulkButton).not.toBeNull();
    if (!bulkButton) throw new Error("Bulk delete button was not rendered");

    await act(() => bulkButton.click());
    expect(mocks.deleteNotifications).not.toHaveBeenCalled();

    const confirmationLabel = "Click again to delete 2 notifications across Gotify, Home Assistant";
    const confirmButton = host.querySelector<HTMLButtonElement>(`button[aria-label="${confirmationLabel}"]`);
    expect(confirmButton).not.toBeNull();
    if (!confirmButton) throw new Error("Bulk delete confirmation button was not rendered");
    expect(confirmButton.textContent).toBe(confirmationLabel);
    expect(host.querySelector('[aria-live="polite"]')?.textContent).toBe(confirmationLabel);

    await act(async () => {
      confirmButton.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mocks.deleteNotifications).toHaveBeenCalledTimes(2);
    expect(mocks.deleteNotifications).toHaveBeenCalledWith({
      integrationId: "gotify",
      notifications: [{ id: "gotify-message" }],
      sourceRevision: "rev1",
    });
    expect(mocks.deleteNotifications).toHaveBeenCalledWith({
      integrationId: "home-assistant",
      notifications: [{ id: "ha-message", revision: "ha-revision" }],
      sourceRevision: "rev2",
    });
    expect(mocks.deleteNotifications).not.toHaveBeenCalledWith(
      expect.objectContaining({ integrationId: "restricted-gotify" }),
    );
    expect(mocks.deleteNotifications).not.toHaveBeenCalledWith(
      expect.objectContaining({ integrationId: "unsupported" }),
    );
    expect(mocks.invalidateNotifications).not.toHaveBeenCalled();

    await act(async () => {
      resolvePendingDelete();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mocks.invalidateNotifications).toHaveBeenCalledOnce();
    expect(mocks.invalidateNotifications).toHaveBeenCalledWith(
      {},
      { predicate: expect.any(Function) },
      { throwOnError: true },
    );
    expect(mocks.showErrorNotification).toHaveBeenCalledOnce();
    expect(mocks.showErrorNotification).toHaveBeenCalledWith({
      title: "deleteAllFailed",
      message: "deleteAllUnconfirmedMessage",
    });
  });

  test("reports a refresh failure separately when all deletions succeed", async () => {
    mocks.deleteNotifications.mockResolvedValue({ hasFailures: false });
    mocks.invalidateNotifications.mockRejectedValue(new Error("refresh failed"));

    await renderWidget();

    const bulkButton = host.querySelector<HTMLButtonElement>('button[aria-label="deleteAllButton"]');
    expect(bulkButton).not.toBeNull();
    if (!bulkButton) throw new Error("Bulk delete button was not rendered");

    await act(() => bulkButton.click());
    const confirmationLabel = "Click again to delete 2 notifications across Gotify, Home Assistant";
    const confirmButton = host.querySelector<HTMLButtonElement>(`button[aria-label="${confirmationLabel}"]`);
    expect(confirmButton).not.toBeNull();
    if (!confirmButton) throw new Error("Bulk delete confirmation button was not rendered");

    await act(async () => {
      confirmButton.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mocks.deleteNotifications).toHaveBeenCalledTimes(2);
    expect(mocks.invalidateNotifications).toHaveBeenCalledWith(
      {},
      { predicate: expect.any(Function) },
      { throwOnError: true },
    );
    expect(mocks.showErrorNotification).toHaveBeenCalledOnce();
    expect(mocks.showErrorNotification).toHaveBeenCalledWith({
      title: "refreshNotificationsFailed",
      message: "refreshNotificationsFailedMessage",
    });
  });

  test("clears confirmation when the notification scope changes", async () => {
    await renderWidget();

    const bulkButton = host.querySelector<HTMLButtonElement>('button[aria-label="deleteAllButton"]');
    expect(bulkButton).not.toBeNull();
    if (!bulkButton) throw new Error("Bulk delete button was not rendered");

    await act(() => bulkButton.click());

    const originalNotifications = notificationData;
    notificationData = createNotificationData(["gotify-message", "new-gotify-message"]);
    await renderWidget();

    notificationData = originalNotifications;
    await renderWidget();

    const freshBulkButton = host.querySelector<HTMLButtonElement>('button[aria-label="deleteAllButton"]');
    expect(freshBulkButton).not.toBeNull();
    if (!freshBulkButton) throw new Error("Bulk delete button was not reset after the scope changed");
    await act(() => freshBulkButton.click());

    expect(mocks.deleteNotifications).not.toHaveBeenCalled();
    expect(
      host.querySelector('button[aria-label="Click again to delete 2 notifications across Gotify, Home Assistant"]'),
    ).not.toBeNull();
  });
});

describe("NotificationsWidget refresh", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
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

  test("refreshes the selected query and preserves newer entries per integration", async () => {
    const queryClient = new QueryClient();
    const key = queryKey({ integrationIds: widgetProps.integrationIds });
    const t0959 = new Date("2026-12-11T09:59:00.000Z");
    const t1000 = new Date("2026-12-11T10:00:00.000Z");
    const t1005 = new Date("2026-12-11T10:05:00.000Z");
    const previous = [
      { integration: { id: "gotify", name: "Gotify", kind: "gotify", updatedAt: t1005 }, data: [], error: undefined },
      { integration: { id: "ntfy", name: "Ntfy", kind: "ntfy", updatedAt: t0959 }, data: [], error: undefined },
    ];
    const incoming = [
      {
        integration: { id: "gotify", name: "Gotify", kind: "gotify", updatedAt: t1000 },
        data: [{ id: "deleted" }],
        error: undefined,
      },
      { integration: { id: "ntfy", name: "Ntfy", kind: "ntfy", updatedAt: t1005 }, data: [], error: undefined },
    ];
    mocks.refreshNotificationsQuery.mockImplementationOnce(async () => {
      queryClient.setQueryData(key, previous);
      return incoming;
    });

    await act(() =>
      root.render(
        <MantineProvider env="test">
          <QueryClientProvider client={queryClient}>
            <NotificationsWidget {...widgetProps} />
          </QueryClientProvider>
        </MantineProvider>,
      ),
    );

    const refreshButton = host.querySelector<HTMLButtonElement>('button[aria-label="action.refresh"]');
    expect(refreshButton).not.toBeNull();
    await act(async () => {
      refreshButton?.click();
      await Promise.resolve();
    });

    expect(mocks.refreshNotificationsQuery).toHaveBeenCalledWith(
      { integrationIds: widgetProps.integrationIds, forceRefresh: true },
      { signal: expect.any(AbortSignal) },
    );
    expect(queryClient.getQueryData(key)).toEqual([previous[0], incoming[1]]);
    queryClient.clear();
  });
});
