import { describe, expect, test, vi } from "vitest";

import type { StatsFetchContext } from "./types";
import { freshRssStatsProvider, parseClientLoginAuth } from "./providers/freshrss";

const createContext = (unreadCountResponse: unknown) => {
  const requestAsync = vi.fn(async (path: string) =>
    path.endsWith("/accounts/ClientLogin")
      ? "SID=homarr/0123456789abcdef\nLSID=null\nAuth=homarr/0123456789abcdef\n"
      : unreadCountResponse,
  );
  const context = {
    integration: { id: "freshrss-test", name: "FreshRSS", kind: "freshrss", url: "http://freshrss.test" },
    url: new URL("http://freshrss.test"),
    secret: (kind: string) => (kind === "username" ? "homarr" : "api-password"),
    hasSecret: () => true,
    requestAsync,
    requestResponseAsync: vi.fn(),
    signal: new AbortController().signal,
  } as unknown as StatsFetchContext;
  return { context, requestAsync };
};

describe("FreshRSS stats provider", () => {
  test("reads the token from the plain-text ClientLogin response", () => {
    expect(parseClientLoginAuth("SID=a\nLSID=null\nAuth=homarr/abc=def\n")).toBe("homarr/abc=def");
    expect(() => parseClientLoginAuth("Error=BadAuthentication\n")).toThrow("FreshRSS authentication failed");
    expect(() => parseClientLoginAuth({ Auth: "homarr/abc" })).toThrow("FreshRSS authentication failed");
  });

  test("uses the reading list count instead of summing overlapping feed and category counts", async () => {
    const { context, requestAsync } = createContext({
      max: 10,
      unreadcounts: [
        { id: "feed/1", count: 10, newestItemTimestampUsec: "0" },
        { id: "user/-/label/Uncategorized", count: 10, newestItemTimestampUsec: "0" },
        { id: "user/-/state/com.google/reading-list", count: 10, newestItemTimestampUsec: "0" },
      ],
    });

    await expect(freshRssStatsProvider.fetchAsync(context)).resolves.toEqual({ unread: 10 });
    expect(requestAsync).toHaveBeenLastCalledWith(
      "/api/greader.php/reader/api/0/unread-count?output=json",
      expect.objectContaining({ headers: { Authorization: "GoogleLogin auth=homarr/0123456789abcdef" } }),
    );
  });
});
