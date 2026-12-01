import { Writable } from "node:stream";
import { finished } from "node:stream/promises";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { renderToPipeableStream } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { dehydrate, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DehydratedState } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { BoardQueryHydrationBoundary } from "../board-query-hydration";
import type { WidgetComponentProps } from "../definition";
import { createTrpcQueryKey } from "../trpc-query-key";
import AppWidget from "./component";

const app = {
  id: "wiki",
  name: "Wiki",
  href: "https://wiki.example.com",
  iconUrl: "",
  description: null,
  dockerContainer: null,
  pingUrl: null,
};
const queryKey = createTrpcQueryKey("app.byId", { id: app.id });
const loadApp = vi.fn<() => Promise<typeof app>>();
const widgetProps: WidgetComponentProps<"app"> = {
  boardId: "home",
  itemId: "wiki-tile",
  integrationIds: [],
  isEditMode: false,
  height: 120,
  width: 120,
  setOptions: () => undefined,
  options: {
    appId: app.id,
    dockerContainer: null,
    openIn: "currentTab",
    showTitle: true,
    descriptionDisplayMode: "hidden",
    layout: "row",
    pingEnabled: false,
  },
};

vi.mock("@homarr/api/client", async () => {
  const { useQuery, useSuspenseQuery } = await import("@tanstack/react-query");
  const options = (input: { id: string }) => ({ queryKey: createTrpcQueryKey("app.byId", input), queryFn: loadApp });
  return {
    clientApi: {
      app: {
        byId: {
          useQuery: (input: { id: string }) => useQuery(options(input)),
          useSuspenseQuery: (input: { id: string }) => {
            const query = useSuspenseQuery(options(input));
            return [query.data, query];
          },
        },
      },
    },
  };
});
vi.mock("@homarr/auth/client", () => ({ useSession: () => ({ data: null }) }));
vi.mock("@homarr/boards/context", () => ({ useRequiredBoard: () => ({ iconColor: null, disableStatus: false }) }));
vi.mock("@homarr/settings", () => ({ useSettings: () => ({ forceDisableStatus: false }) }));
vi.mock("@homarr/translation/client", () => ({ useI18n: () => (key: string) => key }));
vi.mock("@homarr/ui", () => ({ MaskedOrNormalImage: () => null }));
vi.mock("./docker/container-toggle", () => ({ DockerContainerToggle: () => null }));

let host: HTMLDivElement;
let root: Root | undefined;
let server: QueryClient;
let browser: QueryClient;
let prefetcher: QueryClient;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const options = { defaultOptions: { queries: { staleTime: Infinity, retry: false } } };
  server = new QueryClient(options);
  browser = new QueryClient(options);
  prefetcher = new QueryClient(options);
  host = document.createElement("div");
  document.body.append(host);
  loadApp.mockReset().mockResolvedValue(app);
});

afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
  host.remove();
  server.clear();
  browser.clear();
  prefetcher.clear();
  vi.unstubAllGlobals();
});

function board(client: QueryClient, state: DehydratedState) {
  return (
    <QueryClientProvider client={client}>
      <BoardQueryHydrationBoundary state={state}>
        <MantineProvider env="test">
          <AppWidget {...widgetProps} />
        </MantineProvider>
      </BoardQueryHydrationBoundary>
    </QueryClientProvider>
  );
}

function renderHtml(
  element: ReactNode,
  { captureShell, finishPrefetch }: { captureShell?: (html: string) => void; finishPrefetch?: () => void },
) {
  const chunks: Buffer[] = [];
  const output = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk);
      callback();
    },
  });
  const readHtml = () => Buffer.concat(chunks).toString("utf8");
  const completion = finished(output).then(readHtml);
  const stream = renderToPipeableStream(element, {
    onShellReady() {
      if (finishPrefetch) {
        finishPrefetch();
        return;
      }
      stream.pipe(output);
      // Capture what piping the shell wrote before a suspended segment can resolve.
      captureShell?.(readHtml());
    },
    // Hydrate the pending case after the server has completed the link.
    onAllReady() {
      if (finishPrefetch) stream.pipe(output);
    },
    onError(error) {
      output.destroy(error instanceof Error ? error : new Error(String(error)));
    },
  });
  return completion;
}

function expectVisibleAppLink(container: ParentNode) {
  const link = container.querySelector("a");
  expect(link?.getAttribute("href")).toBe(app.href);
  expect(link?.closest("[hidden]")).toBeNull();
  return link;
}

async function expectLinkSurvivesHydration(state: DehydratedState) {
  const link = expectVisibleAppLink(host);
  const onRecoverableError = vi.fn();

  await act(async () => {
    root = hydrateRoot(host, board(browser, state), { onRecoverableError });
  });

  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(host.querySelector("a")).toBe(link);
}

test("puts a prefetched app link in the initial HTML and preserves it during hydration", async () => {
  prefetcher.setQueryData(queryKey, app);
  const state = dehydrate(prefetcher);
  const shell = document.createElement("template");
  host.innerHTML = await renderHtml(board(server, state), {
    captureShell: (html) => {
      shell.innerHTML = html;
    },
  });

  expectVisibleAppLink(shell.content);

  await expectLinkSurvivesHydration(state);
  expect(loadApp).not.toHaveBeenCalled();
});

test.each(["pending", "missing"] as const)("shows a loading state for a %s app prefetch", async (prefetch) => {
  const response = Promise.withResolvers<typeof app>();
  loadApp.mockReturnValue(response.promise);
  if (prefetch === "pending") void prefetcher.prefetchQuery({ queryKey, queryFn: loadApp });
  const state = dehydrate(prefetcher, { shouldDehydrateQuery: () => true });
  const clientRoot = createRoot(host);
  root = clientRoot;

  await act(async () => clientRoot.render(board(browser, state)));

  expect(host.querySelector("a")).toBeNull();
  expect(host.querySelector("output")?.textContent).toBe("loading");

  await act(async () => response.resolve(app));

  expect(host.querySelector("a")?.getAttribute("href")).toBe(app.href);
  expect(host.querySelector("output")).toBeNull();
});

test("hydrates a streamed app link when a pending prefetch has already reached the browser cache", async () => {
  const response = Promise.withResolvers<typeof app>();
  loadApp.mockReturnValue(response.promise);
  const prefetch = prefetcher.prefetchQuery({ queryKey, queryFn: loadApp });
  const state = dehydrate(prefetcher, { shouldDehydrateQuery: () => true });
  host.innerHTML = await renderHtml(board(server, state), { finishPrefetch: () => response.resolve(app) });
  await prefetch;
  browser.setQueryData(queryKey, app);

  await expectLinkSurvivesHydration(state);
});
