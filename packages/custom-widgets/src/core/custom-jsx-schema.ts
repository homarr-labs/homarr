import { z } from "zod/v4";

import { prepareCustomJsxTemplate, validateCustomJsxTemplate } from "../jsx/analyzer";
import { CUSTOM_JSX_BINDING_IDENTIFIER_PATTERN } from "../jsx/policy";
import { validateCredentialFreeExport, validateIconCredentials, validatePrototypeKeys } from "./definition-security";
import { customWidgetOptionsSchema } from "./options-schema";
import {
  collectCustomWidgetRequestReferences,
  customWidgetIdentifierSchema,
  customWidgetRequestsSchema,
  customWidgetSourcesSchema,
} from "./request-schema";
import type { CustomJsxRequest } from "./request-schema";
import {
  CUSTOM_WIDGET_HEADER_SECRET_KIND_PATTERN,
  customWidgetSecretKinds,
  isCustomWidgetHeaderSecretKind,
} from "./schema-types";
import type { CustomWidgetHeaderSecretKind } from "./schema-types";
import { isCustomWidgetHeaderSecretValue } from "./request-header-policy";
import { getCustomWidgetHttpUrlIssue } from "./url-policy";

export * from "./options-schema";
export * from "./request-schema";
export const CUSTOM_WIDGET_SCHEMA = "homarr-custom-widget-v2";
const CUSTOM_WIDGET_TEMPLATE_MAX_LENGTH = 50_000;
const customJsxTemplateLengthSchema = z
  .string()
  .min(1, { abort: true })
  .max(CUSTOM_WIDGET_TEMPLATE_MAX_LENGTH, { abort: true });

export const normalizeCustomJsxAuthoringTemplate = (template: string) =>
  template
    .normalize("NFC")
    .replaceAll("\u200B", "")
    .replaceAll(/(\s)[\u0300-\u036f]+(?=[\p{L}\p{N}_$])/gu, "$1");

export const customWidgetBindingIdentifierSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(
    CUSTOM_JSX_BINDING_IDENTIFIER_PATTERN,
    "Binding names must start with a letter and contain letters, numbers, - or _",
  );

export const customJsxTemplateSchema = z
  .string()
  .transform(normalizeCustomJsxAuthoringTemplate)
  .pipe(
    customJsxTemplateLengthSchema.superRefine((template, ctx) => {
      for (const diagnostic of validateCustomJsxTemplate(template)) {
        if (diagnostic.severity === "error") {
          ctx.addIssue({
            code: "custom",
            message: `${diagnostic.message} (line ${diagnostic.line}, column ${diagnostic.column})`,
          });
        }
      }
    }),
  );

export const customWidgetSecretKindSchema = z.union([
  z.enum(customWidgetSecretKinds),
  z
    .string()
    .regex(CUSTOM_WIDGET_HEADER_SECRET_KIND_PATTERN)
    .transform((kind) => kind as CustomWidgetHeaderSecretKind),
]);

export const customWidgetSecretInputSchema = z
  .strictObject({
    sourceId: customWidgetIdentifierSchema,
    kind: customWidgetSecretKindSchema,
    value: z.string().min(1).max(8_192),
  })
  .superRefine((secret, ctx) => {
    if (isCustomWidgetHeaderSecretKind(secret.kind) && !isCustomWidgetHeaderSecretValue(secret.value)) {
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message: "Authentication header values must use Latin-1 characters without unsupported control characters",
      });
    }
  });

export const customWidgetSecretsInputSchema = z
  .array(customWidgetSecretInputSchema)
  .max(64)
  .superRefine((secrets, ctx) => {
    const identities = new Set<string>();
    secrets.forEach((secret, index) => {
      const identity = `${secret.sourceId}:${secret.kind}`;
      if (identities.has(identity))
        ctx.addIssue({ code: "custom", path: [index], message: "A widget secret can only be supplied once" });
      identities.add(identity);
    });
  });

const portableIconUrlSchema = z
  .string()
  .max(2048, { abort: true })
  .refine(
    (value) =>
      /^https?:\/\/[^/?#@]+(?:[/?#]|$)/iu.test(value) &&
      !/[\\\s\p{Cc}]/u.test(value) &&
      getCustomWidgetHttpUrlIssue(value) === null,
    "Widget icons must use an unambiguous HTTP or HTTPS URL without embedded credentials",
  )
  .url()
  .superRefine(validateIconCredentials);

const localIconUrlSchema = z
  .string()
  .max(2048)
  .regex(/^\/api\/user-medias\/[A-Za-z0-9_-]+$/u);

export const customWidgetDefinitionSchema = z
  .strictObject({
    $schema: z.literal(CUSTOM_WIDGET_SCHEMA),
    name: z.string().trim().min(1).max(128),
    description: z.string().max(512).optional(),
    iconUrl: z
      .union([portableIconUrlSchema, localIconUrlSchema], {
        error: "Use an uploaded image or an HTTP or HTTPS icon URL without credentials",
      })
      .optional(),
    sources: customWidgetSourcesSchema,
    requests: customWidgetRequestsSchema,
    options: customWidgetOptionsSchema,
    template: customJsxTemplateSchema,
  })
  .superRefine(validateDefinition);

function validateDefinition(definition: Definition, ctx: z.RefinementCtx) {
  validateRequests(definition, ctx);
  validateCaseInsensitiveSourceIds(definition.sources, ctx);
  validateTemplateRequests(definition.template, definition.requests, ctx);
  validateCredentialFreeExport(definition, ctx);
  validatePrototypeKeys(definition, ctx);
}

type Definition = z.infer<typeof customWidgetDefinitionSchema>;

function validateRequests(definition: Definition, ctx: z.RefinementCtx) {
  for (const [requestId, request] of Object.entries(definition.requests)) {
    if (
      definition.sources[request.source]?.type === "integration" &&
      request.method !== "GET" &&
      request.kind !== "action"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["requests", requestId, "kind"],
        message: "Integration requests with a method other than GET must be manual actions",
      });
    }
    if (!definition.sources[request.source]) {
      ctx.addIssue({
        code: "custom",
        path: ["requests", requestId, "source"],
        message: `Unknown source '${request.source}'`,
      });
    }
    const references = collectCustomWidgetRequestReferences(request);
    for (const optionName of references.options) {
      if (!definition.options[optionName]) {
        ctx.addIssue({
          code: "custom",
          path: ["requests", requestId],
          message: `Unknown widget option '${optionName}'`,
        });
      }
    }
    if (request.trigger === "load" && references.params.size > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["requests", requestId],
        message: `Load requests cannot use invocation parameters: ${[...references.params].join(", ")}`,
      });
    }
    request.invalidates?.forEach((target, index) => {
      if (definition.requests[target]?.kind !== "query") {
        ctx.addIssue({
          code: "custom",
          path: ["requests", requestId, "invalidates", index],
          message: `Invalidation target '${target}' must be a query`,
        });
      }
    });
  }
  for (const [optionName, option] of Object.entries(definition.options)) {
    const requestId = option.choicesFrom?.request;
    if (requestId && definition.requests[requestId]?.kind !== "query") {
      ctx.addIssue({
        code: "custom",
        path: ["options", optionName, "choicesFrom", "request"],
        message: `Dynamic choices require a query named '${requestId}'`,
      });
    }
    if (requestId) {
      const request = definition.requests[requestId];
      const references = request ? collectCustomWidgetRequestReferences(request) : null;
      if (request && (request.trigger !== "load" || (references?.params.size ?? 0) > 0)) {
        ctx.addIssue({
          code: "custom",
          path: ["options", optionName, "choicesFrom", "request"],
          message: "Dynamic choices require a load query without invocation parameters",
        });
      }
    }
  }
}

function validateCaseInsensitiveSourceIds(sources: Definition["sources"], ctx: z.RefinementCtx) {
  const seen = new Map<string, string>();
  for (const sourceId of Object.keys(sources)) {
    const normalized = sourceId.toLowerCase();
    const existing = seen.get(normalized);
    if (existing) {
      ctx.addIssue({
        code: "custom",
        path: ["sources", sourceId],
        message: `Source ID '${sourceId}' conflicts case-insensitively with '${existing}'`,
      });
    } else {
      seen.set(normalized, sourceId);
    }
  }
}

const previewTemplateSchema = z
  .string()
  .transform(normalizeCustomJsxAuthoringTemplate)
  .pipe(customJsxTemplateLengthSchema)
  .transform(prepareCustomJsxTemplate)
  .superRefine((analysis, ctx) => {
    for (const diagnostic of analysis.diagnostics) {
      if (diagnostic.severity === "error" || diagnostic.message.startsWith("UNSUPPORTED_HELPER_PROP:")) {
        ctx.addIssue({
          code: "custom",
          message: `${diagnostic.message} (line ${diagnostic.line}, column ${diagnostic.column})`,
        });
      }
    }
  });

// Validate new previews strictly without making older saved definitions unreadable for repair.
export const customWidgetPreviewDefinitionSchema = z
  .strictObject({ ...customWidgetDefinitionSchema.shape, template: previewTemplateSchema })
  .superRefine((definition, ctx) => {
    const analysis = definition.template;
    validateDefinition({ ...definition, template: analysis.template }, ctx);
    const parameters = new Map(
      Object.entries(definition.requests).map(([id, request]) => [
        id,
        collectCustomWidgetRequestReferences(request).params,
      ]),
    );
    for (const diagnostic of analysis.validateRequestParameters(parameters)) {
      ctx.addIssue({ code: "custom", path: ["template"], message: diagnostic.message });
    }
  })
  .transform((definition) => ({ ...definition, template: definition.template.template }));

function validateTemplateRequests(template: string, requests: Record<string, CustomJsxRequest>, ctx: z.RefinementCtx) {
  for (const match of template.matchAll(/<(SubFetch|ActionButton|ToggleSwitch)\b([^>]*)>/gu)) {
    const component = match[1] as "SubFetch" | "ActionButton" | "ToggleSwitch";
    const attributes = match[2] ?? "";
    const idMatch = attributes.match(/\brequestId\s*=\s*(?:"([^"]+)"|'([^']+)')/u);
    const requestId = idMatch?.[1] ?? idMatch?.[2];
    if (!requestId) {
      ctx.addIssue({ code: "custom", path: ["template"], message: `${component} must use a literal requestId` });
      continue;
    }
    const request = requests[requestId];
    const expectedKind = component === "SubFetch" ? "query" : "action";
    if (!request)
      ctx.addIssue({
        code: "custom",
        path: ["template"],
        message: `${component} references unknown request '${requestId}'`,
      });
    else if (request.kind !== expectedKind)
      ctx.addIssue({ code: "custom", path: ["template"], message: `${component} requires a ${expectedKind} request` });
    else if (component === "SubFetch" && request.trigger !== "manual")
      ctx.addIssue({ code: "custom", path: ["template"], message: `SubFetch requires '${requestId}' to be manual` });
  }
}

export type HomarrCustomWidgetV2 = z.infer<typeof customWidgetDefinitionSchema>;
export type HomarrCustomWidgetV2Input = z.input<typeof customWidgetDefinitionSchema>;

export const customWidgetTemplateLinesSchema = z
  .array(z.string().max(10_000))
  .min(1)
  .max(2_000)
  .refine(
    (lines) => lines.reduce((length, line) => length + line.length, Math.max(0, lines.length - 1)) <= 50_000,
    `The complete JSX template must contain at most ${CUSTOM_WIDGET_TEMPLATE_MAX_LENGTH} characters`,
  )
  .describe(
    "The complete JSX template split into lines. Prefer this over template for generated multiline JSX. Do not send both fields.",
  );

export const customWidgetAuthoringDefinitionSchema = z
  .strictObject({
    ...customWidgetDefinitionSchema.shape,
    template: customJsxTemplateSchema
      .optional()
      .describe("The complete JSX template as one string. For multiline JSX, prefer templateLines instead."),
    templateLines: customWidgetTemplateLinesSchema.optional(),
  })
  .superRefine((definition, ctx) => {
    if (definition.template === undefined && definition.templateLines === undefined) {
      ctx.addIssue({ code: "custom", path: ["template"], message: "Provide template or templateLines" });
    }
    if (definition.template !== undefined && definition.templateLines !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["templateLines"],
        message: "Provide template or templateLines, not both",
      });
    }
  });

export type CustomWidgetAuthoringDefinitionInput = z.input<typeof customWidgetAuthoringDefinitionSchema>;

export function normalizeCustomWidgetAuthoringDefinition(input: CustomWidgetAuthoringDefinitionInput) {
  const { templateLines, ...definition } = input;
  return customWidgetPreviewDefinitionSchema.parse({
    ...definition,
    template: definition.template ?? templateLines?.join("\n"),
  });
}

const customWidgetAuthoringUpdateSchema = z
  .strictObject({
    ...customWidgetDefinitionSchema.shape,
    options: customWidgetOptionsSchema.removeDefault(),
    templateLines: customWidgetTemplateLinesSchema.optional(),
  })
  .partial()
  .superRefine((definition, ctx) => {
    if (definition.template !== undefined && definition.templateLines !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["templateLines"],
        message: "Provide template or templateLines, not both",
      });
    }
  });

export type CustomWidgetAuthoringUpdateInput = z.input<typeof customWidgetAuthoringUpdateSchema>;

export function normalizeCustomWidgetAuthoringUpdate(input: CustomWidgetAuthoringUpdateInput) {
  const { templateLines, ...definition } = input;
  return {
    ...definition,
    ...(templateLines === undefined ? {} : { template: templateLines.join("\n") }),
  };
}

export const customWidgetCreateSchema = customWidgetAuthoringDefinitionSchema.safeExtend({
  secrets: customWidgetSecretsInputSchema.default([]),
});
export const customWidgetUpdateSchema = customWidgetAuthoringUpdateSchema.safeExtend({
  id: z.string().min(1),
  secrets: customWidgetSecretsInputSchema.optional(),
});
export const customWidgetImportSchema = customWidgetDefinitionSchema.safeExtend({
  iconUrl: portableIconUrlSchema.optional(),
});
export type CustomWidgetCreateInput = z.infer<typeof customWidgetCreateSchema>;
export type CustomWidgetUpdateInput = z.infer<typeof customWidgetUpdateSchema>;
export type CustomWidgetImport = z.infer<typeof customWidgetImportSchema>;
