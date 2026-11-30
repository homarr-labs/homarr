# Local development for issue work

Use a source dev server to reproduce the issue and iterate. Use the published PR image for a reporter trial.

## Prepare the checkout

- Use the Node and Bun versions in [`mise.toml`](../../mise.toml). With mise, run `mise exec -- bun install --frozen-lockfile` from the worktree. Install in each checkout so workspace links resolve to that checkout's source.
- Create `.env` from [`.env.example`](../../.env.example) if it is absent. Preserve existing values. Generate local secrets without printing them in chat or logs.
- For a SQLite repro, create a writable directory and set `DB_URL` to an absolute path in it. The migration and app can run from different working directories. Use the same URL for both. Run `bun run db:migration:sqlite:run` to apply migrations and seed the database. Use `bun run db:seed` for explicit reseeding. If a native SQLite module fails to load, check the pinned Node version and the checkout's native dependencies.
- For a writable demo fixture, use `DEMO_MODE=true` and `DEMO_READ_ONLY=false`. Enable `UNSAFE_ENABLE_MOCK_INTEGRATION=true` only in a local fixture that needs mock integrations.

## Isolate concurrent reproductions

Allocate a different SQLite file, app port, Redis endpoint, and named browser session per worker. The [development Compose service](../../development/development.docker-compose.yml) has a fixed Redis container name and port. For each additional worker, use a separately named Redis container with its own host port bound to loopback. Set `REDIS_IS_EXTERNAL=true`, `REDIS_HOST=127.0.0.1`, and `REDIS_PORT` to that port. Redis database indexes do not isolate pub/sub channels.

## Reproduce in the browser

Start Next.js on your allocated port, for example `PORT=3100 mise exec -- bun run dev`. Check readiness at `/api/health/ready`. Start [standalone runtimes](../../.agents/skills/codebase-context/references/architecture.md#applications-and-runtimes) only when the case needs them.

Use `agent-browser` with your named session. Wait for the affected controls to hydrate and confirm they respond. If they render without responding, check browser errors and whether the dev server allows the browser's origin.

## Capture before and after evidence

Load `agent-browser skills get core` first. In the worktree, start a named session and use a separate evidence directory:

```bash
export AGENT_BROWSER_SESSION="$(agent-browser session id --scope worktree --prefix pr-proof)"
evidence_dir="$(mktemp -d /tmp/homarr-proof.XXXXXX)"
agent-browser open http://localhost:3100
agent-browser snapshot -i
```

Use the allocated local URL. On the unchanged base, navigate to the reported state and capture `agent-browser screenshot "$evidence_dir/before.png"`. Repeat on the PR head and capture `after.png`. Use fresh snapshots after interaction or navigation. Match the route, account permissions, fixture data, theme, viewport, and settings. For keyboard and touch changes, exercise the affected input mode. Show the open menu or tooltip, the result after save and reload, or the relevant timing states as applicable. Use a short recording when a screenshot cannot show the transition.

For a new integration, reach the configured Statistics widget through the normal add flow. Capture the available metrics and actual values from a safe fixture or test service. Describe which backend behavior the fixture establishes.

Inspect both captures before attaching them to the PR. Close the named browser session with `agent-browser close`.

Stop the processes and Redis container you started. Keep the fixture and evidence when a follow-up needs to reproduce the same state.
