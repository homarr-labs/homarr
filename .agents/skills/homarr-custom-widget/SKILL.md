---
name: homarr-custom-widget
description: Author, repair, preview, install, or update Homarr Custom JSX v2 widgets. Use for an importable definition or for Workshop widget setup.
---

# Homarr Custom Widget

## Choose the workflow

- **Author or repair.** Use the [manifest schema](references/schema.md) for sources, requests, and options. Use the [runtime guide](references/runtime.md) for response paths, component props, and interactions. For an edit, open the existing widget and preserve its identity, bindings, and unrelated behavior. Follow the Statistics baseline in [AGENTS.md](../../../AGENTS.md#integration-contributions) when the request also adds a new integration.
- **Workshop.** Use `customWidget_workshopSearch` and `customWidget_workshopGet` to identify the listing. When asked to install it, use `customWidget_workshopInstall` and configure its sources. For an installed widget update, use `customWidget_workshopCheckUpdate` and apply the reviewed revision with `customWidget_workshopUpdate`. Obtain explicit confirmation before accepting changed permissions or replacing local edits. Refresh the review if the revision or local state changes.
- **Definition only.** Return one complete fenced `json` definition with a single JSX `template` string. If tools are unavailable, name the missing preview, rendering, or persistence evidence.

## Build the candidate

1. Reuse verified samples or shipped examples. Discover unknown names with `customWidget_findComponents` and batch the needed documents with `customWidget_getComponents`. Reuse `contextAlreadyLoaded` and advance on `phaseComplete`. Follow the tool's recovery instructions when a call cannot advance the workflow.
2. Build a `homarr-custom-widget-v2` manifest with `sources.default`, keyed requests, and one JSX expression. Prefer `templateLines` for multiline tool input. For saved integrations, bind a matching integration that the user can configure. Keep credentials in Homarr and read the [security constraints](references/security.md) when a widget uses network access, authentication, or actions.
3. Preserve real response shapes, identifiers, and units. Keep unknown values distinct from zero. Verify loading, empty, error, and success states. Bind controls to a request or visible selection, and check keyboard, touch, and responsive behavior for the affected controls.

## Preview and save

1. Validate the complete candidate with `customWidget_previewCreate`. Pass `definitionId` for an edit. Use `customWidget_validateTemplate` for isolated JSX diagnostics when needed.
2. Configure sources in Homarr. Use `customWidget_previewQuery` for each returned query and `customWidget_previewAction` for each simulated action. Verify output paths and invocation parameters against the JSX. Run live actions only when explicitly requested.
3. Fix concrete diagnostics. For manifest changes create a fresh preview. For JSX-only changes use `customWidget_previewReviseTemplate`. Repeat the preview checks affected by the change and satisfy the updated preview's save requirements. If a renderer is available, inspect the result at the relevant sizes.
4. Restore unrelated changes reported in `removedFromSaved`. Acknowledge only removals the user requested and verify the saved behavior separately. When asked to persist, use `customWidget_updateFromPreview` for edits or `customWidget_createFromPreview` for new widgets. Follow `nextAction` once and report the verified result.

Stop a repeatedly stalled path once retries stop changing the evidence. Report which stage completed and what remains for the requested result.
