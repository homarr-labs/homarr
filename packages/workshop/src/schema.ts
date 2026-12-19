import { exportCustomWidgetDefinition } from "@homarr/custom-widgets/core";
import {
  CUSTOM_WIDGET_SCHEMA,
  customWidgetImportSchema,
  customWidgetIntegrationSourceSchema,
} from "@homarr/custom-widgets/core";
import { z } from "zod/v4";

import type { CustomThemePatch } from "@homarr/validation/theme";
import { customThemeCssMaxLength, customThemeJsonMaxLength, customThemePatchSchema } from "@homarr/validation/theme";

export const HOMARR_WEBSITE_URL = "https://homarr.dev";
export const WORKSHOP_API_URL = HOMARR_WEBSITE_URL;
export const WORKSHOP_WEB_URL = `${HOMARR_WEBSITE_URL}/workshop`;
export const WORKSHOP_CSS_SCHEMA = "homarr-custom-css-v1";
export const WORKSHOP_THEME_SCHEMA = "homarr-custom-theme-v1";
export const WORKSHOP_SCHEMA_BY_TYPE = {
  customWidget: CUSTOM_WIDGET_SCHEMA,
  customCss: WORKSHOP_CSS_SCHEMA,
  customTheme: WORKSHOP_THEME_SCHEMA,
} as const;
export const MAX_WORKSHOP_CSS_LENGTH = customThemeCssMaxLength;
export const MAX_WORKSHOP_CONTENT_LENGTH = 1_000_000;
export const MAX_WORKSHOP_SCREENSHOTS = 5;
export const MAX_WORKSHOP_SCREENSHOT_BYTES = 5 * 1024 * 1024;
export const WORKSHOP_REQUEST_TIMEOUT_MS = 8_000;
export const WORKSHOP_SCREENSHOT_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export const githubProfileUrl = (username: string) =>
  username ? `https://github.com/${encodeURIComponent(username)}` : "";
export const githubAvatarUrl = (username: string) =>
  username ? `https://github.com/${encodeURIComponent(username)}.png` : "";

export interface HomarrUrlConfig {
  homarrWebsiteUrl: string;
  workshopApiUrl: string;
  workshopWebUrl: string;
}

export interface HomarrUrlConfigInput {
  homarrWebsiteUrl?: string;
  workshopApiUrl?: string;
  workshopWebUrl?: string;
}

export function normalizeHttpUrl(value: string, variableName: string): string {
  if (value !== value.trim() || hasAsciiControl(value)) {
    throw new Error(`${variableName} must not include surrounding whitespace or control characters`);
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${variableName} must be a valid absolute HTTP(S) URL`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${variableName} must use HTTP or HTTPS`);
  }
  if (url.username || url.password) {
    throw new Error(`${variableName} must not include credentials`);
  }
  if (url.search || url.hash) {
    throw new Error(`${variableName} must not include a query string or fragment`);
  }

  return url.toString().replace(/\/+$/u, "");
}

function hasAsciiControl(value: string): boolean {
  return [...value].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 31 || code === 127;
  });
}

export function resolveHomarrUrlConfig(input: HomarrUrlConfigInput = {}): HomarrUrlConfig {
  const homarrWebsiteUrl = normalizeHttpUrl(input.homarrWebsiteUrl ?? HOMARR_WEBSITE_URL, "HOMARR_WEBSITE_URL");
  const workshopApiUrl = normalizeHttpUrl(input.workshopApiUrl ?? homarrWebsiteUrl, "WORKSHOP_API_URL");
  const workshopWebUrl = normalizeHttpUrl(input.workshopWebUrl ?? `${homarrWebsiteUrl}/workshop`, "WORKSHOP_WEB_URL");

  return { homarrWebsiteUrl, workshopApiUrl, workshopWebUrl };
}

export const workshopReportCategorySchema = z.enum([
  "outdated",
  "malicious",
  "spam",
  "copyright",
  "inappropriate",
  "other",
]);
export const workshopSubmissionTypeSchema = z.enum(["customWidget", "customCss", "customTheme"]);
export type WorkshopSubmissionType = z.infer<typeof workshopSubmissionTypeSchema>;

const workshopStringListSchema = z
  .preprocess((value) => {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }, z.array(z.string()))
  .default([]);

const workshopIntegrationKindsSchema = z.preprocess((value) => {
  let parsed: unknown = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const kinds = parsed.flatMap((kind: unknown) => {
    const result = customWidgetIntegrationSourceSchema.shape.integrationKind.safeParse(kind);
    return result.success ? [result.data] : [];
  });
  return [...new Set(kinds)].slice(0, 8);
}, z.array(customWidgetIntegrationSourceSchema.shape.integrationKind).max(8));

export const workshopUserSchema = z.object({
  id: z.string(),
  name: z.string().default(""),
  isAdmin: z.boolean().default(false),
});
export type WorkshopUser = z.infer<typeof workshopUserSchema>;

export const workshopAssistantUsageSchema = z.object({
  limit: z.number().int().nonnegative(),
  used: z.number().int().nonnegative(),
  remaining: z.number().int().nonnegative(),
  resetsAt: z.iso.datetime({ offset: true }),
});
export type WorkshopAssistantUsage = z.infer<typeof workshopAssistantUsageSchema>;

const normalizeWorkshopSubmissionRecord = (value: unknown) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (workshopSubmissionTypeSchema.safeParse(record.type).success) return value;
  if (record.widgetSchema === WORKSHOP_CSS_SCHEMA) return { ...record, type: "customCss" };
  if (record.widgetSchema === WORKSHOP_THEME_SCHEMA) return { ...record, type: "customTheme" };
  if (typeof record.widgetSchema === "string" && record.widgetSchema.startsWith("homarr-custom-widget-"))
    return { ...record, type: "customWidget" };
  return value;
};

const workshopSubmissionBaseObjectSchema = z.object({
  id: z.string(),
  type: workshopSubmissionTypeSchema,
  title: z.string(),
  description: z.string().default(""),
  widgetSchema: z.string(),
  integrationKinds: workshopIntegrationKindsSchema,
  screenshots: workshopStringListSchema,
  author: z.string(),
  authorName: z.string().default(""),
  score: z.number().int().default(0),
  upvotes: z.number().int().default(0),
  downvotes: z.number().int().default(0),
  commentCount: z.number().int().default(0),
  reportCount: z.number().int().default(0),
  revision: z.number().int().positive().default(1),
  changelog: z.string().default(""),
  outdated: z.boolean().default(false),
  created: z.string(),
  updated: z.string(),
});

export const workshopSubmissionSummarySchema = z.preprocess(
  normalizeWorkshopSubmissionRecord,
  workshopSubmissionBaseObjectSchema,
);
export type WorkshopSubmissionSummary = z.infer<typeof workshopSubmissionSummarySchema>;
export const workshopSubmissionDetailSchema = z.preprocess(
  normalizeWorkshopSubmissionRecord,
  workshopSubmissionBaseObjectSchema.extend({ content: z.string() }),
);
export type WorkshopSubmissionDetail = z.infer<typeof workshopSubmissionDetailSchema>;

export const workshopWidgetCatalogEntrySchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().default(""),
  integrationKinds: workshopStringListSchema,
});
export type WorkshopWidgetCatalogEntry = z.infer<typeof workshopWidgetCatalogEntrySchema>;

export const workshopSubmissionInputSchema = z
  .object({
    type: workshopSubmissionTypeSchema,
    title: z.string().trim().min(3).max(100),
    description: z.string().trim().max(2_000).default(""),
    content: z.string().min(1).max(MAX_WORKSHOP_CONTENT_LENGTH),
    changelog: z.string().trim().max(2_000).default(""),
    outdated: z.boolean().default(false),
  })
  .superRefine((input, context) => {
    const result = validateWorkshopContent(input.type, input.content);
    if (!result.success) context.addIssue({ code: "custom", path: ["content"], message: result.error });
  })
  .transform((input) => ({ ...input, content: formatWorkshopContent(input.type, input.content) }));
export type WorkshopSubmissionInput = z.input<typeof workshopSubmissionInputSchema>;

export const workshopScreenshotsSchema = z
  .array(
    z.object({
      size: z.number().max(MAX_WORKSHOP_SCREENSHOT_BYTES),
      type: z.enum(WORKSHOP_SCREENSHOT_MIME_TYPES),
    }),
  )
  .max(MAX_WORKSHOP_SCREENSHOTS);

export const workshopVoteSchema = z.object({
  id: z.string(),
  submission: z.string(),
  user: z.string(),
  value: z.union([z.literal(1), z.literal(-1)]),
});
export type WorkshopVote = z.infer<typeof workshopVoteSchema>;

export const workshopReportSchema = z.object({
  id: z.string(),
  submission: z.string(),
  reporter: z.string(),
  reporterName: z.string().default(""),
  submissionTitle: z.string().default("Deleted submission"),
  category: workshopReportCategorySchema,
  explanation: z.string(),
  status: z.enum(["open", "dismissed"]).default("open"),
  created: z.string(),
  updated: z.string(),
});
export type WorkshopReport = z.infer<typeof workshopReportSchema>;

export const workshopReportSummarySchema = z.object({
  id: z.string(),
  submission: z.string(),
  category: workshopReportCategorySchema,
  explanation: z.string(),
  created: z.string(),
});
export type WorkshopReportSummary = z.infer<typeof workshopReportSummarySchema>;

export const workshopCommentSchema = z.object({
  id: z.string(),
  submission: z.string(),
  author: z.string(),
  content: z.string().min(1).max(2_000),
  created: z.string(),
  updated: z.string(),
  authorName: z.string().default(""),
});
export type WorkshopComment = z.infer<typeof workshopCommentSchema>;

export type WorkshopWidgetValidationResult =
  | { success: true; data: z.infer<typeof customWidgetImportSchema> }
  | { success: false; error: string };
export type WorkshopValidationResult =
  | { success: true; data: z.infer<typeof customWidgetImportSchema> | CustomThemePatch | string }
  | { success: false; error: string };

export function validateWorkshopContent(type: "customWidget", content: string): WorkshopWidgetValidationResult;
export function validateWorkshopContent(type: WorkshopSubmissionType, content: string): WorkshopValidationResult;
export function validateWorkshopContent(type: WorkshopSubmissionType, content: string): WorkshopValidationResult {
  if (type === "customCss") {
    if (!content.trim()) return { success: false, error: "CSS cannot be empty" };
    if (content.length > MAX_WORKSHOP_CSS_LENGTH)
      return { success: false, error: `CSS must be at most ${MAX_WORKSHOP_CSS_LENGTH} characters` };
    return { success: true, data: content };
  }

  if (type === "customTheme") return validateWorkshopTheme(content);
  return validateWorkshopWidget(content);
}

export function formatWorkshopContent(type: WorkshopSubmissionType, content: string): string {
  if (type === "customTheme") {
    const validation = validateWorkshopTheme(content);
    return validation.success ? JSON.stringify(validation.data) : content;
  }
  if (type !== "customWidget") return content;
  const validation = validateWorkshopWidget(content);
  if (!validation.success) return content;
  return JSON.stringify(validation.data, null, 2);
}

export function validateWorkshopTheme(
  content: string,
): { success: true; data: CustomThemePatch } | { success: false; error: string } {
  if (content.length > customThemeJsonMaxLength) {
    return { success: false, error: "Theme JSON is too large" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { success: false, error: "Theme content is not valid JSON" };
  }
  const result = customThemePatchSchema.safeParse(parsed);
  if (result.success) return { success: true, data: result.data };
  return {
    success: false,
    error: result.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "theme"}: ${issue.message}`)
      .join("\n"),
  };
}

export function readWorkshopTheme(submission: WorkshopSubmissionDetail): ReturnType<typeof validateWorkshopTheme> {
  if (submission.type === "customTheme" && submission.widgetSchema === WORKSHOP_THEME_SCHEMA) {
    return validateWorkshopTheme(submission.content);
  }
  if (submission.type === "customCss" && submission.widgetSchema === WORKSHOP_CSS_SCHEMA) {
    const validation = validateWorkshopContent("customCss", submission.content);
    if (!validation.success) return validation;
    return { success: true, data: { preset: "default", theme: {}, customCss: submission.content } };
  }
  return { success: false, error: "Unsupported Workshop theme format" };
}

export function validateWorkshopWidget(content: string): WorkshopWidgetValidationResult {
  try {
    const parsed: unknown = JSON.parse(content);
    const result = customWidgetImportSchema.safeParse(parsed);
    if (!result.success) {
      const error = result.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join(".") || "widget"}: ${issue.message}`)
        .join("\n");
      return { success: false, error: error || "Invalid widget" };
    }
    return { success: true, data: exportCustomWidgetDefinition(result.data) };
  } catch {
    return { success: false, error: "Widget content is not valid JSON" };
  }
}

export const workshopExportFormats: Record<WorkshopSubmissionType, { extension: string; mimeType: string }> = {
  customWidget: { extension: "json", mimeType: "application/json" },
  customCss: { extension: "css", mimeType: "text/css" },
  customTheme: { extension: "json", mimeType: "application/json" },
};

export function workshopExportFilename(title: string, type: WorkshopSubmissionType = "customWidget") {
  const safe =
    title
      .trim()
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "-")
      .replaceAll(/^-|-$/g, "") || "homarr-widget";
  return `${safe}.${workshopExportFormats[type].extension}`;
}
