import { z } from "zod";

import type { StatsProvider } from "../types";

const countSchema = z.number().int().nonnegative();
const sampleSchema = z.object({
  items: z
    .array(z.object({ profile: z.string(), likes: countSchema.nullable(), comments: countSchema.nullable() }))
    .max(12),
  sample_status: z.object({
    product: z.literal("instagram-posts"),
    observed_at: z.iso.datetime(),
    item_count: countSchema,
    cap_reached: z.boolean(),
  }),
});

// An unavailable count is different from zero. Only total a complete, non-empty sample.
const summarizeCounts = (counts: (number | null)[]) => {
  const visible = counts.filter((count) => count !== null);
  return {
    coverage: visible.length,
    total:
      visible.length > 0 && visible.length === counts.length ? visible.reduce((sum, count) => sum + count, 0) : null,
  };
};

export const tensorustStatsProvider = {
  metrics: [
    { key: "posts", label: "Sampled posts", unit: "count" },
    { key: "likes", label: "Likes on sampled posts", unit: "count" },
    { key: "likeCoverage", label: "Posts with visible likes", unit: "count" },
    { key: "comments", label: "Comments on sampled posts", unit: "count" },
    { key: "commentCoverage", label: "Posts with visible comments", unit: "count" },
    { key: "limited", label: "Sample truncated", unit: "text" },
    { key: "observedAt", label: "Sample observed (UTC)", unit: "text" },
  ],
  async fetchAsync(context) {
    if (context.url.href !== "https://tools.tensorust.com/") {
      throw new Error("Use https://tools.tensorust.com for Tensorust for Instagram");
    }
    const username = context.secret("username").trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9._]{1,30}$/.test(username)) {
      throw new Error("Enter a public Instagram username");
    }

    const query = new URLSearchParams({ target: username, format: "json", channel: "homarr" });
    const { items, sample_status: status } = sampleSchema.parse(
      await context.requestAsync(`/research-feeds/instagram-posts?${query}`, { signal: context.signal }),
    );
    if (items.length !== status.item_count || items.some((item) => item.profile !== username)) {
      throw new Error("Unexpected Instagram sample");
    }

    const likes = summarizeCounts(items.map((item) => item.likes));
    const comments = summarizeCounts(items.map((item) => item.comments));
    return {
      posts: items.length,
      likes: likes.total,
      likeCoverage: likes.coverage,
      comments: comments.total,
      commentCoverage: comments.coverage,
      limited: status.cap_reached,
      observedAt: status.observed_at,
    };
  },
} satisfies StatsProvider;
