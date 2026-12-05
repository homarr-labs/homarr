# Homarr Agent Rules

## Starting work

- Use [codebase-context](.agents/skills/codebase-context/SKILL.md) to find the owning package and its public exports. Search `@homarr/common` before adding a general-purpose helper. Read the [architecture reference](.agents/skills/codebase-context/references/architecture.md) for changes spanning packages or runtimes, including board bundle size and styling order.
- Use the vocabulary in [GLOSSARY.md](GLOSSARY.md) and check [architecture decisions](docs/adr/) before changing a domain contract. Follow [domain guidance](docs/agents/domain.md) when proposing a different contract.
- When resuming work, check the existing branch or worktree, outstanding edits, and recorded results. Reuse validation for the same code and fixture. Repeat the checks affected by a change in the code or environment.
- Before switching branches or moving edits, inspect `git worktree list` and the status of each affected checkout. Give concurrent work its own checkout from the intended base. Move only the intended changes and preserve existing edits and staging.
- Use the [review checks](docs/agents/review-checks.md) to identify affected entry points, saved data, and failure paths before editing. Verify the applicable cases before handoff.

## Local development

- Follow [local development for issue work](docs/agents/local-development.md) for pinned Node and Bun, worktree-local dependencies, SQLite setup, and browser reproduction. Give demos and reproductions a worktree-local `.env` and a separate database.
- Give concurrent reproductions separate app ports, Redis endpoints, and named browser sessions. Cleanup should target the processes and containers started for that reproduction.
- `bun run dev` starts Next.js only. Start Redis with `bun run docker:dev:up` when needed. Start any [standalone runtime](.agents/skills/codebase-context/references/architecture.md#applications-and-runtimes) the case needs separately.
- Use `bun run dev:cli -- dev` to browse local and PR images. Use `bun run dev:cli -- build <name>` for a checkout image with rebuild provenance and `bun run dev:cli -- build --pr <number>` for a PR build in a temporary checkout.

## Code conventions

- Use oxlint and oxfmt. Prefer simple control flow and use ternaries sparingly, especially in JSX. Keep focused fixes in the existing implementation when it already owns the behavior.
- Use the `ctx7` CLI for library API, configuration, and migration questions. Resolve the library ID before fetching docs and check the installed version before choosing an API. For app UI, also follow the Mantine documentation workflow below.

## Application UI and boards

- Use Mantine and `@tabler/icons-react` in the app. Tailwind is for the docs app. Follow [homarr-mantine-ui](plugins/homarr-mantine/skills/homarr-mantine-ui/SKILL.md) before creating, changing, or reviewing app UI, including its mandatory `get_item_doc` lookups and its rules for the vendored `mantine-*` skills. Prefer theme sizes and spacing tokens, then `rem` for custom sizing where appropriate.
- Study the existing Homarr screens before proposing a redesign. Carry the app's visual language, theme defaults, and shared controls into new screens. Give widgets a useful default view and keep advanced controls discoverable.
- Preserve saved widget options, board geometry, and intentional colors and control placement when changing shared UI. For grid, sizing, or container changes, compare the editor preview and live board using saved layouts at affected widget sizes, board column counts, and narrow and wide viewports. Check nested or collapsed containers when affected and include a layout that did not exhibit the bug.
- Keep the board layout stable while widget data loads. Let independent widgets render while a slow integration loads. For performance claims, compare cold and warm loads with the same board, data, and settings. Measure when the intended content is usable, including data readiness when relevant, and report any measured RAM trade-off.
- Localize UI copy. Keep unit symbols and standard size abbreviations out of translation messages. Use [the shared byte formatter](packages/settings/src/byte-format.ts) in UI so byte counts and rates respect the user's unit setting.
- When changing onboarding or discovery, preserve in-progress choices and manually entered service URLs when suggestions refresh. Check the skipped and completed paths, including the recap and the resulting setup.

## Integration contributions

- Reuse an existing widget when it covers the use case; start with [Statistics](packages/widgets/src/stats/index.ts) for metrics. For read-only Statistics support, follow [Youtarr's Stats provider](packages/integrations/src/stats/providers/youtarr.ts) and register the provider. Update [widget compatibility](packages/definitions/src/widget-integration-map.ts) and the generated [Workshop integration kinds](apps/workshop/generate-integration-kinds.mts) as applicable.
- Verify the saved connection and its behavior in the chosen widget. For a service-specific view, prefer a [Workshop Custom Widget](.agents/skills/homarr-custom-widget/SKILL.md) using the saved integration. Link the listing from the PR and setup guide when available. Add a built-in widget only when existing widgets and Custom Widgets cannot cover the use case; explain the gap in the PR.
- When changing integration request lifetimes or caching, check the [shared request rules](.agents/skills/codebase-context/references/architecture.md#integrations) for cache identity, deadlines, and cancellation.

## Upgrades and persisted data

- Verify startup and the affected upgrade path with existing data when changing migrations, packaging, or runtime defaults. For image changes, check that the image contains what startup needs. Include a representative existing database or configuration alongside fresh setup when both paths are affected.
- Preserve saved settings and data. For a deliberate compatibility break, make unsupported configuration fail clearly and give users actionable migration and rollback instructions. Keep shared-database deployments in scope when changing database support. Follow the [MySQL conversion guide](apps/docs/docs/advanced/mysql-to-sqlite.mdx) for the supported v1-to-v2 paths and their limits.

## Testing

- Add tests only when requested and when they can plausibly prevent a meaningful regression in user-visible behavior or a security boundary. Prefer evidence that exercises the affected path and adds coverage beyond existing checks.
- When validation is needed, run the relevant test files directly or use another focused check. Reserve broad suites, Docker builds, and E2E runs for changes that need that scope.
- Confirm review findings against the changed code and its callers. Verify the fix at the affected boundary before marking it addressed.

## Documentation

- Update user docs only when readers need the information to set up, use, or troubleshoot Homarr and cannot reasonably infer it from the interface or generated API schema.
- Use [documentation-sync](.agents/skills/documentation-sync/SKILL.md) to locate and validate warranted updates. Keep instructions concise and use existing typed metadata from `@homarr/definitions` where the docs app exposes it.

## AI-assisted pull requests

- Check the [PR template](.github/pull_request_template.md) for the target branch and contribution checks.
- For user-visible changes, use the [agent-browser evidence workflow](docs/agents/local-development.md#capture-before-and-after-evidence) to compare unmodified `dev` (or the unchanged target base) with the PR head. Match the fixture and show the affected interaction. For a new integration, show the base picker without the integration, then show the saved integration working in the chosen widget on the head. Label the difference in the evidence table.
- When matching an upstream service, use the reporter's reference and upstream version. State which behavior you reproduced, what a substitute fixture proves, and any differences that still need reporter confirmation.
- Open the PR body with a before/after table. Use `gh pr create --attach` or `gh pr edit --attach` for body uploads. For evidence uploaded in a comment, put the resulting asset URLs in the PR body table. Read back the published body and verify the images render. Keep captures and one-off scripts out of the commit.
- For changes with no user-visible effect, state that in one line in place of the table. Keep the body focused on the problem, resulting behavior, and relevant validation.
- Contributors disclose AI assistance in plain words. The `homarr-triage` skill is reserved for explicit maintainer use. When a maintainer invokes it, put its required disclaimer first.

## Project workflows

- **Issues and pull requests.** Use [the Homarr issue tracker guide](docs/agents/issue-tracker.md). For triage, follow [the exact labels, sizes, and reporter testing states](docs/agents/triage-labels.md). Maintainers who explicitly request `homarr-triage` use [its workflow](.agents/skills/homarr-triage/SKILL.md) for review, follow-ups, and GitHub Project operations.
- **Reporter trials.** Refresh checks and preview evidence after changes to the PR head. Verify the published preview's commit and digest, and record the reporter's result separately. Follow [the triage delivery guide](.agents/skills/homarr-triage/references/delivery.md#testing-merge-and-release-states) for how to hand off a trial and when to close a report.
- **Releases and changelogs.** Use [release-notes](.agents/skills/release-notes/SKILL.md) to read merged PRs in the release range, write for self-hosters, and verify links, upgrade actions, and assets. When verifying a release, check the requested tag, GitHub release, and registry image separately. For Workshop, check its [deployment workflow](.github/workflows/workshop.yml) for the applicable jobs and tags.
- **tRPC exposure through MCP.** Use [mcp-integration](.agents/skills/mcp-integration/SKILL.md) for authorization, schema design, and eager router registration.
- **Mantine MCP.** The [Homarr Mantine plugin](plugins/homarr-mantine/plugin.json) bundles the UI skill and its pinned docs server. The project marketplace and `.codex/config.toml` register it. Clients that require manual registration can run `codex plugin marketplace add .` and `codex plugin add homarr-mantine@homarr-local` from the repo root. Keep credentials in local dotfiles.
- Portable skills are in `.agents/skills/`, with Claude-compatible discovery through `.claude/skills`.

## Chat summaries

- Say what changed, why it helps, and what the evidence verifies in plain language. Use the Visualize skill's inline HTML for a visual TLDR in chat.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. When agent guidance is enabled, keep the block committed to avoid an uncommitted change on the next agent invocation. This repository disables agent guidance in `turbo.json`.
<!-- END:turborepo-agent-rules -->
