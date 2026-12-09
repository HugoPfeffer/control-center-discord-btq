# Stage 1 plan

Last updated 2026-12-09.

## Stage 1 result

Stage 1 closed on 2026-12-09, with carried-over checks listed in the acceptance checklist. Milestones M0 to M8 are built and merged. The platform runs on the VM from `main` (acceptance release [`ae6d8f1`](https://github.com/HugoPfeffer/control-center-discord-btq/commit/ae6d8f1c6e7b0a10201b77d57ff123bdc46f98f2), 2026-12-08), with `platform-bot`, `hello` and `pago` running.

Production acceptance is **9 of 14** checks verified. The five that were not verified before close are carried over to stage 2 and are marked in the checklist below. Nothing was ticked without evidence. The carried-over items are: the second-guild `greeting` check, the crash drill with Discord alert, the deliberate production rollback with Discord alert, the clean-project rebuild, and the `hello` provenance wording.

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
- Status 2026-12-07: **Merged in PR #3.** The `contract` job passed 9 of 9 in Docker mode on the PR branch. `platform/protocol` (manifest schema, config-schema rules, both OpenAPI files), `@platform/sdk` with every item above, the contract test runner with all nine checks (`--local` mode runs the built bot as a process when Docker is absent; the non-root check is then skipped) and `bots/hello` are written. All nine checks pass locally in `--local` mode; the `contract` job in `ci.yml` builds the image and runs them in Docker mode. The throwaway Postgres for bots with migrations is wired into CI in M4, when the first bot with a table arrives. Protocol types come from `openapi-typescript`; config types from `platform-sdk generate-config` (D-35).

### M2. Control plane

- Docker discovery by label, event listener, start/stop/restart, log streaming, health polling, crash loop detection.
- Postgres `platform` schema and migrations, the `provision <id>` command (schema, role, token, env file write).
- Config storage, validation, revisions, push with retry, delivery tracking.
- Discord OAuth2, allowlist, sessions.
- Alerts via webhook.
- OpenAPI-defined API, unit tested against a fake Docker client.
- Done when: with `hello` running under compose locally, `curl` through the API can restart it, stream its logs and push a config change that `/hello` reflects.
- Status 2026-12-08: **Merged in PR #4.** The `e2e` job passed on the PR branch. `platform/control-plane` has discovery by label over a dependency-free Docker Engine API client, the supervisor (start, stop, restart, Docker events, crash-loop stop and alert), health polling with degraded and unreachable alerts, the `platform` schema and migrations, `provision <id>` with `--rotate-token`, config storage, validation, revisions, restore and push with retry and delivery tracking, Discord OAuth2 with allowlist and sessions, webhook alerts with rate limiting, the bot-facing config endpoint, `/healthz` and `/internal/smoke`, and the dashboard API documented in `platform/control-plane/openapi/dashboard.openapi.yaml` (D-37). `control-plane session create` mints a session for `curl`. `deploy/compose.yaml`, `compose.dev.yaml`, the Postgres init script and env templates exist. The done-when runs as `deploy/test/e2e.sh` in the `e2e` CI job on every push: provision, discovery, config push applied by the bot, restart, log stream, stop and start. Unit tests cover the rest against a fake Docker client and an in-memory store.

### M3. Dashboard

- Login, bots list, bot detail, config form from schema with guild tabs, logs tail, platform page.
- Snapshot test rendering every manifest's schema.
- Done when: the M2 `curl` flow is done entirely through the browser.
- Status 2026-12-08: **Merged in PR #5.** `platform/dashboard` is a React 19 + Vite SPA whose spec is its README: login gate, bots list, bot detail with health history and manifest, configuration with a hand-written schema form (D-38), global and per-server tabs, revision history and restore, live logs over server-sent events, and the platform page. A snapshot test renders every bot manifest in the repository. `tools/dev-stack` runs the real control plane and two real bots without Docker or Postgres (D-39); the `browser` CI job drives the built dashboard against it with Playwright through the whole flow: login, list, edit global config, add a per-server override, history, logs, restart, stop, start, a restart-required change, platform status, logout. Caddy and the build-only `dashboard` container are in `compose.yaml`; the compose e2e checks the SPA, deep links, assets, the proxied API, a live log event through the proxy, and that `/internal/*` and `/v1/*` are not public. Channel and role pickers are id inputs until the protocol carries the lists (OD-14). Built with Haiku agents for implementation and two Opus verification passes, whose findings are fixed.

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
- M6 is done. The infrastructure is applied and verified, the VM and Docker are ready, and the reserved IP is the public endpoint (D-41). OD-01 and OD-02 were closed by accepting the defaults (D-46).

### M7. Deploy pipeline

- `deploy/compose.yaml` switched to image references with `compose.dev.yaml` for local builds. `deploy/deploy.sh` with pull, up, smoke test, rollback and webhook notifications. Bash tests under `deploy/test/`.
- Control plane gains `GET /healthz` (public, via Caddy) and `GET /internal/smoke` (loopback only), and publishes `127.0.0.1:8080`.
- `ci.yml` gains `images` (build and contract test on every push), `publish` and `deploy` (main only) per [13-deploy-pipeline.md](13-deploy-pipeline.md).
- Done when: a push to `main` reaches the VM with the platform services up and `/healthz` green from the runner, and a deliberate commit that breaks `/healthz` is rolled back automatically with an alert in Discord.
- Status: **done 2026-12-08, with one done-when clause carried over.** The release workflow, the disposable rollback test and the public HTTPS deployment are verified. The done-when clause that a deliberate production commit is rolled back automatically with a Discord alert was not run before stage 1 closed; it is carried over (acceptance item 13).

### M8. Production bring-up and acceptance

- Platform env file created, platform bot and `hello` provisioned with real Discord applications, Caddy serving a publicly trusted certificate for the external IP.
- Done when: the acceptance checklist passes.
- On 2026-12-08, [main CI and deployment](https://github.com/HugoPfeffer/control-center-discord-btq/actions/runs/48147160623) deployed `ae6d8f1` automatically. Both bots passed the on-VM smoke check at config version 1. The GitHub runner and an independent HTTPS request both saw the same healthy release. This supersedes the initial hello configuration timeout on `85f8bda`.
- Status: **closed with carry-overs.** Production acceptance was **9 of 14** at close, so the done-when clause "the acceptance checklist passes" is met only in part. The five unverified checks (items 2, 7, 8, 13 and 14) are carried over to stage 2 with their evidence below.

Suggested order is M0, then M6 and M1 in parallel, then M2, M3, M4, M5, M7, M8. M4 can be done any time after M1. M5 can start after M1 and finish after M3. M7 needs M2 for the smoke endpoints and M6 for the VM.

## Acceptance checklist

Verified on 2026-12-08 against release [`ae6d8f1`](https://github.com/HugoPfeffer/control-center-discord-btq/commit/ae6d8f1c6e7b0a10201b77d57ff123bdc46f98f2). The Discord command and OAuth results below come from Hugo. The dashboard checks used Chromium over public HTTPS with a temporary operator session. Logout revoked it, and replaying it returned 401.

- [x] `platform-bot` is online in Hugo's server and `/help` answers with the dashboard URL. Hugo saw the private reply with the live dashboard address.
- [ ] `hello` was generated from the template and is online, `/hello` answers. Hugo confirmed the command works. Not verified as written: the provenance criterion conflicts with M5, and the item is carried over for the owner to restate. [M1 added hello](https://github.com/HugoPfeffer/control-center-discord-btq/commit/a2df0c763d16888b0216fff1075b7736e43b1c48) and [M5 extracted the template from it](https://github.com/HugoPfeffer/control-center-discord-btq/commit/4cfc16ef37b2764c85b2c89ff05a117476499583). A separate generated bot passed the [Docker contract](https://github.com/HugoPfeffer/control-center-discord-btq/actions/runs/48147160623/job/147764915386) and [Compose discovery](https://github.com/HugoPfeffer/control-center-discord-btq/actions/runs/48147160623/job/147764915165) checks.
- [x] Dashboard login works for Hugo and returns 403 for another Discord account. Hugo confirmed both outcomes on the production dashboard.
- [x] Dashboard lists both bots with health `ok`. Both rows displayed `running` and `ok` in the browser.
- [x] Restart from the dashboard brings `hello` back within 30 seconds, visible in the dashboard without a page reload. **11.3 seconds** elapsed from the click to a rendered `running` row with an `ok` sample taken after the new container start. The page stayed open throughout.
- [x] Logs page tails `hello` live. A second browser tab was already connected when the restart began. It received and rendered the new `shutdown requested` event at 17:04:44.894 São Paulo time.
- [ ] Changing `greeting` for one guild in the dashboard changes `/hello` output in that guild and not another, without a restart, within 5 seconds. Hugo confirmed the change in one server. The live bot reported one guild. Carried over: the second guild, the five-second limit and uninterrupted uptime still need to be checked together.
- [ ] Killing `hello` without Docker's kill API (`kill -9 "$(docker inspect -f '{{.State.Pid}}' platform-hello-1)"` from a root shell on the VM) produces a Discord alert with logs attached and the bot returns on its own. `docker kill` is not used because a die within 30 s of a Docker `kill` event is deliberate and raises no alert. The live control plane had no `ALERT_WEBHOOK_URL` at the check, so it logged a warning instead of alerting. Carried over: the crash drill and the Discord attachment check.
- [x] `docker compose ps` on the VM shows every service from a single `compose.yaml`, and no git checkout exists on the VM. The active release's Compose file reported Caddy, Postgres, the control plane and both bots running. The dashboard asset container completed. A search of the entire `/opt/platform` tree found no `.git` entry.
- [x] CI is green on `main` and includes the contract tests for both bots. Both image jobs passed the Docker contract suite with Postgres. [Hello](https://github.com/HugoPfeffer/control-center-discord-btq/actions/runs/48147160623/job/147764915211) · [Platform bot](https://github.com/HugoPfeffer/control-center-discord-btq/actions/runs/48147160623/job/147764915222)
- [x] Every GCP resource the platform uses is in Terraform state; `terraform plan` on `infra/main` is empty. Both refreshed plans returned exit code 0. Bootstrap state held 25 managed resources. Main held six managed resources plus the existing VPC as a data source. The live VM, boot disk, address, firewall rules and VM service account matched that inventory. DNS is disabled.
- [x] A push to `main` deploys to the VM with no manual step, and the run's external `/healthz` check passes. The runner and a separate request to the public endpoint both received `ok` and the deployed SHA. [Production deploy job](https://github.com/HugoPfeffer/control-center-discord-btq/actions/runs/48147160623/job/147768671599)
- [ ] A deliberate commit that makes `/healthz` return `degraded` is rolled back automatically, the previous version is live within 3 minutes, and Discord receives the failure alert with the smoke output. The [disposable rollback test](https://github.com/HugoPfeffer/control-center-discord-btq/actions/runs/48147160623/job/147766271762) passed with a test webhook. Both deploy notification files on the VM lacked a configured webhook at the check. Carried over: the timed production rollback and Discord receipt.
- [ ] `docs/12-infrastructure.md` and `docs/13-deploy-pipeline.md` are sufficient to rebuild the project from an empty GCP project. The first documented `terraform init` in a clean copy of `infra/bootstrap` failed with a GCS bucket 404, because the [checked-in backend](../infra/bootstrap/versions.tf) selects GCS. The bring-up steps were corrected afterwards to comment that block out for a fresh project. The clean-project rebuild itself has not been run. Carried over.

## Explicitly not in stage 1

Python SDK, Secret Manager, backups, metrics, IAP, services and API gateway, a staging environment. The stage 1 acceptance covers `platform-bot` and `hello` only. `pago` was added after acceptance and deploys through the same pipeline.
