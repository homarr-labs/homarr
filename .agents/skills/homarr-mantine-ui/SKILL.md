---
name: homarr-mantine-ui
description: Build or review Homarr application UI, and set the Homarr rules that take precedence over the vendored mantine-* skills. Discover Mantine components, verify their installed APIs, and use built-in props and the Styles API.
---

# Homarr Mantine UI

## Discover the right component

1. Check the owning workspace's Mantine version and search `packages/ui` for a shared primitive. The docs server is pinned independently in `plugins/homarr-mantine/mcp.json`. Confirm that the chosen prop, hook, selector, or variable exists in the app's installed version.
2. Use the Mantine MCP `list_items` catalog for component discovery. Start with `kind: "component"` and use package, category, or query filters as useful. Check existing hooks when they can supply the interaction.
3. Call `get_item_doc` for each component or hook introduced, changed, or reviewed before implementing or drawing conclusions. Reuse previously fetched docs for the same API. Use `full: true` for styling and read `styles-style-props` and `styles-styles-api` when working on overrides. Component prop and API lookups supplement the full docs.

If the MCP docs are unavailable, use the component's official LLM Markdown page. Find it through the result's `llmUrl` or the [Mantine documentation index](https://mantine.dev/llms.txt). Report the unavailable lookup and verify the installed API.

## Use the official Mantine skills

The other `mantine-*` skills in `.agents/skills` are vendored from [mantinedev/skills](https://github.com/mantinedev/skills) and written for Mantine 10.x. Load the task skill (form, combobox, calendar, schedule, theming, custom components, testing) for its patterns. These Homarr rules take precedence over them:

- Target the Mantine version the owning workspace installs. While it is 9.x, treat every code sample as 10.x: use the 9.x API a skill names under "Coming from 9.x", and confirm each other import, prop and default in `node_modules/@mantine/*/lib`. `useModal`, `useCalendar`, `withBlockChildren`, drawer date pickers and the uncontrolled `useForm` default are 10.x-only.
- Use only `@mantine/*` packages the workspace depends on. Tables use the workspace's existing table library, such as `mantine-react-table` or `mantine-datatable`.
- Homarr's existing screens and `packages/ui` set the visual language. Keep their variants, radius, dimmed secondary text, surfaces and spacing where the `mantine-ui` skill suggests another look. Run its `check.mjs` on the owning workspace's source folder, such as `apps/nextjs/src`, and treat the result and the review pass as advice.
- Tests follow Homarr's `vitest.config.mts`: `*.spec.ts(x)` files that render with React's `createRoot` and `act` inside `MantineProvider env="test"`. Keep the existing include patterns and dependencies when applying the `mantine-testing` skill.
- For the 10.x upgrade, follow the [9.x to 10.x migration guide](https://mantine.dev/llms/guides-9x-to-10x.md). Refresh the vendored skills by bumping the ref in `scripts/sync-mantine-skills.sh` and running it.

## Style the owning component

Use the first level that expresses the behavior:

1. Component props and variants, including a polymorphic `component` prop when only the rendered element changes.
2. Layout and responsive style props on `Group`, `Stack`, `Flex`, `Grid`, `SimpleGrid`, or `Box`. Use the app theme's spacing, sizes, and color tokens.
3. The Styles API's documented inner selectors and public CSS variables through `styles` and `vars`.
4. A CSS module through `classNames` for selectors or responsive rules that the preceding options cannot express. Use selector specificity for an intentional override on the same element. Production CSS order can differ from local development.

## Check the interaction

Verify the normal entry point and shared callers the change touches. For dialogs, check keyboard focus when they close. For hover-only controls, check touch and keyboard separately. Keep localized accessible labels separate from programmatic selectors.

For user-visible work, follow `docs/agents/local-development.md` in the Homarr checkout to capture the same interaction on the unchanged base and the PR head.
