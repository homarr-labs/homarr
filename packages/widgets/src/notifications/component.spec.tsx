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
}));

const queryKey = (input: { integrationIds: string[] }) =>
  createTrpcQueryKey("widget.notifications.getNotifications", input);

vi.mock("@homarr/api/client", () => ({
  clientApi: {
    widget: {
      notifications: {
        getNotifications: { useQuery: () => ({ data: [], isPending: false, isFetching: false }) },
        deleteNotification: { useMutation: () => ({ isPending: false, mutate: vi.fn() }) },
      },
    },
    useUtils: () => ({
      client: { widget: { notifications: { getNotifications: { query: mocks.refreshNotificationsQuery } } } },
      widget: {
        notifications: {
          getNotifications: {
            queryOptions: (input: { integrationIds: string[] }) => ({ queryKey: queryKey(input) }),
            invalidate: vi.fn(),
          },
        },
      },
    }),
  },
}));

vi.mock("@homarr/auth/client", () => ({ useIntegrationsWithInteractAccess: () => [] }));
vi.mock("@homarr/notifications", () => ({ showErrorNotification: mocks.showErrorNotification }));
vi.mock("@homarr/translation/client", () => ({ useI18n: () => (key: string) => key }));

const widgetProps: WidgetComponentProps<"notifications"> = {
  options: { hideLogos: false, messageFormat: "auto" },
  integrationIds: ["gotify", "ntfy"],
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
