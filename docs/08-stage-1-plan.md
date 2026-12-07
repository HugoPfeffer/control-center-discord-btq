# Stage 1 plan

Last updated 2026-12-07. Stage 1 ends when every item in the acceptance checklist is true on the VM.

## Milestones

Each milestone is independently mergeable and leaves `main` green.

### M0. Repository skeleton

- Monorepo structure from [07-repository-layout.md](07-repository-layout.md), pnpm workspaces, TS config, ESLint, Prettier, Vitest.
- `AGENTS.md`, `CLAUDE.md`, `.claude/rules`, TruffleHog pre-commit and CI.
- `ci.yml` running lint, typecheck and unit tests.
- Done when: a push to a branch runs CI green on an empty-but-wired repository.
- Status 2026-12-07: skeleton written and `pnpm check` is green locally. Committed locally; the GitHub repository is being created, so the CI run that closes M0 waits on the first push to `HugoPfeffer/control-center-discord-btq`.

### M1. Protocol and TypeScript SDK

- `platform/protocol`: `manifest.schema.json`, `bot.openapi.yaml`, `control-plane.openapi.yaml`, config schema rules.
- `sdks/typescript`: manifest loading, protocol server, config store with guild resolution, typed accessor generation, discord.js client wiring, command registration with per-guild sync and re-registration on config change, scheduler, JSON logger, migration runner, graceful shutdown, `DISCORD_TOKEN=contract-test` mode.
- `platform/contract-tests` with all nine checks.
- `bots/hello`: one `/hello` command and one guild-scoped `greeting` config field. Passes the contract tests with no control plane present.
- Done when: `pnpm contract-test bots/hello` passes in CI.

### M2. Control plane

- Docker discovery by label, event listener, start/stop/restart, log streaming, health polling, crash loop detection.
- Postgres `platform` schema and migrations, the `provision <id>` command (schema, role, token, env file write).
- Config storage, validation, revisions, push with retry, delivery tracking.
- Discord OAuth2, allowlist, sessions.
- Alerts via webhook.
- OpenAPI-defined API, unit tested against a fake Docker client.
- Done when: with `hello` running under compose locally, `curl` through the API can restart it, stream its logs and push a config change that `/hello` reflects.

### M3. Dashboard

- Login, bots list, bot detail, config form from schema with guild tabs, logs tail, platform page.
- Snapshot test rendering every manifest's schema.
- Done when: the M2 `curl` flow is done entirely through the browser.

### M4. Platform bot

- `bots/platform-bot` on the TS SDK. `/help` returns an ephemeral message with the dashboard URL and a one-paragraph how-to. Its Discord application doubles as the OAuth2 app for login.
- Done when: `/help` works in Hugo's server from a local compose run with a tunnel, or on the VM.

### M5. Template and generator

- `templates/bot-typescript` extracted from `hello`, with `AGENTS.md`, `CLAUDE.md`, `README.md`, Dockerfile, migrations folder and a passing test.
- `tools/new-bot`: copies the template, substitutes the id, appends the compose block, adds the workspace entry.
- Skills and playbooks from [11-coding-assistants.md](11-coding-assistants.md).
- Done when: `pnpm new-bot demo` followed by `docker compose up -d --build demo` yields a bot that appears in the dashboard with no other edits. Then delete `demo`.

### M6. VM deployment

- Decide OD-01, OD-02 and OD-05. Create the VM by hand, record every click in `docs/06-operations.md`.
- Caddy with a real certificate, `env/` populated, platform and both bots up.
- Done when: the acceptance checklist passes.

Suggested order is M0, M1, M2, M3, M4, M5, M6. M4 can be done any time after M1. M5 can start after M1 and finish after M3.

## Acceptance checklist

- [ ] `platform-bot` is online in Hugo's server and `/help` answers with the dashboard URL.
- [ ] `hello` was generated from the template and is online, `/hello` answers.
- [ ] Dashboard login works for Hugo and returns 403 for another Discord account.
- [ ] Dashboard lists both bots with health `ok`.
- [ ] Restart from the dashboard brings `hello` back within 30 seconds, visible in the dashboard without a page reload.
- [ ] Logs page tails `hello` live.
- [ ] Changing `greeting` for one guild in the dashboard changes `/hello` output in that guild and not another, without a restart, within 5 seconds.
- [ ] Killing `hello` with `docker kill` produces a Discord alert with logs attached and the bot returns on its own.
- [ ] `docker compose ps` on the VM shows every service from a single `compose.yaml`.
- [ ] CI is green on `main` and includes the contract tests for both bots.
- [ ] `docs/06-operations.md` is sufficient to rebuild the VM from scratch.

## Explicitly not in stage 1

Python SDK, CI deploys, Terraform, Secret Manager, backups, metrics, IAP, services and API gateway, any bot beyond `platform-bot` and `hello`.
