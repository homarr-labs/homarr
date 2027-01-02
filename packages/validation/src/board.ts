import { z } from "zod/v4";

import {
  backgroundImageAttachments,
  backgroundImageRepeats,
  backgroundImageSizes,
  boardPermissions,
  cornerStyleValues,
  groupPermissionKeys,
  layoutRoles,
  widgetKinds,
} from "@homarr/definitions";

import { zodEnumFromArray } from "./enums";
import { createSavePermissionsSchema } from "./permissions";
import {
  commonItemSchema,
  containerSectionSchema,
  emptySectionSchema,
  itemAdvancedOptionsSchema,
  sectionSchema,
  sharedItemSchema,
} from "./shared";

const hexColorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/);

const hexColorNullableSchema = hexColorSchema
  .or(z.literal(""))
  .nullable()
  .transform((value) => (value?.trim().length === 0 ? null : value))
  .pipe(z.string().nullable());

export const boardNameSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9-_]*$/);
export const boardColumnCountSchema = z.number().min(1).max(24);
export const boardGutterColumnCountSchema = z.number().int().min(0).max(3);

export const boardByNameSchema = z.object({
  name: boardNameSchema,
});

export const boardRenameSchema = z.object({
  id: z.string(),
  name: boardNameSchema,
});

export const boardDuplicateSchema = z.object({
  id: z.string(),
  name: boardNameSchema,
});

export const boardChangeVisibilitySchema = z.object({
  id: z.string(),
  visibility: z.enum(["public", "private"]),
});

const trimmedNullableString = z
  .string()
  .nullable()
  .transform((value) => (value?.trim().length === 0 ? null : value))
  .pipe(z.string().nullable());

export const boardSavePartialSettingsSchema = z
  .object({
    pageTitle: trimmedNullableString,
    metaTitle: trimmedNullableString,
    logoImageUrl: trimmedNullableString,
    faviconImageUrl: trimmedNullableString,
    backgroundImageUrl: trimmedNullableString,
    backgroundImageAttachment: z.enum(backgroundImageAttachments.values),
    backgroundImageRepeat: z.enum(backgroundImageRepeats.values),
    backgroundImageSize: z.enum(backgroundImageSizes.values),
    primaryColor: hexColorSchema.nullable().describe("Board accent override; null inherits the instance theme"),
    secondaryColor: hexColorSchema
      .nullable()
      .describe("Board secondary accent override; null inherits the instance theme"),
    opacity: z.number().min(0).max(100),
    containerOpacity: z
      .number()
      .int()
      .min(0)
      .max(100)
      .nullable()
      .describe("Container background and border opacity in percent; null follows item opacity"),
    customCss: z.string().max(16384),
    iconColor: hexColorNullableSchema,
    itemRadius: z
      .enum(cornerStyleValues)
      .nullable()
      .describe("Widget roundness override; null inherits the instance theme"),
    disableStatus: z.boolean(),
  })
  .partial();

export const boardSettingsSchema = boardSavePartialSettingsSchema.required().extend({
  id: z.string(),
  name: z.string(),
});

export const boardLayoutFieldsSchema = z.object({
  id: z.string(),
  name: z.string().trim().nonempty().max(32),
  columnCount: boardColumnCountSchema,
  leftGutterColumnCount: boardGutterColumnCountSchema.default(0),
  rightGutterColumnCount: boardGutterColumnCountSchema.default(0),
  breakpoint: z.number().int().min(0).max(32767),
  role: z.enum(layoutRoles.values),
});

export const boardLayoutSchema = boardLayoutFieldsSchema
  .refine((layout) => layout.leftGutterColumnCount + layout.rightGutterColumnCount < layout.columnCount, {
    message: "Gutters must leave at least one dashboard column",
    path: ["columnCount"],
  })
  .refine(
    (layout) => layout.role !== "mobile" || (layout.leftGutterColumnCount === 0 && layout.rightGutterColumnCount === 0),
    {
      message: "Mobile layouts cannot have sidebars",
      path: ["leftGutterColumnCount"],
    },
  );

export const normalizeMobileLayoutGutters = (layouts: readonly z.infer<typeof boardLayoutSchema>[]) =>
  layouts.map((layout) =>
    layout.role === "mobile" ? { ...layout, leftGutterColumnCount: 0, rightGutterColumnCount: 0 } : layout,
  );

export const responsiveBoardLayoutsSchema = z
  .array(boardLayoutSchema)
  .min(2)
  .superRefine((layouts, ctx) => {
    const mobileLayouts = layouts.filter((layout) => layout.role === "mobile");
    const baseLayouts = layouts.filter((layout) => layout.role === "base");
    const mobileLayout = mobileLayouts.at(0);
    const baseLayout = baseLayouts.at(0);
    if (mobileLayouts.length !== 1 || baseLayouts.length !== 1 || !mobileLayout || !baseLayout) {
      ctx.addIssue({ code: "custom", message: "Boards require exactly one Mobile and one Base layout" });
      return;
    }

    if (mobileLayout.breakpoint !== 0) {
      ctx.addIssue({ code: "custom", message: "The Mobile layout breakpoint must be 0" });
    }

    if (new Set(layouts.map((layout) => layout.breakpoint)).size !== layouts.length) {
      ctx.addIssue({ code: "custom", message: "Layout breakpoints must be unique" });
    }

    if (new Set(layouts.map((layout) => layout.id)).size !== layouts.length) {
      ctx.addIssue({ code: "custom", message: "Layout IDs must be unique" });
    }
  });

export const boardSaveLayoutsSchema = z.object({
  id: z.string(),
  layouts: responsiveBoardLayoutsSchema,
  initialLayouts: responsiveBoardLayoutsSchema
    .optional()
    .describe(
      "Original layouts before editing. Include to preserve concurrent edits to untouched layouts. Give each new layout a unique draft ID. Omit initialLayouts to replace the full list.",
    ),
  recoverLayoutIds: z
    .array(z.string())
    .optional()
    .describe(
      "After a lost save response, retry with initialLayouts and all affected drafts and their IDs. Confirm the saved layouts before removing any of those drafts. Reload on conflict.",
    ),
});

export const boardResetLayoutSchema = z.object({
  boardId: z.string(),
  layoutId: z.string(),
});

export const boardUpdateLayoutSchema = z.object({
  boardId: z.string(),
  layoutId: z.string(),
  name: boardLayoutFieldsSchema.shape.name.optional(),
  columnCount: boardColumnCountSchema.optional(),
  leftGutterColumnCount: boardGutterColumnCountSchema.optional(),
  rightGutterColumnCount: boardGutterColumnCountSchema.optional(),
  breakpoint: boardLayoutFieldsSchema.shape.breakpoint.optional(),
});

export const boardSaveSchema = z.object({
  id: z.string(),
  sections: z.array(sectionSchema),
  items: z.array(commonItemSchema),
  expectedRevision: z.string().length(64).optional(),
  saveId: z
    .string()
    .length(24)
    .optional()
    .describe("Unique ID for recovering a guarded editor save after a lost response."),
  includeCreatedItems: z
    .boolean()
    .optional()
    .describe("With expectedRevision, return IDs and instance IDs for newly inserted widgets."),
});

export const boardCreateSchema = z
  .object({
    name: boardNameSchema,
    columnCount: boardColumnCountSchema,
    leftGutterColumnCount: boardGutterColumnCountSchema.optional(),
    rightGutterColumnCount: boardGutterColumnCountSchema.optional(),
    isPublic: z.boolean(),
  })
  .refine((board) => (board.leftGutterColumnCount ?? 0) + (board.rightGutterColumnCount ?? 0) < board.columnCount, {
    message: "Gutters must leave at least one dashboard column",
    path: ["columnCount"],
  });

export const boardSavePermissionsSchema = createSavePermissionsSchema(zodEnumFromArray(boardPermissions));

const boardPermissionGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
});

export const boardPermissionsSchema = z.object({
  inherited: z.array(
    z.object({
      permission: zodEnumFromArray(groupPermissionKeys),
      group: boardPermissionGroupSchema,
    }),
  ),
  users: z.array(
    z.object({
      user: z.object({
        id: z.string(),
        name: z.string().nullable(),
        image: z.string().nullable(),
        email: z.string().nullable(),
      }),
      permission: z.enum(boardPermissions),
    }),
  ),
  groups: z.array(
    z.object({
      group: boardPermissionGroupSchema,
      permission: z.enum(boardPermissions),
    }),
  ),
});

const boardPermissionEntrySchema = z.object({
  permission: z.enum(boardPermissions),
});

export const boardSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  logoImageUrl: z.string().nullable(),
  isPublic: z.boolean(),
  creator: z
    .object({
      id: z.string(),
      name: z.string().nullable(),
      image: z.string().nullable(),
    })
    .nullable(),
  isHome: z.boolean(),
  isMobileHome: z.boolean(),
  userPermissions: z.array(boardPermissionEntrySchema),
  groupPermissions: z.array(boardPermissionEntrySchema),
});

export const addItemToBoardSchema = z.object({
  boardId: z.string(),
  kind: zodEnumFromArray(widgetKinds),
  options: z.record(z.string(), z.unknown()).default({}),
  size: z.object({ width: z.number().int().min(1).max(24), height: z.number().int().min(1).max(24) }).optional(),
  integrationIds: z
    .array(z.string())
    .max(32)
    .refine((ids) => new Set(ids).size === ids.length)
    .default([]),
});

export const updateBoardItemLayoutSchema = z.object({
  boardId: z.string(),
  itemId: z.string(),
  layoutId: z.string(),
  xOffset: z.number().int().min(0).max(32767),
  yOffset: z.number().int().min(0).max(32767),
  width: z.number().int().min(1).max(24),
  height: z.number().int().min(1).max(24),
});

export const boardItemSchema = sharedItemSchema.extend({
  kind: zodEnumFromArray(widgetKinds),
  options: z.record(z.string(), z.unknown()),
});

export const boardContentSchema = z.object({
  id: z.string(),
  name: z.string(),
  contentRevision: z
    .string()
    .length(64)
    .describe("Pass as expectedRevision to PUT /api/boards/{id}/content to reject stale edits."),
  layouts: z.array(boardLayoutFieldsSchema),
  sections: z.array(z.union([emptySectionSchema, containerSectionSchema.omit({ collapsed: true })])),
  items: z.array(boardItemSchema),
});

export const boardItemByIdSchema = z.object({
  boardId: z.string().min(1).max(255),
  itemId: z.string().min(1).max(255),
});

export const updateBoardItemSchema = boardItemByIdSchema.extend({
  options: boardItemSchema.shape.options
    .refine((options) => Buffer.byteLength(JSON.stringify(options)) <= 65_536, "Options exceed 64 KiB")
    .optional(),
  advancedOptions: itemAdvancedOptionsSchema.optional(),
  integrationIds: z
    .array(z.string())
    .max(32)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Integration IDs must be unique" })
    .optional(),
});
