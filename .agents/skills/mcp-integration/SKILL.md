---
name: mcp-integration
description: Expose or review Homarr tRPC procedures as MCP tools. Check permissions, tool names, input schemas, and the eager router.
---

# MCP Integration

## Decide what to expose

Expose actions and data an MCP client needs, such as list, get, search, health, or statistics queries. Keep session and onboarding internals, subscriptions, streams, and credential values off the tool surface. Review authorization, returned data, and consequences before exposing sensitive or destructive operations.

## Preserve the procedure contract

1. Locate the owning procedure and its existing permission checks. Compare the normal app path and the MCP caller. Keep board, integration, and other resource access checks in server-owned logic, including when an API key is used.
2. Set `mcp.enabled` in `.meta()` on the procedure. Use a stable name. The [extractor](../../../packages/api/src/mcp-tools.ts) derives `router_procedure` by default and excludes duplicate names. Describe the result or side effect, supported integrations, where callers obtain IDs, required permissions, and any limits or confirmation semantics.
3. Use bounded, top-level Zod object inputs for parameterized tools. A no-input procedure can omit `.input()`. Review the emitted JSON Schema when the tRPC parser applies defaults, transforms, or chained inputs. Keep secrets in server-owned storage. Accept secret inputs only in encrypted configuration flows.
4. Preserve read-only metadata on procedures. Set `mcp.effect: "additive"` only for additive mutations. The tool annotations inform clients. Server-side authorization enforces access.
5. Register the smallest owning router eagerly in [mcp.ts](../../../packages/api/src/mcp.ts). Import a needed subrouter directly when the application router loads it lazily.

## Verify the exposed surface

Inspect the extracted tool and diagnostics. Check that its name, input schema, and annotations match the procedure. For permission-sensitive changes, verify an allowed call and a caller without the required access. Use a scoped key for a manual probe and keep credentials and sensitive results out of its output.

Use the [testing policy](../../../AGENTS.md#testing) to choose targeted validation. Existing coverage lives in the [extractor spec](../../../packages/api/src/test/mcp.spec.ts) and the [transport spec](../../../apps/nextjs/src/app/api/mcp/%5Btransport%5D/route.spec.ts).
