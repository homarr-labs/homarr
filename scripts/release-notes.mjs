import { execFile } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";

import { addFallbackArt, generateAiNotes } from "./release-notes/ai-notes.mjs";
import { generateGithubNotes } from "./release-notes/github-notes.mjs";
import { withUpgradeNotes } from "./release-notes/upgrade-notes.mjs";

const execFileAsync = promisify(execFile);

const aiTimeoutMilliseconds = 8 * 60 * 1000;

const tagExists = async (cwd, tag) => {
  try {
    await execFileAsync("git", ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`], { cwd });
    return true;
  } catch {
    return false;
  }
};

const isNewStableRelease = async ({ branch, cwd, lastRelease, nextRelease }) => {
  if (branch.name !== "main" || branch.prerelease || !lastRelease.gitTag) return false;
  return !(await tagExists(cwd, nextRelease.gitTag));
};

const tryAiNotes = async (release) => {
  try {
    return await generateAiNotes({
      ...release,
      artRef: release.tag,
      renderArtFiles: true,
      signal: AbortSignal.timeout(aiTimeoutMilliseconds),
    });
  } catch (error) {
    release.logger.warn("AI release notes failed, using GitHub generated notes", error);
    return null;
  }
};

const generateReleaseBody = async (context) => {
  const { cwd, env, logger, lastRelease, nextRelease } = context;
  if (env.RELEASE_DISCORD_FILE) {
    await rm(env.RELEASE_DISCORD_FILE, { force: true });
  }

  const release = {
    cwd,
    env,
    logger,
    repository: env.GITHUB_REPOSITORY,
    version: nextRelease.version,
    tag: nextRelease.gitTag,
    target: nextRelease.gitHead,
    previousTag: lastRelease.gitTag,
  };
  if (!(await isNewStableRelease(context))) return generateGithubNotes(release);

  if (env.OPENROUTER_API_KEY) {
    const aiNotes = await tryAiNotes(release);
    if (aiNotes) {
      if (env.RELEASE_DISCORD_FILE) await writeFile(env.RELEASE_DISCORD_FILE, JSON.stringify(aiNotes.discord));
      return aiNotes.body;
    }
  }

  const body = await generateGithubNotes(release);
  if (nextRelease.type === "patch") return body;
  return addFallbackArt(release, body);
};

export async function generateNotes(_pluginConfig, context) {
  const { nextRelease } = context;
  const body = nextRelease.notes || (await generateReleaseBody(context));
  return withUpgradeNotes(nextRelease.gitTag, body);
}
