import { existsSync, readFileSync } from "node:fs";

export const getUpgradeNotes = (tag) => {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) return;
  const file = new URL(`./upgrades/${tag}.md`, import.meta.url);
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
};

export const withUpgradeNotes = (tag, body) => {
  const upgrade = getUpgradeNotes(tag);
  if (!upgrade) return body;

  const alert = `> [!IMPORTANT]\n${upgrade.replace(/^/gm, "> ")}`;
  const notes = body
    .replace(/\r\n?/g, "\n")
    .replace(/^ {0,3}>[ \t]*\[!IMPORTANT\][^\n]*(?:\n {0,3}>[^\n]*)*\n*/gim, "")
    .replace(/<details>\s*<summary>(?:Rolling back|Rollback|Downgrading)\b[^<]*<\/summary>[\s\S]*?<\/details>\s*/gi, "")
    .trim();
  const intro = /^# [^\n]+(?:\n+[^#>!<\n][^\n]*)?/.exec(notes)?.[0] ?? "";
  return [intro, alert, notes.slice(intro.length).trimStart()].filter(Boolean).join("\n\n");
};
