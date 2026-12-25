const rejectRequest = (message) => {
  throw new BadRequestError(message);
};

const isManifestObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isManifestString = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const submissionSchemas = {
  customWidget: "homarr-custom-widget-v2",
  customCss: "homarr-custom-css-v1",
  customTheme: "homarr-custom-theme-v1",
};
const themePresets = new Set([
  "default",
  "absolutely",
  "ayu",
  "cappuccin",
  "dracula",
  "everforest",
  "github",
  "gruvbox",
  "linear",
  "lobster",
  "material",
  "matrix",
  "monokai",
  "night-owl",
  "nord",
  "notion",
  "og",
  "one",
  "oscurange",
  "raycast",
  "rose-pine",
  "sentry",
  "shadcn",
  "solarized",
  "temple",
  "tokyo-night",
  "vercel",
  "vscode-plus",
  "xcode",
]);
const isManifestMap = (value, max) =>
  isManifestObject(value) &&
  Object.keys(value).length <= max &&
  Object.entries(value).every(([key, entry]) => /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(key) && isManifestObject(entry));

const isKnownHttpIntegrationKind = (kind) => require(`${__hooks}/http-integration-kinds.json`).includes(kind);

const getSubmissionIntegrationKinds = (record) => {
  if (record.getString("type") !== "customWidget" || record.getString("widgetSchema") !== "homarr-custom-widget-v2")
    return [];
  let manifest;
  try {
    manifest = JSON.parse(record.getString("content"));
  } catch {
    return [];
  }
  if (
    !isManifestObject(manifest) ||
    manifest.$schema !== "homarr-custom-widget-v2" ||
    !isManifestMap(manifest.sources, 8)
  )
    return [];
  const kinds = Object.values(manifest.sources).flatMap((source) => {
    if (source.type !== "integration" || !isKnownHttpIntegrationKind(source.integrationKind)) return [];
    return [source.integrationKind];
  });
  return [...new Set(kinds)].slice(0, 8);
};

const decodeIconQueryKey = (key) => {
  try {
    return decodeURIComponent(key.replace(/\+/g, " "));
  } catch {
    return key;
  }
};

const hasIconQueryCredentials = (value) => {
  const query = /^[^?#]*\?([^#]*)/.exec(value)?.[1];
  if (!query) return false;
  return query.split("&").some((entry) => {
    const separator = entry.indexOf("=");
    if (separator < 1 || separator === entry.length - 1) return false;
    const key = decodeIconQueryKey(entry.slice(0, separator))
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[^A-Za-z0-9]+/g, " ")
      .trim();
    return /(?:^| )(?:auth(?:entication|orization)?|credentials?|pass(?:word|wd)s?|secrets?|tokens?|(?:api|access|private|signing) keys?)$/i.test(
      key,
    );
  });
};

const isManifestHttpUrl = (value, fieldName) => {
  if (!isManifestString(value, 2048) || !/^https?:\/\//i.test(value)) return false;
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || authority.includes("@")) return false;
  if (fieldName === "baseUrl" && /\?[^#]+|#[\s\S]+/.test(value)) return false;
  const field = new URLField({ name: fieldName, required: true });
  const record = new Record(new Collection());
  record.set(fieldName, value);
  try {
    if (fieldName === "iconUrl" && (/[\\\s]/.test(value) || hasIconQueryCredentials(value))) return false;
    field.validateValue(new Context(), $app, record);
    return true;
  } catch {
    return false;
  }
};

const validateSubmissionManifest = (record) => {
  const type = record.getString("type");
  const schema = record.getString("widgetSchema");
  const content = record.getString("content");
  if (!Object.prototype.hasOwnProperty.call(submissionSchemas, type) || schema !== submissionSchemas[type]) {
    rejectRequest("Unsupported Workshop submission schema for this type");
  }
  if (type === "customCss") {
    if (!isManifestString(content, 16_384)) rejectRequest("CSS must be nonempty and at most 16384 characters");
    return;
  }
  if (type === "customTheme") {
    validateThemeManifest(content);
    return;
  }
  if (content.length > 1_000_000) rejectRequest("Widget content must be at most 1000000 characters");
  let manifest;
  try {
    manifest = JSON.parse(content);
  } catch {
    rejectRequest("Widget content must be valid JSON");
  }
  if (!isManifestObject(manifest) || manifest.$schema !== schema) {
    rejectRequest("Widget manifest schema must match the supported listing schema");
  }
  if (
    !isManifestString(manifest.name, 128) ||
    !isManifestString(manifest.template, 50_000) ||
    (manifest.description !== undefined &&
      (typeof manifest.description !== "string" || manifest.description.length > 512)) ||
    (manifest.iconUrl !== undefined && !isManifestHttpUrl(manifest.iconUrl, "iconUrl"))
  ) {
    rejectRequest("Widget manifest has invalid name, template, description or iconUrl fields");
  }
  if (
    !isManifestMap(manifest.sources, 8) ||
    !Object.prototype.hasOwnProperty.call(manifest.sources, "default") ||
    !isManifestMap(manifest.requests, 64) ||
    (manifest.options !== undefined && !isManifestMap(manifest.options, 64))
  ) {
    rejectRequest("Widget manifest requires keyed sources with a default source, requests and optional options");
  }
  for (const source of Object.values(manifest.sources)) {
    const validSource =
      source.type === "integration"
        ? isKnownHttpIntegrationKind(source.integrationKind)
        : (source.type === undefined || source.type === "http") && isManifestHttpUrl(source.baseUrl, "baseUrl");
    if (!validSource) rejectRequest("Widget manifest has an invalid source declaration");
  }
};

const paletteKeys = new Set(["body", "surface", "hover", "border", "text", "dimmed", "primary", "secondary"]);
const isThemePalette = (value) =>
  isManifestObject(value) &&
  Object.entries(value).every(
    ([key, color]) => paletteKeys.has(key) && typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color),
  );

const validateThemeManifest = (content) => {
  if (content.length > 160 * 1024) rejectRequest("Theme JSON is too large");
  let theme;
  try {
    theme = JSON.parse(content);
  } catch {
    rejectRequest("Theme content must be valid JSON");
  }
  if (
    !isManifestObject(theme) ||
    (theme.preset !== undefined && !themePresets.has(theme.preset)) ||
    (theme.theme !== undefined && !isManifestObject(theme.theme)) ||
    Object.keys(theme).some((key) => !["preset", "theme", "light", "dark", "customCss"].includes(key)) ||
    (theme.light !== undefined && !isThemePalette(theme.light)) ||
    (theme.dark !== undefined && !isThemePalette(theme.dark))
  ) {
    rejectRequest("Theme content must be a portable Homarr theme document");
  }
  const { customCss, ...configuration } = theme;
  if (customCss !== undefined && (typeof customCss !== "string" || customCss.length > 16_384)) {
    rejectRequest("Theme CSS must be at most 16384 characters");
  }
  if (JSON.stringify(configuration).length > 32_768) rejectRequest("Theme configuration exceeds 32 KB");
};

const escapeHtml = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const renderWorkshopSocialHtml = (html, metadata) => {
  const title = escapeHtml(metadata.title);
  const description = escapeHtml(metadata.description);
  const url = escapeHtml(metadata.url);
  const image = escapeHtml(metadata.image);
  const imageAlt = escapeHtml(`${metadata.submissionTitle} preview`);
  const section = escapeHtml(metadata.section);
  const tags = [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}">`,
    `<link rel="canonical" href="${url}">`,
    `<meta property="og:type" content="article">`,
    `<meta property="og:site_name" content="Homarr Workshop">`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="article:section" content="${section}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${title}">`,
    `<meta name="twitter:description" content="${description}">`,
    `<meta property="og:image" content="${image}">`,
    `<meta property="og:image:alt" content="${imageAlt}">`,
    `<meta name="twitter:image" content="${image}">`,
    `<meta name="twitter:image:alt" content="${imageAlt}">`,
  ].join("\n");
  const replaceableTags =
    /<title\b[^>]*>[\s\S]*?<\/title>|<meta\b[^>]*(?:name|property)=["'](?:robots|description|og:(?:title|description|url|image|image:alt|type|site_name)|twitter:(?:card|title|description|image|image:alt)|article:section)["'][^>]*>|<link\b[^>]*rel=["']canonical["'][^>]*>/gi;

  return html.replace(replaceableTags, "").replace("<head>", `<head>\n${tags}`);
};

const emailTemplate = (filename) => {
  const hooksPath = $os.getenv("WORKSHOP_PB_HOOKS_DIR") || __hooks;
  return $os.readFile($filepath.join(hooksPath, filename));
};

const sendEmail = (app, recipientEmail, subject, text, html) => {
  const sender = app.settings().meta;
  app.newMailClient().send(
    new MailerMessage({
      from: { address: sender.senderAddress, name: sender.senderName },
      to: [{ address: recipientEmail }],
      subject,
      text,
      html,
    }),
  );
};

module.exports = {
  emailTemplate,
  escapeHtml,
  getSubmissionIntegrationKinds,
  rejectRequest,
  renderWorkshopSocialHtml,
  sendEmail,
  validateSubmissionManifest,
};
