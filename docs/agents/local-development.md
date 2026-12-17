# Local development for issue work

Use a source dev server to reproduce the issue and iterate. Use the published PR image for a reporter trial.

## Prepare the checkout

- Use the Node and Bun versions in [`mise.toml`](../../mise.toml). With mise, run `mise exec -- bun install --frozen-lockfile` from the worktree. Install in each checkout so workspace links resolve to that checkout's source.
- Create `.env` from [`.env.example`](../../.env.example) if it is absent. Preserve existing values. Generate local secrets without printing them in chat or logs.
- For a SQLite repro, create a writable directory and set `DB_URL` to an absolute path in it. Use the same URL for the app and migration because they can run from different working directories.
- For a writable demo fixture, set `DEMO_MODE=true` and `DEMO_READ_ONLY=false` in the local `.env` before migrating.
- The example `.env` enables mock integrations. Set `UNSAFE_ENABLE_MOCK_INTEGRATION=false` unless the fixture needs mocks.
- Run `bun run db:migration:sqlite:run` to apply migrations and seed the database. The seed reads `DEMO_MODE` at this step. If the database was initialized before enabling demo mode, run `bun run db:seed` with demo mode enabled. For native SQLite load failures, check the pinned Node version and the checkout's native dependencies.

## Isolate concurrent reproductions

Allocate a different SQLite file, app port, Redis endpoint, and named browser session per worker. For the first worker, start Redis with `bun run docker:dev:up`; the [development Compose service](../../development/development.docker-compose.yml) has a fixed container name and port. For each additional worker, use a separately named Redis container with its own host port bound to loopback. Set `REDIS_IS_EXTERNAL=true`, `REDIS_HOST=127.0.0.1`, and `REDIS_PORT` to that port. Redis database indexes do not isolate pub/sub channels.

## Reproduce in the browser

Bind the local Next.js server to loopback, especially for a writable demo with shared demo credentials. Use the allocated port, for example `PORT=3100 mise exec -- bun run dev --hostname localhost`. Binding to `127.0.0.1` can cause `/init` to redirect to itself when the proxy rewrites the locale URL to `localhost`.

Use `localhost` for both health checks and the browser because the server may listen on `127.0.0.1` or `::1`. Before opening the browser, check `/api/health/ready` for startup and `/api/health/live` for database and Redis connectivity. Start [standalone runtimes](../../.agents/skills/codebase-context/references/architecture.md#applications-and-runtimes) only when the case needs them.

Use `agent-browser` with your named session. Wait for the affected controls to hydrate and confirm they respond. If they render without responding, check browser errors and whether the dev server allows the browser's origin.

## Capture before and after evidence

Load `agent-browser skills get core` first. In the worktree, use a unique evidence directory to give each worker its own named browser session:

```bash
evidence_dir="$(mktemp -d /tmp/homarr-proof.XXXXXX)"
export AGENT_BROWSER_SESSION="$(agent-browser session id --scope worktree --prefix "pr-proof-${evidence_dir##*.}")"
agent-browser open http://localhost:3100
agent-browser snapshot -i
```

Use the allocated local URL. If Chromium fails to start with a sandbox error on an isolated Linux host, pass `--args "--no-sandbox"` on the first `agent-browser open`. On the unchanged base, navigate to the reported state and capture `agent-browser screenshot "$evidence_dir/before.png"`. Repeat on the PR head and capture `after.png`. Use fresh snapshots after interaction or navigation. Match the route, account permissions, fixture data, theme, viewport, and settings. For keyboard and touch changes, exercise the affected input mode. Show the open menu or tooltip, the result after save and reload, or the relevant timing states as applicable. Use a short recording when a screenshot cannot show the transition.

For a new integration, capture the base picker showing that the integration is unavailable. On the head, save the integration and show it working in the chosen widget through its normal flow with a safe fixture or test service. For Statistics, capture metric selection and rendered values. Label the base and head states in the table and describe what the fixture verifies.

Inspect both captures before uploading. `--attach` requires `gh` 2.99.0 or later; check the installed command's help for support. Use [PR create](https://cli.github.com/manual/gh_pr_create) or [PR edit](https://cli.github.com/manual/gh_pr_edit) with `--attach` and the body references. A [PR comment](https://cli.github.com/manual/gh_pr_comment) upload rewrites only the comment. To use those assets in the table, paste the resulting URLs into the PR body and verify the published result.

Close the named browser session with `agent-browser close`.

Stop the processes and Redis container you started. Keep the fixture and evidence when a follow-up needs to reproduce the same state.
