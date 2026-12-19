import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";

import { generateAiNotes } from "./ai-notes.mjs";
import { generateGithubNotes } from "./github-notes.mjs";
import { repositoryRoot } from "./paths.mjs";
import { withUpgradeNotes } from "./upgrade-notes.mjs";

const execFileAsync = promisify(execFile);

const aiTimeoutMilliseconds = 8 * 60 * 1000;
const stableTag = /^v\d+\.\d+\.\d+$/;
const repository = process.env.GITHUB_REPOSITORY ?? "homarr-labs/homarr";

const usage = `Usage: node scripts/release-notes/regenerate.mjs --tag <vX.Y.Z> [options]

  --dry-run         Print or write the notes instead of editing the GitHub release
  --out <file>      Write the notes to this file (dry runs print to stdout otherwise)
  --no-art          Do not render the what's-new image, link the one already committed at the art ref
  --art-ref <ref>   Git ref the what's-new image is read from and linked at (default: the tag)
  --context-dir <dir>  Read <dir>/<tag>.md as the body of a previous release instead of its published notes,
                    so a backfill with --out <dir>/<tag>.md lets each release see the rewritten one before it

Needs an authenticated gh. OPENROUTER_API_KEY enables the AI notes and RELEASE_NOTES_MODEL picks the model.
For OpenAI BYOK, prioritize your key and disable shared capacity fallback in the OpenRouter workspace.
Routing to OpenAI alone does not prevent fallback charges. GPT-OSS models use normal provider routing.
Without OPENROUTER_API_KEY, a dry run prints GitHub-generated notes; a real run or a --context-dir batch stops instead.
Rendered art lands in docs/img/releases/<version>/ and has to be committed before the art ref can serve it.`;

const logger = {
  log: (...messages) => console.error(...messages),
  warn: (...messages) => console.error(...messages),
};

const findPreviousStableTag = async (tag) => {
  const { stdout } = await execFileAsync("git", ["tag", "--list", "v*", "--sort=-v:refname", "--merged", `${tag}^`], {
    cwd: repositoryRoot,
  });
  const previous = stdout
    .split("\n")
    .map((line) => line.trim())
    .find((candidate) => stableTag.test(candidate) && candidate !== tag);
  if (!previous) {
    throw new Error(`No stable tag found before ${tag}`);
  }
  return previous;
};

const main = async () => {
  const { values } = parseArgs({
    options: {
      tag: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      out: { type: "string" },
      "no-art": { type: "boolean", default: false },
      "art-ref": { type: "string" },
      "context-dir": { type: "string" },
    },
  });

  if (!values.tag || !stableTag.test(values.tag)) {
    console.error(usage);
    throw new Error("--tag must look like v2.12.0");
  }

  const tag = values.tag;
  const previousTag = await findPreviousStableTag(tag);
  const env = { ...process.env, GITHUB_REPOSITORY: repository };

  logger.log("Regenerating notes for %s (previous release %s)", tag, previousTag);

  let aiNotes = null;
  if (process.env.OPENROUTER_API_KEY) {
    try {
      aiNotes = await generateAiNotes({
        cwd: repositoryRoot,
        env,
        logger,
        repository,
        version: tag.slice(1),
        tag,
        target: tag,
        previousTag,
        artRef: values["art-ref"] ?? tag,
        renderArtFiles: !values["no-art"],
        contextDirectory: values["context-dir"] && resolve(values["context-dir"]),
        signal: AbortSignal.timeout(aiTimeoutMilliseconds),
      });
    } catch (error) {
      logger.warn("AI release notes failed", error);
    }
  } else {
    logger.warn("OPENROUTER_API_KEY is not set");
  }

  if (!aiNotes && (!values["dry-run"] || values["context-dir"])) {
    throw new Error(
      "No AI notes were produced, so nothing was written. Use --dry-run without --context-dir to inspect the fallback.",
    );
  }

  let body = aiNotes?.body;
  if (!aiNotes) {
    logger.warn("Using the GitHub generated notes as the dry-run output");
    body = await generateGithubNotes({ cwd: repositoryRoot, env, repository, tag, target: tag, previousTag });
  }
  body = withUpgradeNotes(tag, body);

  if (values["dry-run"]) {
    if (values.out) {
      await writeFile(values.out, `${body}\n`);
      logger.log("Wrote notes to %s", values.out);
      return;
    }
    process.stdout.write(`${body}\n`);
    return;
  }

  const directory = await mkdtemp(join(tmpdir(), "homarr-release-notes-"));
  try {
    const notesFile = values.out ?? join(directory, "notes.md");
    await writeFile(notesFile, `${body}\n`);
    await execFileAsync("gh", ["release", "edit", tag, "--repo", repository, "--notes-file", notesFile], {
      cwd: repositoryRoot,
      env,
    });
    logger.log("Updated the notes of release %s", tag);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
