import { getUpgradeNotes } from "./upgrade-notes.mjs";

const color = 16405074;
const logo = "https://homarr.dev/img/logo.png";
const changeSections = { new: "New", improved: "Improved", fixed: "Fixed", "more fixes": "Fixed" };
const changePrefixes = { feat: "New", perf: "Improved", fix: "Fixed" };

const plainText = (value) =>
  value
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\(<?https?:\/\/[^)]+\)/g, "$1")
    .replace(/<img\b[^>]*>/gi, "")
    .replace(/(\*\*|__|`+|~~)(.+?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();

const truncate = (text, limit) => {
  if (text.length <= limit) return text;
  const prefix = text
    .slice(0, limit - 1)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trimEnd();
  const lastSpace = prefix.lastIndexOf(" ");
  if (lastSpace >= prefix.length - 20 && lastSpace > 0) return `${prefix.slice(0, lastSpace)}…`;
  return `${prefix}…`;
};

const bullets = (text) => Array.from(text.matchAll(/^[ \t]*[-*][ \t]+(.+)$/gm), ([, item]) => item);
const stripPullLinks = (text) => text.replace(/(?:[ \t]*(?:·[ \t]*)?\[#\d+\]\(<?https?:\/\/[^)]+\))+[ \t]*$/gm, "");
const readImages = (text) =>
  Array.from(
    text.matchAll(/!\[[^\]]*\]\((https:\/\/[^)\s]+)\)|<img\b[^>]*?\s+src=["'](https:\/\/[^"'\s]+)["']/gi),
    ([, markdownUrl, htmlUrl]) => markdownUrl ?? htmlUrl,
  ).filter((url) => url.length <= 2048 && URL.canParse(url));

// Discord cannot render SVG, so generated artwork uses its PNG sibling.
const readArt = (markdown) => {
  for (const url of readImages(markdown)) {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/whats-new.png")) return url;
    if (parsed.pathname.endsWith("/whats-new.svg")) {
      parsed.pathname = parsed.pathname.replace(/\.svg$/, ".png");
      return parsed.toString();
    }
  }
  return undefined;
};

const parseReleaseBody = (body) => {
  const markdown = body.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "\n");
  const [intro, ...sections] = markdown.split(/^(#{2,6})[ \t]+(.+)$/m);
  const title = /^#[ \t]+(.+)$/m.exec(intro)?.[1];
  const firstParagraph = intro
    .replace(/^#[ \t]+.+$/m, "")
    .trim()
    .split(/\n[ \t]*\n|\n(?=>)/, 1)[0];
  const important = /^>[ \t]*\[!IMPORTANT\][ \t]*\n((?:>[^\n]*(?:\n|$))+)/m.exec(intro)?.[1];
  const notes = {
    title,
    summary: /^[><]|^[-*] |^\*\*Full Changelog/i.test(firstParagraph) ? "" : plainText(firstParagraph),
    highlights: [],
    images: new Set(),
    art: readArt(markdown),
    integrations: [],
    changes: { New: [], Improved: [], Fixed: [] },
    contributors: new Set(),
    upgrade: important && stripPullLinks(important.replace(/^>[ \t]?/gm, "")).trim(),
  };
  const includedPulls = { New: new Set(), Improved: new Set(), Fixed: new Set() };
  let majorHeading;

  for (let index = 0; index < sections.length; index += 3) {
    const [level, heading, content] = sections.slice(index, index + 3);
    const section = heading.trim().toLowerCase();
    if (level === "##") majorHeading = section;

    if (majorHeading === "highlights") {
      if (level === "###") notes.highlights.push(plainText(heading));
      for (const url of readImages(content)) {
        if (url !== notes.art) notes.images.add(url);
      }
    } else if (section === "new integrations and widgets") {
      const rows = content.replace(/^\|.*\n\|[ \t:|-]+\|[ \t]*$/gm, "");
      for (const [, name] of rows.matchAll(/^\|[ \t]*(?:<img\b[^>]*>)?[ \t]*\|([^|]+)\|/gim)) {
        notes.integrations.push(plainText(name));
      }
    } else if (section === "thanks" || section === "new contributors") {
      for (const [login] of content.matchAll(/@[\w-]+/g)) notes.contributors.add(login);
    } else if (section === "upgrading" && !notes.upgrade) {
      notes.upgrade = stripPullLinks(content.trim().split(/\n[ \t]*\n/, 1)[0]);
    }

    const category = Object.hasOwn(changeSections, section) && changeSections[section];
    if (!category && section !== "other changes" && section !== "what's changed") continue;
    for (const bullet of bullets(content)) {
      const prefix = /^(feat|fix|perf)(?:\(([^)]+)\))?!?:\s+/.exec(bullet);
      if (!category && /^(ci|i18n|lang)$/.test(prefix?.[2] ?? "")) continue;
      const kind = category || changePrefixes[prefix?.[1]];
      if (!kind) continue;
      const pulls = [...bullet.matchAll(/\/pull\/(\d+)\b/g)].map(([, number]) => number);
      if (pulls.length && pulls.every((number) => includedPulls[kind].has(number))) continue;
      const text = plainText(
        stripPullLinks(
          bullet
            .slice(prefix?.[0].length ?? 0)
            .replace(/\s+by @[\w-]+ in (?:\[#\d+\]\(<?https?:\/\/[^)]+\)|https?:\/\/\S+)$/i, ""),
        ),
      );
      if (!text) continue;
      notes.changes[kind].push(text);
      for (const number of pulls) includedPulls[kind].add(number);
    }
  }
  return notes;
};

const readAiAnnouncement = (value) => {
  try {
    const data = JSON.parse(value);
    return {
      title: typeof data?.title === "string" && plainText(data.title),
      summary: typeof data?.summary === "string" && plainText(data.summary),
      highlights: Array.isArray(data?.highlights)
        ? data.highlights
            .filter((item) => typeof item === "string")
            .map(plainText)
            .filter(Boolean)
        : [],
    };
  } catch {
    return {};
  }
};

const changeField = (name, items) => {
  const shown = items.slice(0, 4).map((text) => `• ${truncate(text, 180)}`);
  if (items.length > shown.length) shown.push(`+${items.length - shown.length} more`);
  return { name, value: shown.join("\n") };
};

export const buildDiscordPayload = ({ release, tag, repository, aiAnnouncement }) => {
  const { body, name, published_at } = release;
  const url = `https://github.com/${repository}/releases/tag/${tag}`;
  const notes = parseReleaseBody(body ?? "");
  const ai = readAiAnnouncement(aiAnnouncement);
  const title = truncate(
    ai.title || plainText(notes.title ?? "") || (name !== tag && name?.trim()) || `Homarr ${tag}`,
    256,
  );
  const footer = { text: truncate(tag, 2048) };
  const author = { name: "Homarr", icon_url: logo };

  const [firstImage, ...gallery] = [...notes.images].slice(0, 4);

  const fields = Object.entries(notes.changes)
    .filter(([, items]) => items.length)
    .map(([heading, items]) => changeField(heading, items));
  const upgrade = [
    `\`docker pull ghcr.io/${repository.toLowerCase()}:${tag}\``,
    `[Read the release notes](${url})`,
  ].join("\n");
  const upgradeBudget = 1024 - upgrade.length - 1;
  let upgradeNote = getUpgradeNotes(tag) ?? notes.upgrade;
  if (upgradeNote && upgradeNote.length > upgradeBudget) {
    upgradeNote = truncate(plainText(upgradeNote), upgradeBudget);
  }
  fields.push({ name: "Upgrade", value: [upgradeNote, upgrade].filter(Boolean).join("\n") });
  if (notes.contributors.size) {
    fields.push({
      name: "Thanks",
      value: `First-time contributors: ${truncate([...notes.contributors].join(", "), 400)}`,
    });
  }

  const summary = ai.summary || notes.summary;
  let highlights = ai.highlights?.length ? ai.highlights : notes.highlights;
  if (!summary && highlights.length === 0) {
    highlights = Object.values(notes.changes).flatMap((items) => items.slice(0, 1));
  }
  const description = [
    summary && truncate(summary, 900),
    highlights.length &&
      `**Highlights**\n${highlights
        .slice(0, 4)
        .map((text) => `• ${truncate(text, 180)}`)
        .join("\n")}`,
    notes.integrations.length && `**New integrations and widgets:** ${truncate(notes.integrations.join(", "), 400)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const fieldLength = fields.reduce((length, field) => length + field.name.length + field.value.length, 0);
  const descriptionBudget = Math.min(4096, 6000 - title.length - footer.text.length - author.name.length - fieldLength);
  const main = {
    title,
    url,
    color,
    footer,
    author,
    timestamp: published_at,
    ...(firstImage && { image: { url: firstImage } }),
    ...(description && { description: truncate(description, descriptionBudget) }),
  };

  const details = { color, fields, ...(notes.art && { image: { url: notes.art } }) };
  return {
    allowed_mentions: { parse: [] },
    embeds: [main, ...gallery.map((image) => ({ url, image: { url: image } })), details],
  };
};
