// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { DockerContainerToggle } from "./container-toggle";

const useQueryMock = vi.hoisted(() => vi.fn());

vi.mock("@homarr/api/client", () => ({
  clientApi: {
    useUtils: () => ({
      docker: {
        getContainers: {
          invalidate: vi.fn(),
        },
      },
    }),
    docker: {
      getContainers: {
        useQuery: useQueryMock,
      },
      startAll: {
        useMutation: () => ({ isPending: false, mutate: vi.fn() }),
      },
      stopAll: {
        useMutation: () => ({ isPending: false, mutate: vi.fn() }),
      },
    },
  },
}));
vi.mock("@homarr/notifications", () => ({ showErrorNotification: vi.fn() }));
vi.mock("@homarr/settings", () => ({ useSettings: () => ({ pingIconsEnabled: false }) }));
vi.mock("@homarr/translation/client", () => ({ useI18n: () => (key: string) => key }));

describe("DockerContainerToggle", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
    useQueryMock.mockReturnValue({
      data: {
        endpoints: [{ id: "local", status: "available", capabilities: ["inventory", "lifecycle"] }],
        containers: [{ id: "container-1", endpointId: "local", name: "sonarr", state: "running" }],
      },
      error: null,
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  test("queries docker.getContainers with includeStats=false", async () => {
    await act(async () =>
      root.render(
        <MantineProvider env="test">
          <DockerContainerToggle container={{ endpointId: "local", name: "sonarr" }} showStatus isEditMode={false} />
        </MantineProvider>,
      ),
    );

    expect(useQueryMock).toHaveBeenCalledWith({
      endpointIds: ["local"],
      includeStats: false,
    });
    expect(host.querySelector("button")?.getAttribute("aria-label")).toBe("widget.app.docker.action.stop");
  });
});
