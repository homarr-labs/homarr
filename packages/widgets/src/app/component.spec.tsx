import { PassThrough } from "node:stream";
import { text } from "node:stream/consumers";
import { act } from "react";
import type { ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { renderToPipeableStream } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { dehydrate, QueryClient, QueryClientProvider, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { DehydratedState } from "@tanstack/react-query";
import { expect, onTestFinished, test, vi } from "vitest";

import { BoardQueryHydrationBoundary } from "../board-query-hydration";
import { createTrpcQueryKey } from "../trpc-query-key";
import AppWidget from "./component";

const app = { id: "wiki", name: "Wiki", href: "https://wiki.example.com" };
const queryKey = createTrpcQueryKey("app.byId", { id: app.id });
const loadApp = vi.fn<() => Promise<typeof app>>();
const query = { queryKey, queryFn: loadApp };

vi.mock("@homarr/api/client", () => ({
  clientApi: {
    app: {
      byId: {
        useQuery: () => useQuery(query),
        useSuspenseQuery: () => {
          const result = useSuspenseQuery(query);
          return [result.data, result];
        },
      },
    },
  },
}));
vi.mock("@homarr/auth/client", () => ({ useSession: () => ({ data: null }) }));
vi.mock("@homarr/boards/context", () => ({ useRequiredBoard: () => ({ iconColor: null, disableStatus: false }) }));
vi.mock("@homarr/settings", () => ({ useSettings: () => ({ forceDisableStatus: false }) }));
vi.mock("@homarr/translation/client", () => ({ useI18n: () => (key: string) => key }));
vi.mock("@homarr/ui", () => ({ MaskedOrNormalImage: () => null }));
vi.mock("./docker/container-toggle", () => ({ DockerContainerToggle: () => null }));

function board(client: QueryClient, state: DehydratedState) {
  return (
    <QueryClientProvider client={client}>
      <BoardQueryHydrationBoundary state={state}>
        <MantineProvider env="test">
          <AppWidget
            boardId="home"
            itemId="wiki-tile"
            integrationIds={[]}
            isEditMode={false}
            height={120}
            width={120}
            setOptions={() => undefined}
            options={{
              appId: app.id,
              dockerContainer: null,
              openIn: "currentTab",
              showTitle: true,
              descriptionDisplayMode: "hidden",
              layout: "row",
              pingEnabled: false,
            }}
          />
        </MantineProvider>
      </BoardQueryHydrationBoundary>
    </QueryClientProvider>
  );
}

function renderBoard(element: ReactNode, finishPrefetch?: () => void) {
  return new Promise<string>((resolve, reject) => {
    const output = new PassThrough();
    const stream = renderToPipeableStream(element, {
      onShellReady() {
        if (finishPrefetch) return finishPrefetch();
        stream.pipe(output);
        // Read the shell before React can flush a later Suspense segment.
        resolve(String(output.read() ?? ""));
        output.resume();
      },
      onAllReady() {
        if (finishPrefetch) resolve(text(stream.pipe(output)));
      },
      onError: reject,
    });
  });
}

const makeClient = () => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });

test.each(["ready", "pending"] as const)("renders and hydrates an app with a %s server prefetch", async (status) => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const prefetcher = makeClient();
  const server = makeClient();
  const browser = makeClient();
  const host = document.createElement("div");
  let root: Root | undefined;
  onTestFinished(async () => {
    await act(() => root?.unmount());
    prefetcher.clear();
    server.clear();
    browser.clear();
    vi.unstubAllGlobals();
  });

  const response = Promise.withResolvers<typeof app>();
  loadApp.mockReset().mockReturnValue(status === "pending" ? response.promise : Promise.resolve(app));
  if (status === "ready") prefetcher.setQueryData(queryKey, app);
  else void prefetcher.prefetchQuery(query);
  const state = dehydrate(prefetcher, { shouldDehydrateQuery: () => true });

  host.innerHTML = await renderBoard(
    board(server, state),
    status === "pending" ? () => response.resolve(app) : undefined,
  );
  const link = host.querySelector("a");
  expect(link?.getAttribute("href")).toBe(app.href);
  expect(link?.closest("[hidden]")).toBeNull();

  // The client can resolve a pending prefetch before hydration without changing the server's Suspense boundary.
  if (status === "pending") browser.setQueryData(queryKey, app);
  else expect(loadApp).not.toHaveBeenCalled();
  const onRecoverableError = vi.fn();
  await act(async () => {
    root = hydrateRoot(host, board(browser, state), { onRecoverableError });
  });
  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(host.querySelector("a")).toBe(link);
});
