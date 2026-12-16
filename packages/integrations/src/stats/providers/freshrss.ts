import { z } from "zod";

import type { StatsFetchContext, StatsProvider } from "../types";

const readingListId = "user/-/state/com.google/reading-list";

const unreadCountSchema = z.object({
  unreadcounts: z.array(
    z.object({
      id: z.string(),
      count: z.number().finite().int().nonnegative(),
    }),
  ),
});

const authTokenSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[^\s]+$/);

/** ClientLogin answers in plain text (`SID=…\nLSID=…\nAuth=…`), so the token is read from its `Auth` line. */
export const parseClientLoginAuth = (body: unknown) => {
  if (typeof body !== "string") throw new Error("FreshRSS authentication failed");
  const authLine = body.split("\n").find((line) => line.startsWith("Auth="));
  const token = authTokenSchema.safeParse(authLine?.slice("Auth=".length).trim());
  if (!token.success) throw new Error("FreshRSS authentication failed");
  return token.data;
};

export const freshRssStatsProvider = {
  // ClientLogin returns plain text, which the fetch transport would parse as JSON.
  transport: "axios",
  metrics: [{ key: "unread", label: "Unread", unit: "count" }],

  getHttpAuthenticationAsync,

  async fetchAsync(context) {
    const authentication = await getHttpAuthenticationAsync(context);
    const response = await context.requestAsync("/api/greader.php/reader/api/0/unread-count?output=json", {
      headers: authentication.headers,
      signal: context.signal,
    });
    // Feed and category counts overlap, so the total comes from the reading list instead of a sum.
    const readingList = unreadCountSchema.parse(response).unreadcounts.find((entry) => entry.id === readingListId);
    if (!readingList) throw new Error("FreshRSS did not report a reading list unread count");

    return { unread: readingList.count };
  },
} satisfies StatsProvider;

async function getHttpAuthenticationAsync(context: StatsFetchContext) {
  if (context.url.protocol !== "http:" && context.url.protocol !== "https:") {
    throw new Error("FreshRSS authentication requires an HTTP or HTTPS integration URL");
  }

  try {
    const body = await context.requestAsync("/api/greader.php/accounts/ClientLogin", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        Email: context.secret("username"),
        Passwd: context.secret("password"),
      }).toString(),
      signal: context.signal,
    });
    const token = parseClientLoginAuth(body);
    return { headers: { Authorization: `GoogleLogin auth=${token}` }, redactValues: [token] };
  } catch {
    throw new Error("FreshRSS authentication failed");
  }
}
