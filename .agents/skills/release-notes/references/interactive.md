# Interactive release notes and regeneration

## Draft from a release range

Use an authenticated GitHub CLI. Collect the actual merged PRs against the requested previous tag and target tag or branch:

```sh
bun .agents/skills/release-notes/scripts/collect-release-input.ts --from v2.11.1 --to v2.12.0 --version 2.12.0
```

Check that the collected comparison covers the intended release. Read the supplied PR summaries and linked reports, lead with visible changes, and show the draft to the maintainer. Keep the artwork placeholder in draft notes when it applies.

## Regenerate published notes

Use [the regeneration script](../../../../scripts/release-notes/regenerate.mjs) with `--dry-run --out` to save the draft for review. For example:

```sh
notes_dir=$(mktemp -d)
node scripts/release-notes/regenerate.mjs --tag v2.12.0 --dry-run --out "$notes_dir/v2.12.0.md"
```

- For a non-patch release with new integrations or widgets, choose a separate published staging ref for draft artwork. Pass `--art-ref <draft-art-ref>` when generating the draft. Put the generated SVG and PNG under `docs/img/releases/<version>/` on that ref and verify the raw URLs. Keep that ref available after publication and leave the previously published assets available during review.
- When reusing existing artwork at the chosen ref, use `--no-art`. Omit the staging ref for a patch or release that has no artwork. When drafting a batch, run releases in order using `--dry-run --out <dir>/<tag>.md --context-dir <dir>` so the rewritten previous release is available to the next one.
- A dry run without AI notes may return GitHub-generated fallback text. Identify that fallback when showing the draft. Batch drafts require AI notes.

After explicit maintainer authorization, publish the exact reviewed file. The regeneration script generates a new body each time it runs, so update the release directly:

```sh
gh release edit v2.12.0 --repo homarr-labs/homarr --notes-file "$notes_dir/v2.12.0.md"
```

Read back the release body and verify the actual artwork URLs after publication. When checking a new release's delivery, verify the release, tag, and registry image separately.
