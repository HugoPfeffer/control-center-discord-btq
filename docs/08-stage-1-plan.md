# Stage 1 plan

Last updated 2026-12-08. Stage 1 ends when every item in the acceptance checklist is true on the VM.

## Milestones

Each milestone is independently mergeable and leaves `main` green.

### M0. Repository skeleton

- Monorepo structure from [07-repository-layout.md](07-repository-layout.md), pnpm workspaces, TS config, ESLint, Prettier, Vitest.
- `AGENTS.md`, `CLAUDE.md`, `.claude/rules`, TruffleHog pre-commit and CI.
- `ci.yml` running lint, typecheck and unit tests.
- Done when: a push to a branch runs CI green on an empty-but-wired repository.
- Status: **done 2026-12-07.** CI and TruffleHog green on `main` at `85837d9`. Repository `HugoPfeffer/control-center-discord-btq`.

### M1. Protocol and TypeScript SDK

- `platform/protocol`: `manifest.schema.json`, `bot.openapi.yaml`, `control-plane.openapi.yaml`, config schema rules.
- `sdks/typescript`: manifest loading, protocol server, config store with guild resolution, typed accessor generation, discord.js client wiring, command registration with per-guild sync and re-registration on config change, scheduler, JSON logger, migration runner, graceful shutdown, `DISCORD_TOKEN=contract-test` mode.
- `platform/contract-tests` with all nine checks.
- `bots/hello`: one `/hello` command and one guild-scoped `greeting` config field. Passes the contract tests with no control plane present.
- Done when: `pnpm contract-test bots/hello` passes in CI.
- Status 2026-12-07: **done, awaiting merge of pull request #3.** The `contract` job passed 9 of 9 in Docker mode on the PR branch. `platform/protocol` (manifest schema, config-schema rules, both OpenAPI files), `@platform/sdk` with every item above, the contract test runner with all nine checks (`--local` mode runs the built bot as a process when Docker is absent; the non-root check is then skipped) and `bots/hello` are written. All nine checks pass locally in `--local` mode; the `contract` job in `ci.yml` builds the image and runs them in Docker mode. The throwaway Postgres for bots with migrations is wired into CI in M4, when the first bot with a table arrives. Protocol types come from `openapi-typescript`; config types from `platform-sdk generate-config` (D-35).

### M2. Control plane

- Docker discovery by label, event listener, start/stop/restart, log streaming, health polling, crash loop detection.
- Postgres `platform` schema and migrations, the `provision <id>` command (schema, role, token, env file write).
- Config storage, validation, revisions, push with retry, delivery tracking.
- Discord OAuth2, allowlist, sessions.
- Alerts via webhook.
- OpenAPI-defined API, unit tested against a fake Docker client.
- Done when: with `hello` running under compose locally, `curl` through the API can restart it, stream its logs and push a config change that `/hello` reflects.
- Status 2026-12-08: **done, awaiting merge of pull request #4.** The `e2e` job passed on the PR branch. `platform/control-plane` has discovery by label over a dependency-free Docker Engine API client, the supervisor (start, stop, restart, Docker events, crash-loop stop and alert), health polling with degraded and unreachable alerts, the `platform` schema and migrations, `provision <id>` with `--rotate-token`, config storage, validation, revisions, restore and push with retry and delivery tracking, Discord OAuth2 with allowlist and sessions, webhook alerts with rate limiting, the bot-facing config endpoint, `/healthz` and `/internal/smoke`, and the dashboard API documented in `platform/control-plane/openapi/dashboard.openapi.yaml` (D-37). `control-plane session create` mints a session for `curl`. `deploy/compose.yaml`, `compose.dev.yaml`, the Postgres init script and env templates exist. The done-when runs as `deploy/test/e2e.sh` in the `e2e` CI job on every push: provision, discovery, config push applied by the bot, restart, log stream, stop and start. Unit tests cover the rest against a fake Docker client and an in-memory store.

### M3. Dashboard

- Login, bots list, bot detail, config form from schema with guild tabs, logs tail, platform page.
- Snapshot test rendering every manifest's schema.
- Done when: the M2 `curl` flow is done entirely through the browser.
- Status 2026-12-08: **code complete, pull request open.** `platform/dashboard` is a React 19 + Vite SPA whose spec is its README: login gate, bots list, bot detail with health history and manifest, configuration with a hand-written schema form (D-38), global and per-server tabs, revision history and restore, live logs over server-sent events, and the platform page. A snapshot test renders every bot manifest in the repository. `tools/dev-stack` runs the real control plane and two real bots without Docker or Postgres (D-39); the `browser` CI job drives the built dashboard against it with Playwright through the whole flow: login, list, edit global config, add a per-server override, history, logs, restart, stop, start, a restart-required change, platform status, logout. Caddy and the build-only `dashboard` container are in `compose.yaml`; the compose e2e checks the SPA, deep links, assets, the proxied API, a live log event through the proxy, and that `/internal/*` and `/v1/*` are not public. Channel and role pickers are id inputs until the protocol carries the lists (OD-14). Built with Haiku agents for implementation and two Opus verification passes, whose findings are fixed.

### M4. Platform bot

- `bots/platform-bot` on the TS SDK. `/help` returns an ephemeral message with the dashboard URL and a one-paragraph how-to. Its Discord application doubles as the OAuth2 app for login.
- Done when: `/help` works in Hugo's server from a local compose run with a tunnel, or on the VM.
- Merged in PR #6. Hugo verified the private `/help` reply in his server on 2026-12-08. It includes the live dashboard address.

### M5. Template and generator

- `templates/bot-typescript` extracted from `hello`, with `AGENTS.md`, `CLAUDE.md`, `README.md`, Dockerfile, migrations folder and a passing test.
- `tools/new-bot`: copies the template, substitutes the id, appends the compose block, adds the workspace entry.
- Skills and playbooks from [11-coding-assistants.md](11-coding-assistants.md).
- Done when: `pnpm new-bot demo` followed by `docker compose -f compose.yaml -f compose.dev.yaml up -d --build demo` locally yields a bot that appears in the dashboard with no other edits. Then delete `demo`.
- Merged in PR #7. The TypeScript template, generator and [authoring playbooks](playbooks/README.md) are available. CI generates a disposable bot for the image contract tests and the Compose end-to-end flow. The latter checks discovery in the dashboard before provisioning and delivery of a config edit after provisioning.

### M6. Infrastructure as code

- `infra/bootstrap` and `infra/main` per [12-infrastructure.md](12-infrastructure.md): state bucket, WIF, CI service accounts, VM with startup script, static IP, firewall, VM service account, optional DNS.
- `infra.yml` with fmt, validate, tflint, plan on pull requests, apply behind the `production` environment, verify over IAP SSH.
- `.claude/rules/infra.md` and `infra/README.md` with the bring-up procedure.
- Needs `gcloud` and `terraform` locally for the one-time bootstrap only. Does not need Docker. Independent of M1 to M5, so it can start now.
- Done when: `infra.yml` apply and verify are green, the VM exists with Docker active and an empty `/opt/platform`, and the decision log records OD-01, OD-02 and OD-05 as decided or explicitly defaulted.
- M6 infrastructure has been applied and verified. The VM and Docker are ready. The reserved IP is the public endpoint (D-41).

### M7. Deploy pipeline

- `deploy/compose.yaml` switched to image references with `compose.dev.yaml` for local builds. `deploy/deploy.sh` with pull, up, smoke test, rollback and webhook notifications. Bash tests under `deploy/test/`.
- Control plane gains `GET /healthz` (public, via Caddy) and `GET /internal/smoke` (loopback only), and publishes `127.0.0.1:8080`.
- `ci.yml` gains `images` (build and contract test on every push), `publish` and `deploy` (main only) per [13-deploy-pipeline.md](13-deploy-pipeline.md).
- Done when: a push to `main` reaches the VM with the platform services up and `/healthz` green from the runner, and a deliberate commit that breaks `/healthz` is rolled back automatically with an alert in Discord.
- The release workflow, disposable rollback test and public HTTPS deployment are verified. The deliberate production rollback and its Discord alert are pending.

### M8. Production bring-up and acceptance

- Platform env file created, platform bot and `hello` provisioned with real Discord applications, Caddy serving a publicly trusted certificate for the external IP.
- Done when: the acceptance checklist passes.
- On 2026-12-08, the [main deployment](https://github.com/HugoPfeffer/control-center-discord-btq/actions/runs/48129781375) published and deployed `f5aded9`. Public HTTPS returned that SHA and status `ok`. The VM reported a healthy platform bot, running Caddy, control plane and Postgres, and the completed dashboard container. The release directory had no Git checkout. The [infrastructure run](https://github.com/HugoPfeffer/control-center-discord-btq/actions/runs/48129781325) reported an empty plan and verified the VM.
- The operator confirmed the hello bot works. On release `85f8bda`, both bots registered commands, reported healthy Discord connections and had zero container restarts. The [deployment rerun](https://github.com/HugoPfeffer/control-center-discord-btq/actions/runs/48136555615/attempts/3) timed out during hello’s initial configuration fetch. A later read-only run of the installed smoke test passed for both bots. The public dashboard returned HTTP 200, its signed-out account endpoint returned 401, and login redirected to Discord with the expected HTTPS callback. The live control plane reported no alert webhook on this check. Configure `ALERT_WEBHOOK_URL` before the production crash and rollback exercises.

Suggested order is M0, then M6 and M1 in parallel, then M2, M3, M4, M5, M7, M8. M4 can be done any time after M1. M5 can start after M1 and finish after M3. M7 needs M2 for the smoke endpoints and M6 for the VM.

## Acceptance checklist

- [x] `platform-bot` is online in Hugo's server and `/help` answers with the dashboard URL.
- [ ] `hello` was generated from the template and is online, `/hello` answers.
- [ ] Dashboard login works for Hugo and returns 403 for another Discord account.
- [ ] Dashboard lists both bots with health `ok`.
- [ ] Restart from the dashboard brings `hello` back within 30 seconds, visible in the dashboard without a page reload.
- [ ] Logs page tails `hello` live.
- [ ] Changing `greeting` for one guild in the dashboard changes `/hello` output in that guild and not another, without a restart, within 5 seconds.
- [ ] Killing `hello` with `docker kill` produces a Discord alert with logs attached and the bot returns on its own.
- [x] `docker compose ps` on the VM shows every service from a single `compose.yaml`, and no git checkout exists on the VM.
- [ ] CI is green on `main` and includes the contract tests for both bots. Both contract suites passed on `85f8bda`. The latest rerun failed the deployment smoke check.
- [ ] Every GCP resource the platform uses is in Terraform state; `terraform plan` on `infra/main` is empty.
- [x] A push to `main` deploys to the VM with no manual step, and the run's external `/healthz` check passes.
- [ ] A deliberate commit that makes `/healthz` return `degraded` is rolled back automatically, the previous version is live within 3 minutes, and Discord receives the failure alert with the smoke output.
- [ ] `docs/12-infrastructure.md` and `docs/13-deploy-pipeline.md` are sufficient to rebuild the project from an empty GCP project.

## Explicitly not in stage 1

Python SDK, Secret Manager, backups, metrics, IAP, services and API gateway, a staging environment, any bot beyond `platform-bot` and `hello`.
