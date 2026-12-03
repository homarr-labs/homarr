---
name: codebase-context
description: Trace behavior across Homarr packages or runtimes, choose the owning package, and find existing shared APIs before adding helpers.
---

# Homarr Codebase Context

1. Start at the affected entry point. Trace its actual callers and the package that owns the behavior. Check the nearest `package.json`, public exports, and sibling implementations in the current checkout.
2. Before adding a helper, use the [common API guide](references/common.md) to locate existing utilities and choose the correct runtime entry point. Reuse the public export across package boundaries.
3. When work crosses packages or runtimes, use the [architecture reference](references/architecture.md) to find the owning layer and its constraints. For board code, check client module loading, hydration, and both editor and view paths. For integration work, follow the Statistics baseline in [AGENTS.md](../../../AGENTS.md).
4. Before handing off, verify the caller set, affected runtime, and any generated outputs implied by the change. Use the [review checks](../../../docs/agents/review-checks.md) for changed contracts and alternate paths.

Use the checkout's `mise.toml` and `package.json` for local tool versions. Read the production entrypoint and Dockerfile when the distinction between the host toolchain and container runtime matters. For local setup and isolated reproductions, follow [the development guide](../../../docs/agents/local-development.md).
