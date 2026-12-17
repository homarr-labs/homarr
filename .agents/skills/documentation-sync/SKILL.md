---
name: documentation-sync
description: Update Homarr user docs when setup, upgrade, permissions, or troubleshooting needs new or corrected information.
---

# Documentation Sync

## Decide what users need

Apply the documentation rule in [AGENTS.md](../../../AGENTS.md#documentation). Name the information a user would otherwise miss, such as a credential scope, minimum upstream version, changed default, upgrade action, or an existing behavior they could mistake for a failure. Explain what they need to do and what to expect. Visible controls and generated API fields already explain themselves.

## Update the owning page

- **Integrations and widgets.** Find the existing page and typed metadata under `apps/docs/docs/integrations` or `apps/docs/docs/widgets`. Use the adjacent `index.mdx` and `index.ts` patterns. For a Statistics integration, document provider-specific prerequisites and non-obvious metric semantics in its integration page. Reuse the Statistics reference for the widget itself. When a page would add no needed information, follow the doc-slug convention in the [docs README](../../../apps/docs/README.md#validate).
- **Setup and upgrades.** Update the appropriate installation, advanced, or command-line page. Check actual image tags, environment variable names, and supported source and destination versions against code. Spell out backup or rollback steps when the upgrade requires them.
- **API and permissions.** Use `apps/docs/docs/management/api/index.mdx` or the affected feature page for information beyond the generated schema. When the public contract changes, refresh the checked-in OpenAPI document with `bun run scripts:update-openapi` and verify it with `bun run check:openapi`.
- **Other behavior.** Search `apps/docs/docs` by the user-facing term. Update the existing task, Custom Widget, Workshop, or management page where a user would look for the answer.

## Verify the published path

Check names, defaults, version qualifiers, and links against the current implementation. For external services, distinguish an unavailable result from a measured zero and verify permission claims under each relevant configuration. Keep instructions in one place and remove claims superseded by the change.

Select the applicable checks in the [docs README](../../../apps/docs/README.md#validate). Use the built export to verify changed MDX, navigation, and internal anchors when they are affected.
