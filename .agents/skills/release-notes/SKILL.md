---
name: release-notes
description: Draft, review, or regenerate Homarr release notes and announcements from the merged PRs in the release range.
---

# Release notes

CI uses this file and the worked example as its instructions. In CI, use the supplied JSON and return the structured output below. In chat, collect the release input before drafting. Use [the interactive procedure](references/interactive.md) for collection or authorized regeneration of a published release.

## Select and verify changes

- Write in English for self-hosters. State the visible change and any upgrade action in short, neutral sentences. Name features directly. Keep prose and Discord copy free of emojis, slogans, and marketing language.
- Ground every claim in the supplied PR title, body, linked issues, or labels. A thin PR body supports only the visible fact stated in its title. Use recent releases that follow this format for structure and density. Source the content from the release being written.
- Put features in New, visible refinements and performance work in Improved, and bug fixes in Fixed. Omit routine maintenance, dependency bumps, translation syncs, and triage work from the curated lists. Use linked issues for the user-facing symptom.
- Treat a breaking marker or a stated migration requirement as an upgrade action. Preserve conditions such as a required version, storage migration, or renamed setting.

## Write the release body

1. **Title and summary.** Use `# Homarr vX.Y.Z: <main changes>` with the one or two most important changes named plainly. Under the title, add one or two concise sentences.
2. **Upgrade alert.** Use `> [!IMPORTANT]` for breaking changes or required upgrade actions. A major release requires the alert with the supported migration steps. Use `> [!TIP]` at most once for a setting users would otherwise miss.
3. **Highlights.** Choose two to four important new features or improvements. Give each a plain `###` heading, a one- or two-sentence explanation, and an applicable PR after screenshot. Keep the credited one-line entry in New or Improved. Lead with the most useful screenshot, which can also appear in Discord.
4. **New integrations and widgets.** For a non-patch release with `newItems`, use the heading `## New integrations and widgets`. Place `{{RELEASE_ART}}` once on its own line, followed by a blank line and the icon, name, and description table. Use the provided `iconUrl` with `width="24" height="24"`, or an empty cell when absent.
5. **New, Improved, Fixed.** Omit empty sections. Use one bullet per PR: `- **Short lead:** What changed for the user. by @login in [#123](PR_URL)`. Use the supplied author and full PR URL. Move the user-relevant long tail under `<details><summary>All changes</summary>`, with blank lines around its body and the same bullet format.
6. **Thanks and comparison.** When supplied, thank first-time contributors and link their PRs. End with `**Full Changelog**: <compareUrl>` using the input URL.

For a patch release, use the version title with an optional short description of the main fix, one summary sentence, a warranted upgrade alert, a Fixed list, and the final comparison line. Skip highlights and artwork.

For a highlight image, choose a supplied after screenshot that demonstrates the change. Use its original URL, alt text, and provided `displayWidth` in `<img src="URL" alt="ALT" width="WIDTH">` on its own line. Omit images without a known display width.

## CI output

Return only the JSON object expected by the release pipeline:

- `body` is the release Markdown.
- `discord` contains `title` (plain text, around 100 characters), `summary` (one or two plain sentences), and `highlights` (two to four lines of plain text without bullet markers).
- `art` contains one entry per new item when the release uses artwork, with `slug`, a five- to ten-word `oneLiner`, and `screenshotUrl` copied from that PR's supplied images or `null`. Use an empty array for a patch or a release without new items.

The input supplies `version`, `tag`, `previousTag`, `releaseType`, `compareUrl`, `newItems`, `firstTimeContributors`, `pullRequests`, and `recentReleases`. Check every PR link and author, the artwork condition, upgrade actions, and the closing comparison URL before returning.

Use [the worked example](references/example.md) for the release body structure. For user documentation beyond the notes, follow `documentation-sync`.
