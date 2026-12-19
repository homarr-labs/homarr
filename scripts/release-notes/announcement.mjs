import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

import { getUpgradeNotes } from "./upgrade-notes.mjs";

const execFileAsync = promisify(execFile);
const assetName = "homarr-discord-announcement.json";
const pendingLabel = "discord-announcement:pending";
const inFlightLabel = "discord-announcement:in-flight";
const sentLabel = "discord-announcement:sent";

const isRejected = ({ status }) => status >= 400 && status < 500 && status !== 408;

const createContext = ({ env = process.env, runGh = undefined, post = fetch } = {}) => {
  const repository = env.GITHUB_REPOSITORY;
  const tag = env.NEXT_VERSION;
  if (!/^[\w.-]{1,39}\/[\w.-]{1,100}$/.test(repository ?? "")) throw new Error("Invalid GITHUB_REPOSITORY");
  if (!tag || tag.length > 128 || !/^v\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(tag)) {
    throw new Error("Invalid NEXT_VERSION");
  }

  const gh = async (args) => {
    try {
      if (runGh) return await runGh(args);
      const { stdout } = await execFileAsync("gh", args, { env, timeout: 60_000, maxBuffer: 2 * 1024 * 1024 });
      return stdout;
    } catch {
      throw new Error("GitHub release-state operation failed");
    }
  };
  const api = async (args) => JSON.parse(await gh(["api", ...args]));
  const readRelease = async () => {
    // The tag endpoint only finds published releases; authenticated listings include drafts.
    const output = await gh([
      "api",
      "--paginate",
      `repos/${repository}/releases?per_page=100`,
      "--jq",
      `[.[] | select(.tag_name == ${JSON.stringify(tag)}) | {id,tag_name,draft,prerelease}] | @json`,
    ]);
    const pages = output
      .split("\n")
      .filter(Boolean)
      .map((page) => JSON.parse(page));
    if (!pages.every(Array.isArray)) throw new Error("Unexpected GitHub release-list response");
    const matches = pages.flat().filter((candidate) => candidate?.tag_name === tag);
    if (matches.length !== 1) throw new Error("Expected one GitHub release matching NEXT_VERSION");
    const [release] = matches;
    if (
      !Number.isSafeInteger(release.id) ||
      release.id <= 0 ||
      release.tag_name !== tag ||
      typeof release.draft !== "boolean" ||
      typeof release.prerelease !== "boolean"
    ) {
      throw new Error("Unexpected GitHub release");
    }
    return release;
  };
  const readState = async (release) => {
    const pages = await api([
      "--paginate",
      "--slurp",
      `repos/${repository}/releases/${release.id}/assets?per_page=100`,
    ]);
    const asset = pages.flat().find((candidate) => candidate.name === assetName);
    if (!asset) return null;
    if (
      !Number.isSafeInteger(asset.id) ||
      asset.id <= 0 ||
      asset.state !== "uploaded" ||
      !Number.isSafeInteger(asset.size) ||
      asset.size < 1 ||
      asset.size > 1024 ||
      ![pendingLabel, inFlightLabel, sentLabel].includes(asset.label)
    ) {
      throw new Error("Invalid Discord announcement marker");
    }
    const intent = await api([
      `repos/${repository}/releases/assets/${asset.id}`,
      "-H",
      "Accept: application/octet-stream",
    ]);
    if (intent.schemaVersion !== 1 || intent.releaseId !== release.id || intent.tag !== tag) {
      throw new Error("Discord announcement marker does not match this release");
    }
    return asset;
  };
  return { env, repository, tag, gh, api, readRelease, readState, post };
};

const persistIntent = async ({ repository, tag, gh, readState }, release) => {
  const directory = await mkdtemp(join(tmpdir(), "homarr-discord-intent-"));
  try {
    const file = join(directory, assetName);
    await writeFile(file, JSON.stringify({ schemaVersion: 1, releaseId: release.id, tag }));
    await gh(["release", "upload", tag, `${file}#${pendingLabel}`, "--repo", repository]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  const persisted = await readState(release);
  if (persisted?.label !== pendingLabel) throw new Error("Discord announcement intent was not persisted");
  return persisted;
};

export const publishRelease = async (options) => {
  const context = createContext(options);
  const { env, repository, tag, gh, readRelease, readState } = context;
  const release = await readRelease();

  if (release.draft && !release.prerelease && env.GITHUB_REF_NAME === "main" && env.DISCORD_RELEASES_WEBHOOK) {
    const state = await readState(release);
    if (!state) await persistIntent(context, release);
  }

  if (release.draft) await gh(["release", "edit", tag, "--repo", repository, "--draft=false"]);
};

export const announceRelease = async ({
  env = process.env,
  dryRun = false,
  manual = false,
  force = false,
  ...options
} = {}) => {
  if (force && !manual) throw new Error("--force requires --manual");
  if (!dryRun) {
    if (manual && !env.DISCORD_RELEASES_WEBHOOK) throw new Error("DISCORD_RELEASES_WEBHOOK is not set");
    if ((!manual && env.GITHUB_REF_NAME !== "main") || !env.DISCORD_RELEASES_WEBHOOK) return { status: "disabled" };
  }
  const context = createContext({ env, ...options });
  const { repository, tag, api, readRelease, readState, post } = context;
  const release = await readRelease();
  if (release.draft || release.prerelease) {
    if (manual || dryRun) throw new Error("Discord announcements require a published stable release");
    return { status: "unpublished-stable" };
  }
  const retryHint = `check Discord for ${tag} and retry with --manual --force only if the announcement is missing`;
  let state;
  if (!dryRun) {
    state = await readState(release);
    if (!state && !manual) return { status: "no-intent" };
    if (state?.label === sentLabel && !force) return { status: "already-sent" };
    if (state?.label === inFlightLabel && !force) {
      throw new Error(`A previous Discord delivery may have succeeded; ${retryHint}`);
    }
  }

  const plainPayload = {
    content: [`Homarr ${tag} is out: https://github.com/${repository}/releases/tag/${tag}`, getUpgradeNotes(tag)]
      .filter(Boolean)
      .join("\n\n"),
    allowed_mentions: { parse: [] },
  };
  let richPayload;
  try {
    const { buildDiscordPayload } = await import("./discord-payload.mjs");
    const details = await api([`repos/${repository}/releases/${release.id}`]);
    richPayload = buildDiscordPayload({ release: details, repository, tag, aiAnnouncement: env.DISCORD_RELEASE });
  } catch {
    console.warn("Could not build the rich Discord announcement; using plain text");
  }
  if (dryRun) return { status: "dry-run", payload: richPayload ?? plainPayload };

  let webhook;
  try {
    webhook = new URL(env.DISCORD_RELEASES_WEBHOOK);
    webhook.searchParams.set("wait", "true");
  } catch {
    throw new Error("DISCORD_RELEASES_WEBHOOK is not a valid URL");
  }
  if (!state) state = await persistIntent(context, release);

  const updateLabel = async (label, failureMessage) => {
    const persisted = await api([
      "--method",
      "PATCH",
      `repos/${repository}/releases/assets/${state.id}`,
      "-f",
      `label=${label}`,
    ]).catch(() => null);
    if (persisted?.id !== state.id || persisted.label !== label) throw new Error(failureMessage);
  };
  if (state.label === pendingLabel) {
    await updateLabel(inFlightLabel, "Could not confirm the in-flight marker; no Discord request was made");
  }

  const deliver = async (payload) => {
    try {
      return await post(webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30_000),
        redirect: "error",
      });
    } catch {
      throw new Error(`Discord delivery was not confirmed; ${retryHint}`);
    }
  };
  let response = await deliver(richPayload ?? plainPayload);
  if (richPayload && isRejected(response)) {
    console.warn(`Discord rejected the rich announcement (HTTP ${response.status}); trying plain text`);
    response = await deliver(plainPayload);
  }
  if (isRejected(response)) {
    const rejection = `Discord did not accept the announcement (HTTP ${response.status})`;
    if (state.label === pendingLabel) {
      await updateLabel(pendingLabel, `${rejection} and the pending marker was not restored; ${retryHint}`);
    }
    throw new Error(rejection);
  }
  if (!response.ok) {
    throw new Error(`Discord delivery was not confirmed (HTTP ${response.status}); ${retryHint}`);
  }
  if (state.label !== sentLabel) {
    await updateLabel(sentLabel, `Discord confirmed delivery but its sent marker failed; ${retryHint}`);
  }
  return { status: "sent" };
};

const main = async () => {
  const [, , phase, ...args] = process.argv;
  if (phase === "publish" && args.length === 0) return publishRelease();
  if (phase !== "announce") {
    throw new Error(
      "Usage: node scripts/release-notes/announcement.mjs <publish|announce [--dry-run] [--manual [--force]]>",
    );
  }
  const { values } = parseArgs({
    args,
    options: { "dry-run": { type: "boolean" }, manual: { type: "boolean" }, force: { type: "boolean" } },
  });
  const result = await announceRelease({ dryRun: values["dry-run"], manual: values.manual, force: values.force });
  if (result.status === "dry-run") console.log(JSON.stringify(result.payload, null, 2));
  else console.log(`Discord announcement: ${result.status}`);
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
