# Review checks from closed PRs

Before editing, use the applicable sections to identify alternate entry points, saved state, and failure paths. Before handoff, verify those paths against the current code and the accepted behavior. Treat review comments as leads and use focused evidence under the [testing policy](../../AGENTS.md#testing).

## Editing, navigation, and input

- Exercise the relevant input modes and alternate entry points. Check keyboard focus after a dialog closes, touch on controls that normally appear on hover, and the compact layout when controls can disappear. Keep translated labels separate from programmatic identifiers.
- Start with saved data. Exercise edit, cancel, save, and reload. Keep dirty drafts when switching items or remounting an editor until the user resolves them. When changing a drag or resize, compare the saved geometry, rendered preview, and placement after cancel or commit.

Nested dialogs lost focus, Docker actions handled touch and unavailable states differently, and the in-place editor loaded saved options differently from the existing editor. [#7609 focus](https://github.com/homarr-labs/homarr/pull/7609#discussion_r4578645876), [#7498 touch](https://github.com/homarr-labs/homarr/pull/7498#discussion_r4499015629), [#7503 saved options](https://github.com/homarr-labs/homarr/pull/7503#discussion_r4500632697).

## Async work and failure states

- Recheck the active entity, board, tab, or edit session before applying an async result. Exercise late and out-of-order results, leaving the flow, failed deferred loads, and retry. Keep newer edits when a stale snapshot or failed request settles.
- Verify who owns the deadline, cancellation, and cleanup. Check the upstream operation and response body when the transport can stall. Preserve the specific error or timeout category and any useful partial data.

Deferred paste could select items on a previous tab, older live patches could overwrite a fresh snapshot, and a timeout could discard Open-Meteo diagnostics. [#7673 stale paste](https://github.com/homarr-labs/homarr/pull/7673#discussion_r4657281913), [#7521 live snapshot](https://github.com/homarr-labs/homarr/pull/7521#discussion_r4507540936), [#7677 diagnostics](https://github.com/homarr-labs/homarr/pull/7677#discussion_r4693904973).

## Validation and writes

- Compare validation across editing, server writes, import, and reload. Apply the same invariants to manual edits, presets, and moves. If an edit is invalid, surface the error before committing it.
- Protect concurrent partial updates so they preserve unrelated changes. Recheck the identity, kind, or other values used for validation when writing. For multi-step persistence, check what a failure leaves behind and whether a retry is safe.

Theme writes accepted palettes rejected on import, a board patch could replace a concurrent edit, and a failed seed could leave a partial board that a retry skipped. [#7645 theme validation](https://github.com/homarr-labs/homarr/pull/7645#discussion_r4640793047), [#7611 concurrent patch](https://github.com/homarr-labs/homarr/pull/7611#discussion_r4584823137), [#7577 seed retry](https://github.com/homarr-labs/homarr/pull/7577#discussion_r4573357160).

## Integration contracts

- Check response shapes against the supported upstream version. Preserve the difference between a measured zero, an unavailable value, and malformed present data. Use the same units for current values and history. Check which results can remain available when an optional request fails.
- Verify the actual credential scope, including configuration-dependent exceptions. Reuse server-side permission and authentication rules for alternate entry points. Give users actionable, redacted failure details.

The reviews flagged nullable pfSense metrics, Homey history scaling, and independent Jackett failures. Youtarr's status-key documentation needed to say when its access restriction applies. [#7621 missing vs malformed](https://github.com/homarr-labs/homarr/pull/7621#discussion_r4693956460), [#7646 Homey history](https://github.com/homarr-labs/homarr/pull/7646#discussion_r4633225930), [#7484 partial failures](https://github.com/homarr-labs/homarr/pull/7484#discussion_r4494040629), [#7665 key scope](https://github.com/homarr-labs/homarr/pull/7665#discussion_r4693781277).

## Generated outputs and delivery

- Follow a changed contract through its registries, generated schema, and user-facing configuration. For workflows, check the actual trigger, ref type, queue behavior, and the outputs used by downstream jobs. Exercise draft and retry paths when the change publishes artifacts.

Reviewers flagged a missing OpenAPI update, a tag accepted as a branch for deployment, and a pending translation upload that a shared queue could replace. [#7608 OpenAPI review](https://github.com/homarr-labs/homarr/pull/7608#discussion_r4578546958), [#7491 ref validation](https://github.com/homarr-labs/homarr/pull/7491#discussion_r4494601061), [#7430 queue behavior](https://github.com/homarr-labs/homarr/pull/7430#discussion_r4433403001).

## Review sample

Twelve reviewers read CodeRabbit threads on 72 closed PRs from 30 October to 30 November 2026, including 60 merged and 12 closed without merge. The sample contains 283 inline threads. It was selected for review coverage from recent PRs with CodeRabbit participation, so counts describe the sample. The examples include review observations and maintainer-confirmed fixes. Thread resolution alone records disposition and needs code or follow-up evidence to establish a fix.

<details>
<summary>PRs reviewed</summary>

7685, 7683, 7681, 7680, 7679, 7678, 7677, 7673, 7672, 7665, 7651, 7646,
7645, 7643, 7639, 7635, 7622, 7621, 7611, 7609, 7608, 7599, 7583, 7579,
7577, 7576, 7569, 7554, 7552, 7545, 7540, 7539, 7538, 7535, 7534, 7531,
7529, 7525, 7522, 7521, 7503, 7500, 7498, 7497, 7491, 7486, 7484, 7481,
7472, 7468, 7464, 7463, 7462, 7461, 7460, 7458, 7456, 7455, 7444, 7443,
7442, 7437, 7435, 7430, 7428, 7413, 7406, 7405, 7404, 7402, 7400, 7398.

</details>
