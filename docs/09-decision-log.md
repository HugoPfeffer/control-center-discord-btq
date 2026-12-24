# Decision log

Decisions taken during the foundation design on 2026-12-07, in conversation between Hugo and Claude. Each entry: what was decided, what else was considered, why. New decisions are appended, never edited; a reversed decision gets a new entry that references the old one.

| ID   | Decision                                                                                                                                              |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-01 | Personal platform, single operator, not a product.                                                                                                    |
| D-02 | One Discord application and token per bot.                                                                                                            |
| D-03 | One process per bot, shared core, one control plane.                                                                                                  |
| D-04 | The bot contract is a language-neutral protocol with thin per-language SDKs.                                                                          |
| D-05 | Bots connect to Discord over the gateway, not interaction endpoints.                                                                                  |
| D-06 | TypeScript for the platform and the first SDK. Python SDK is stage 2.                                                                                 |
| D-07 | Configuration is dynamic and schema-driven; the dashboard renders forms generically.                                                                  |
| D-08 | Two config tiers: global and per-guild override, with `x-scope` on every field.                                                                       |
| D-09 | Config is pushed to bots as a full payload; bots pull once at startup.                                                                                |
| D-10 | One Postgres instance, one database, one schema and role per bot, a `platform` schema for the control plane.                                          |
| D-11 | Dashboard auth is Discord OAuth2 with a user ID allowlist. IAP dropped for stage 1.                                                                   |
| D-12 | Bots are containers; the control plane manages them through the Docker socket; Docker restart policy restarts, the control plane observes and alerts. |
| D-13 | Bots are declared in one `compose.yaml`, discovered by label. The control plane does not create containers.                                           |
| D-14 | Logs stay on the VM: Docker json-file driver with rotation, viewed via dashboard. No Cloud Logging.                                                   |
| D-15 | Discord webhook alerts for crash, crash loop, prolonged degraded health, config push failure.                                                         |
| D-16 | Secrets in env files on the VM for stage 1. Secret Manager later. Contract speaks only of environment variables.                                      |
| D-17 | Monorepo on GitHub.                                                                                                                                   |
| D-18 | Quality bar: unit tests on control plane and protocol, one contract test suite for any bot image, strict typing and lint in CI.                       |
| D-19 | The platform bot is the first bot built on the contract. `/help` is its only stage 1 command.                                                         |
| D-20 | Multi-guild from day one, bots remain private installs.                                                                                               |
| D-21 | `AGENTS.md` is the single source for coding assistants; `CLAUDE.md` imports it. Every bot folder has both.                                            |
| D-22 | Slash commands registered per guild, never globally.                                                                                                  |
| D-23 | Bots run their own migrations at startup.                                                                                                             |
| D-24 | Services that are not bots are on hold.                                                                                                               |
| D-25 | Stage 1 deploy is manual and documented.                                                                                                              |
| D-26 | Deferred, not rejected: metrics, backups, Secret Manager, IaC, CI deploys, IAP.                                                                       |
| D-27 | Bot provisioning is an explicit operator command, not automatic on discovery.                                                                         |
| D-28 | Repository is `HugoPfeffer/control-center-discord-btq`; the internal short name stays `platform`.                                                     |
| D-29 | Infrastructure as code and the CI deploy pipeline move into stage 1. Reverses D-25, amends D-26.                                                      |
| D-30 | Terraform in two root modules: `bootstrap` applied by hand once, `main` applied by CI behind approval. State in GCS.                                  |
| D-31 | Deploy is push-based from GitHub Actions over IAP SSH, authenticated with Workload Identity Federation. Smoke test on the VM, automatic rollback.     |
| D-32 | The VM carries no git checkout and builds nothing. Images come from a registry; compose files are copied by the deploy.                               |
| D-33 | GCP region is `us-central1`, zone `us-central1-a`: the cheapest tier. Latency is irrelevant for a bot.                                                |
| D-34 | Images live on GitHub Container Registry, public, instead of Artifact Registry.                                                                       |
| D-35 | How the TypeScript SDK derives types from the protocol.                                                                                               |
| D-36 | Contract-test mode shortcuts and the local runner.                                                                                                    |
| D-37 | Dashboard API spec lives with the control plane; sessions minted from the CLI.                                                                        |
| D-38 | Hand-written schema form, no form library.                                                                                                            |
| D-39 | A dev stack without Docker; Caddy serves the dashboard from M3.                                                                                       |
| D-40 | The platform bot is configuration only; contract tests get a real Postgres.                                                                           |
| D-41 | Serve the dashboard on the VM's reserved IPv4 address.                                                                                                |
| D-42 | Bots are configured and managed only in the Control Center.                                                                                           |
| D-43 | An embed builder widget in the config schema.                                                                                                         |
| D-44 | Re-send stored configuration; health history in buckets.                                                                                              |
| D-45 | Conditional preview samples for the embed widget.                                                                                                     |
| D-46 | VM size and OS accepted at M6 (closes OD-01 and OD-02).                                                                                               |
| D-47 | Generated protocol types come from the bot protocol only (clarifies D-35).                                                                            |
| D-48 | Embed images can be uploaded; the control plane stores and serves them.                                                                               |
| D-49 | pago renders /stats and /ranking as images with Satori and resvg; embeds remain for three cases.                                                      |
| D-50 | pago figures are operator-imported and on by default; the images always draw check-ins.                                                               |
| D-51 | pago scores points from streaks: x2 from the 3rd check-in, x3 cap, weekend folga, bonus penalty, floor at 0.                                          |
| D-52 | pago target and diamond badges count across all seasons and are never revoked.                                                                        |
| D-53 | `/pago` replies with one embed in native Discord markup; the Control Center groups pago's settings by command.                                        |
| D-54 | pago's generic render core becomes the shared workspace package `@platform/render`.                                                                   |
| D-55 | The TypeScript SDK passes gateway events to bot code and calls an `onShutdown` hook; no contract change.                                              |
| D-56 | bebu records voice time and message counts per member per day and draws them with Botequeiros.                                                        |
| D-57 | Audio uploads: the control plane converts each upload to Ogg Opus in a one-shot `transcoder` container (amends D-13 and D-48).                        |
| D-58 | An `audio` widget in the config schema and `ctx.media.fetch` in the TypeScript SDK; `contractVersion` stays `1`.                                      |
| D-59 | bebu Fechando Bar: a daily voice drop for watched members, a test-run config field, `@discordjs/voice` in bebu.                                       |
| D-60 | The TypeScript SDK calls an `onStopping` hook first in `stop()`, while the gateway still runs; no contract change.                                    |
| D-61 | bebu counts muted and deafened time apart from voice time, shows it as "Tempo mutado", and starts every count from zero (amends D-56).                |

---

### D-01. Personal platform, single operator

**Considered:** designing for eventual multi-tenant use.
**Why:** Hugo is the only operator. Multi-tenancy would add permissions, isolation and billing concerns to every decision below for a user who does not exist.

### D-02. One Discord application per bot

**Considered:** one shared Discord identity with bots as features.
**Why:** A shared identity means one blast radius for token leaks and rate limits, a shared 100-command cap, union-of-all-bots intents, all-or-nothing guild installs, and a gateway reconnect for every bot when any bot restarts. Per-bot identity costs one extra portal setup per bot and buys isolation everywhere else.

### D-03. One process per bot, shared core, one control plane

**Considered:** one runtime loading bots as plugins.
**Why:** Follows from D-02, since each identity needs its own gateway connection anyway. Process isolation means a crash, a memory leak or a blocking bug in one bot never touches another, and bots can be written in different languages.

### D-04. Contract as a protocol, SDKs as thin implementations

**Considered:** a shared TypeScript library as the contract.
**Why:** Hugo wants both TypeScript and Python bots. A type library cannot span languages; an HTTP protocol with JSON Schema can. The protocol lives in `platform/protocol` as OpenAPI and JSON Schema. Both SDKs generate from it and both must pass the same contract tests.

### D-05. Gateway, not interaction endpoints

**Considered:** HTTP interaction endpoints as in the Lambda reference bot.
**Why:** On a long-running VM the gateway needs no inbound exposure per bot, gives guild and event data the dashboard uses, and is what both discord.js and discord.py are built around. Interaction endpoints fit serverless; they would require a public route per bot here. Revisit together with the deferred API gateway (D-24).

### D-06. TypeScript for the platform and the first SDK

**Considered:** Python first; Go for the control plane.
**Why:** The dashboard is a web SPA and will be TypeScript regardless. Keeping the control plane and the first SDK in the same language means one toolchain, one type system from OpenAPI to UI, and the protocol gets exercised by a real SDK immediately. Python SDK follows against the same tests.

### D-07. Dynamic, schema-driven configuration

**Considered:** static config in files with redeploys; per-bot hand-written dashboard pages.
**Why:** Hugo wants to manage bots from the dashboard. A declared schema is the one mechanism that lets the dashboard, the validator and the typed accessor all come from a single source, which is what makes adding a bot a zero-dashboard-change operation.

### D-08. Two tiers with `x-scope`

**Considered:** separate global and guild schemas; deep-merge overrides; guild-only config.
**Why:** Bots will be installed in more than one server. A single schema with a scope annotation keeps one source, and top-level replacement rather than deep merge keeps the resolution rule explainable in one sentence.

### D-09. Push full payloads, pull at startup

**Considered:** bots polling; bots reading config tables directly; server-sent events from the control plane; diffs.
**Why:** Push is observable: the control plane knows whether the bot acknowledged, and the dashboard can show it. Pull at startup removes the stale-after-restart case. Full payloads cannot drift. Direct table reads would break schema isolation (D-10).

### D-10. One Postgres, schema and role per bot

**Considered:** SQLite per bot; one database per bot; a shared schema with table prefixes.
**Why:** One instance is cheap to run on one VM. Schema per bot with a restricted role gives real isolation that a prefix convention does not. SQLite would be fine for one bot and painful for the control plane and the bots together.

### D-11. Discord OAuth2 with allowlist, IAP dropped

**Considered:** Google IAP with Discord OAuth2 as fallback; basic auth; Tailscale only.
**Why:** IAP requires a global HTTPS load balancer and a domain, roughly 18 USD per month before the VM, and "fallback" had no clear semantics. Discord OAuth2 against a user ID allowlist is one dependency the platform already has. IAP can be layered in front later without changing the application.

### D-12. Containers, Docker socket, Docker restarts

**Considered:** systemd units managed over systemctl; control plane spawning child processes.
**Why:** Containers make the two-language story trivial, give per-bot memory limits and clean log streams, and the Docker API already provides start, stop, logs and events. Letting Docker perform restarts keeps bots alive even if the control plane is down; the control plane only needs to watch and alert.

### D-13. Bots declared in compose, discovered by label

**Considered:** the control plane creating containers dynamically from a registry in the database.
**Why:** Hugo wants a single compose file as the deployable unit. Declaring bots in compose keeps the deployment declarative and in git, and reduces the control plane's privilege to start, stop, restart, logs and inspect. The generator appends the block so adding a bot stays one command.

### D-14. Logs stay on the VM

**Considered:** Cloud Logging via the ops agent.
**Why:** Hugo chose no external integrations. Docker's rotation keeps disk bounded; the dashboard tail covers day-to-day use.

### D-15. Discord webhook alerts

**Considered:** email; no alerting.
**Why:** Trivial to implement, and Discord is where Hugo already is.

### D-16. Secrets in env files for stage 1

**Considered:** GCP Secret Manager from day one.
**Why:** Hugo's choice, to reduce stage 1 surface. The contract refers to environment variables only, so moving to Secret Manager later is an entrypoint change, not a contract change.

### D-17. Monorepo

**Considered:** one repository per bot.
**Why:** One person, one CI, one place for the contract. Multi-repo would turn every protocol change into a coordinated release.

### D-18. Quality bar

**Considered:** lighter: shared types only, no contract tests.
**Why:** Hugo asked for "enough to ensure minimal drift". The contract tests are the mechanism that makes drift a CI failure rather than a code review observation. Strict typing and lint are cheap once set up in M0.

### D-19. Platform bot is the first bot

**Considered:** the control plane connecting to Discord itself for `/help`.
**Why:** Dogfoods the contract from the first commit and keeps the control plane free of Discord gateway code. Its application also serves as the OAuth2 app for dashboard login.

### D-20. Multi-guild, private installs

**Why:** Hugo confirmed bots will be added to more servers he administers, and nobody else installs them. Config and data are keyed by guild from the start so this never needs a migration.

### D-21. `AGENTS.md` as single source, `CLAUDE.md` imports it

**Considered:** maintaining both files in parallel.
**Why:** Codex reads `AGENTS.md`, Claude Code reads `CLAUDE.md`. Two hand-maintained files will drift. One file with an import does not.

### D-22. Per-guild command registration

**Considered:** global commands.
**Why:** Global registration takes up to an hour to propagate, which is incompatible with config changes that alter command choices. Per-guild is instant. The SDK syncs on startup, guild join and config change.

### D-23. Bots run their own migrations at startup

**Considered:** the control plane running a migrate container before start.
**Why:** The platform guarantees a single instance per bot, so there is no concurrent migration risk, and the bot is the only thing that knows its schema. Simpler, and language-neutral by convention.

### D-24. Services on hold

**Why:** Hugo named "integrations service or API gateway" but asked to define it later. Nothing in the stage 1 design blocks it; interaction endpoints (D-05) are the likeliest first consumer.

### D-25. Manual deploy for stage 1

**Why:** The deploy path is an open decision (OD-03). A documented manual deploy gets the platform onto the VM without pre-empting it.

### D-26. Deferred items

**Why:** Metrics, backups, Secret Manager, IaC, CI deploys and IAP were each confirmed by Hugo as later-stage work. They are recorded as open decisions so they are not forgotten.

### D-27. Provisioning is an explicit command

**Considered:** the control plane provisioning a bot automatically the first time it sees its label, writing the env file and restarting the container.
**Why:** Compose reads `env_file` only when a container is created. A restart would not pick up the new variables, and the control plane has no way to recreate a compose-managed container without becoming a second compose. A one-shot `provision <id>` run by the operator before the first `up` keeps the flow declarative, keeps the control plane's runtime privileges to start, stop, restart, logs and inspect, and makes provisioning visible in the playbook rather than a side effect.

### D-28. Repository name and internal short name

**Decided 2026-12-07.** The GitHub repository is `HugoPfeffer/control-center-discord-btq`, private. Closes OD-06.
**Considered:** using the repository name as the npm scope and container label prefix.
**Why:** `control-center-discord-btq` is long for a label prefix and a package scope that appears in every import. The internal short name `platform` was already used consistently across the docs and the M0 skeleton (`@platform/*` packages, `platform.bot.id` label, `platform` Postgres schema), so it stays. The dashboard title is "Control Center".

### D-29. IaC and CI deploys move into stage 1

**Decided 2026-12-07.** Reverses D-25 and removes IaC and CI deploys from the deferred list in D-26. Closes OD-03 and OD-04.
**Why:** Hugo asked for Terraform automation of the GCP setup and a pipeline that deploys to the VM and tests the deploy as part of the foundation. Doing it now, before any bot exists, means the first production deploy is already the automated path and no hand-built VM has to be reverse engineered later.

### D-30. Two Terraform root modules, bootstrap by hand

**Considered:** one module applied locally; one module applied by CI with a service account key in GitHub secrets.
**Why:** CI cannot create the identity it authenticates with, so the state bucket, the WIF pool and the CI service accounts must exist first. Keeping that in a separate, hand-applied `bootstrap` module makes the privilege boundary explicit: the only thing a human applies is the thing that grants CI its powers. Everything else goes through pull request, plan and approval. A service account key in GitHub would be a long-lived credential, which WIF exists to avoid.

### D-31. Push-based deploy over IAP SSH with on-VM smoke test and rollback

**Considered:** pull-based, where the VM polls the registry on a timer and restarts on a new tag; a self-hosted GitHub runner on the VM; Cloud Build.
**Why:** Push-based gives a single place, the workflow run, that shows what was deployed, whether the smoke test passed and whether a rollback happened. Pull-based would spread that across VM logs. A self-hosted runner on the VM would put CI's credentials on the production box. IAP SSH needs no public port 22 and uses the same WIF identity as the image push. The smoke test runs on the VM so it can inspect bots directly over loopback; the runner repeats only the external health check so DNS and TLS are also covered.

### D-32. The VM runs images only

**Considered:** the stage 1 manual flow where the VM holds a git checkout and builds with `--build`.
**Why:** Building on an `e2-small` is slow and makes the running system depend on the state of a checkout. With images built and contract tested in CI and pinned by commit SHA, what runs is exactly what passed. The deploy copies the three files the VM needs; everything else stays in the registry or in the repo.

### D-33. Region

**Decided 2026-12-07.** `us-central1` / `us-central1-a`. Closes OD-13.
**Considered:** `southamerica-east1` for dashboard latency from Brazil.
**Why:** Hugo's call: a bot tolerates up to 150 ms without anyone noticing, and `us-central1` is in GCP's cheapest pricing tier, roughly 40% below São Paulo for an e2 VM. If a cheaper tier-1 region ever appears, it is a one-variable change before the VM exists and a rebuild after.

### D-34. GitHub Container Registry instead of Artifact Registry

**Decided 2026-12-07.** Images are pushed to `ghcr.io` under this repository and pulled anonymously by the VM. The repository and its packages stay public.
**Considered:** Artifact Registry in `us-central1` with a cleanup policy.
**Why:** Hugo asked why GCP resources beyond the VM were coming back after the decision to keep the bill to the VM, disk and IP. Artifact Registry was the only new paid resource in M6, under 0.50 USD a month, but it also brought an API, three IAM roles and a cleanup policy. GitHub Container Registry is free without limit for public packages, needs no GCP identity on either side, and the `publish` job authenticates with the workflow's own token. The cost is that compiled images are publicly downloadable; they contain no secrets by contract. This holds only while the repository is public: GitHub's free tier for private packages is 500 MB, so going private would bring Artifact Registry back.

### D-35. How the TypeScript SDK derives types from the protocol

**Decided 2026-12-07.** Protocol wire types are generated from `bot.openapi.yaml` and `control-plane.openapi.yaml` with `openapi-typescript` into `sdks/typescript/src/generated/`, committed, and checked for drift in CI (`pnpm generate:check`). A bot's config type is generated from its manifest's `configSchema` by `platform-sdk generate-config`, a dependency-free generator inside the SDK that covers exactly the subset `config-schema.rules.json` allows and fails loudly outside it.
**Considered:** hand-written protocol types (drift by construction); `json-schema-to-typescript` for config types (a runtime dependency of every bot image for a dev-time task, and it accepts schemas the rules forbid).
**Why:** The protocol folder must be the source. Generation plus a drift check makes that mechanical for the TypeScript side; the contract tests validate the wire against the same YAML, so a Python SDK is held to the same document. The config generator is small because the config model is deliberately small.

**Clarified 2026-12-09 by D-47:** only `bot.openapi.yaml` is generated from now on. `control-plane.openapi.yaml` no longer produces a generated file.

### D-36. Contract-test mode shortcuts and the local runner

**Decided 2026-12-07.** With `DISCORD_TOKEN=contract-test` the SDK also shortens the startup config-fetch window from 60 s to 3 s, so the suite stays fast while still exercising the degraded-on-defaults path. The SDK honours `PROTOCOL_PORT` to listen on a port other than 8080; the platform never sets it, the contract-test runner's `--local` mode does. `pnpm contract-test bots/<id> --local` runs the built TypeScript bot as a child process when Docker is unavailable and reports the non-root image check as skipped; CI always runs the Docker mode.
**Why:** Hugo's desktop has no Docker. Without a local mode the contract tests would only ever run in CI, which makes them a late gate instead of a tool. The two knobs are confined to the contract-test sentinel and to a variable the platform does not set, so production behaviour is unchanged.

### D-37. Dashboard API spec lives with the control plane, sessions can be minted from the CLI

**Decided 2026-12-08.** The dashboard API is described in `platform/control-plane/openapi/dashboard.openapi.yaml`, not in `platform/protocol`. `control-plane session create --user <id>` writes a session row for an allowlisted Discord user and prints the cookie.
**Considered:** keeping every OpenAPI file under `platform/protocol` as 05-dashboard.md first said; a static API token for scripted access.
**Why:** `platform/protocol` is the bot contract and every change there is a contract change with two SDKs to update. The dashboard API has one client and will change often in M3. A static token would be a second authentication path to protect; a CLI that needs database access the operator already has keeps one path and makes the M2 acceptance test (`curl` through the API) scriptable. The control plane also talks to Docker through a small client over the socket rather than a library, so the fake used in tests implements the same six calls.

### D-38. Hand-written schema form, no form library

**Decided 2026-12-08.** Closes OD-09. The dashboard renders config forms with its own renderer in `platform/dashboard/src/schema-form/`. It supports exactly the subset `config-schema.rules.json` allows and throws on anything else; a snapshot test renders every bot manifest in the repository and fails CI if one cannot be rendered.
**Considered:** `@rjsf/core` with the Ajv 2020 validator.
**Why:** The config model is deliberately small, and two of its behaviours are not what a general JSON Schema form gives: a guild override is a partial document where each field is either inherited or overridden, and nullable fields are `[T, "null"]` unions that a generic renderer shows as a type picker. Mapping `x-ui`, `x-scope` and `x-restartRequired` onto a library's own UI schema would be a second translation layer to keep in step with the rules file. The renderer is a few hundred lines, has no dependency, and "no raw JSON fallback" holds by construction because an unsupported shape is an error, not a textarea. Validation stays on the server; the form shows the 400's JSON-pointer errors under the matching fields.

### D-39. A dev stack without Docker, and Caddy serving the dashboard from M3

**Decided 2026-12-08.** `pnpm dev:stack` (`tools/dev-stack`) runs the real control plane HTTP app with the in-memory store and a fake Docker client that manages real bot processes: `hello` and a `demo-tracker` bot whose schema uses every widget. `/dev/login` mints a session. Playwright drives the built dashboard against it in the `browser` CI job. Separately, `deploy/Caddyfile` and the `caddy` and `dashboard` compose services arrive now rather than in M7, on plain HTTP by default; M7 adds the domain and TLS by setting `SITE_ADDRESS`.
**Why:** The M3 done-when is the M2 flow "entirely through the browser". Hugo's desktop has no Docker and no Postgres, so without the dev stack the UI could only ever be exercised in CI. The dev stack fakes only Docker and Postgres; the API, config service, supervisor, health poller, SDK and bots are the real code, which is what the browser flow needs to mean anything. The compose e2e keeps covering the two faked parts with real Docker and Postgres, and now also checks that Caddy serves the SPA, falls back for deep links, proxies the API without buffering the log stream, and never exposes `/internal/*` or `/v1/*`.

### D-40. The platform bot is configuration only, and the contract tests get a real Postgres

**Decided 2026-12-08.** `bots/platform-bot` has one command, `/help`, answering privately with a how-to paragraph and the dashboard address. Both are configuration: `dashboardUrl` is global and nullable, `helpText` is guild-scoped. The bot has no tables. Separately, the contract tests gain a tenth check: the runner provisions a throwaway role and schema the way `provision` does and asserts the bot stays inside it and records its migrations. The `contract` CI job runs it against a Postgres service container.
**Considered:** the dashboard address from an environment variable; giving the platform bot a table so "the first bot with a table" would exercise the database path, as the M1 status note assumed.
**Why:** The address is behaviour that changes at runtime (it does not exist until the domain does), so by rule 2 it is configuration, and a per-server help text is the first real use of a guild override. A table with nothing to store would be invented to satisfy a test. The gap it was meant to close is real though: no bot's database path had ever been checked by the suite, and the contract says its input includes a throwaway Postgres. Provisioning inside the runner checks every bot the same way, with or without migrations, under the same grants production uses. The path with real migration files is covered by an SDK integration test against the same service container until the first bot with tables arrives. The throwaway role and schema are named `ct_<id>_<random>`, never `bot_<id>`, and the runner drops only what it created and refuses a database that holds the real `platform` schema, so the test tool cannot delete a bot's data whatever URL it is given (rule 5).

### D-41. Serve the dashboard on the VM’s reserved IPv4 address

**Decided 2026-12-08.** Closes OD-05 and updates the M7 address choice in D-39. The public dashboard, OAuth callback and external health check use the same HTTPS IP origin. CI reads the assigned address from Compute Engine on every release. Caddy obtains and renews a publicly trusted IP certificate using the Let’s Encrypt `shortlived` profile. The reservation gives Discord a stable redirect URI. Bots continue using Compose service names for their internal HTTP protocol. [Let’s Encrypt IP certificates](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability/)

### D-42. Bots are configured and managed only in the Control Center

**Decided 2026-12-09.** No slash command shows or changes a bot's settings, and bots register no operator commands: nothing gated on a Discord permission, nothing that sets up, tunes, resets or manages a bot or its data. Slash commands are for the members who use the bot. What an operator does is a field in `configSchema`, edited in the Control Center; an action is declared as its result (a season number, a list of corrections). This replaces the contract's earlier line that admin commands are gated with Discord permissions on the command definition. It is a behavioural rule in section 3, not a wire change: `contractVersion` stays `1`. `bots/pago` was the first bot to carry an admin command (`/pago-admin`, PR #14) and is changed in the same PR: `season` and `adjustments` become config fields and the command is removed.
**Considered:** keeping admin-gated commands for actions on a bot's own data and forbidding only settings commands; adding generic operator actions to the protocol, declared in the manifest and rendered as buttons by the dashboard.
**Why:** One operator, one place. A setting in the dashboard and an action in Discord split the bot's state across two surfaces with two permission models, and only the dashboard's has revisions, validation and a record of who changed what. Declarative fields can be restored like any other config; `/pago-admin apagar` could not. Protocol actions would give back confirmation and deletion, at the cost of a contract change across both SDKs, the control plane, the dashboard and the contract tests for a need one bot has had once. That is recorded as OD-15.

### D-43. An embed builder widget in the config schema

**Decided 2026-12-09.** `x-ui.widget` gains `embed`, for an object property shaped like a Discord embed (`widgets.embed` in `config-schema.rules.json`: color, title, url, description, author, thumbnailUrl, imageUrl, fields, footer, timestamp, any subset, each string with a maxLength within Discord's limit). The dashboard renders it as an embed builder with a live Discord-style preview, markdown, a 6000-character counter and Discord JSON copy and import, modelled on the discordutils.com Embed Builder. Two `x-ui` keys come with it and apply only to that widget: `previewValues` gives sample text for `{name}` placeholders, and `previewMessages` names top-level string fields the preview can show as the message above the embed. `bots/pago` moves `embedTitle`, `embedColor` and `embedFooter` into one guild-scoped `embed` field whose description template carries `{ranking}`. Values an operator had set on the three old fields stop applying as soon as pago 0.4.0 starts, because the control plane leaves keys the schema no longer declares out of every push, and they leave the stored document at the next save; the operator enters them again in `embed`. The embed object and its `author` and `footer` list every declared key in `required`: guild overrides are validated without defaults, so without it a partial override such as `{ "title": "…" }` would be accepted and the bot would see no description. The contract version stays `1`: the change is an optional, additive UI hint; manifests that do not use it are unchanged and still valid, and the SDK reads `x-ui` only for code comments. The contract tests check the shape.
**Considered:** keeping pago's flat fields and adding only a preview; letting the bot fill the description with the ranking and editing the rest; showing placeholders raw in the preview; bumping `contractVersion` to `2`.
**Why:** Rule 3 forbids bot-specific dashboard code, so a richer embed editor has to be a schema-declared widget any bot can use. One object keeps the embed a single unit, which also matches the per-top-level-property merge: a guild override replaces the whole embed, never half of it. A `{ranking}` placeholder lets the operator write around the generated part. Sample values make the preview look like the real reply without the dashboard knowing what a ranking is. A version bump would invalidate every manifest and template for a hint that old manifests never needed; D-42 kept `1` for the same reason.

### D-44. The dashboard can re-send stored configuration and reads health history in buckets

**Decided 2026-12-09.** Two dashboard API additions, for the redesigned Control Center (dashboard README). `POST /api/v1/bots/{id}/config/push` sends the stored configuration to the bot again without creating a version, records a `config.resent` event, and answers 202 once the push is queued; the outcome arrives as `config.applied` or `config.failed` like any push. The dashboard offers it as "Send again" wherever a push failed: the overview's Needs attention list and the configuration page. `GET /api/v1/health/summary?hours=24&bucketMinutes=15` returns every bot's health history as fixed buckets holding the worst status seen in each (unreachable, degraded, starting, stopping, ok; null without a sample), aggregated in the store, so the overview draws one 24-hour strip per bot from one call polled once a minute.
**Considered:** telling the operator to save again to re-send (it creates a revision that changes nothing, and fails for a bot whose stored document is the one being refused); re-pushing on every bot restart (the SDK already fetches configuration at startup, but `appliedVersion` only moves on a push acknowledgement, so the stale flag would stay); a `bucketMinutes` parameter on the per-bot health endpoint (one request per bot on every overview refresh); sending raw samples (a health check every 15 s is about 5,760 rows per bot per day).
**Why:** The redesign leads with problems and a fix for each, and a failed push had no fix short of an edit. Health history is the overview's main picture; worst-per-bucket keeps a short outage visible at any width, and doing it in SQL keeps the response a few kilobytes.

### D-45. Conditional preview samples for the embed widget

**Decided 2026-12-09.** An entry in `x-ui.previewValues` may be `{ "when": "<boolean property>", "true": "…", "false": "…" }` as well as a string, and `{field}` inside a sample is filled from the current value of that top-level string or number property. The contract tests check that `when` names a top-level boolean property. `bots/pago` uses it so the preview's ranking follows `showMedals` and the point labels. The contract version stays `1`, as in D-43: an optional, additive hint for the dashboard's preview only.
**Considered:** a static sample (the preview contradicts the toggle beside it); letting the dashboard call the bot to render a real preview (a new protocol endpoint for a cosmetic need).
**Why:** The preview exists to look like the real reply. With a static sample, unticking "Show medals" changed nothing on screen, which reads as a bug (reported on the prototype).

### D-46. VM size and OS accepted at M6

**Recorded 2026-12-09, decided at M6.** Closes OD-01 and OD-02. The production VM runs the Terraform defaults: `e2-small` (`var.machine_type`), and Debian 12 with Docker Engine and the compose plugin (`var.os_image`). The VM has run on these defaults since M6, so this records the accepted defaults and changes nothing.
**Considered:** `e2-medium` now, for headroom; Rocky with Podman, which the startup script and compose files do not support.
**Why:** The four stage 1 containers and the two TypeScript bots fit in about 1 GB, and the platform bot and `pago` added little. Every compose example and the startup script assume Docker. A machine-type change is one variable and an in-place restart (`allow_stopping_for_update`). An OS change is ignored by Terraform, because the image is in `lifecycle.ignore_changes`, and needs a deliberate replacement of the VM, which loses the Postgres data until OD-10 (backups) closes. The defaults stay until a Python bot or more bots need the room.

### D-47. Generated protocol types come from the bot protocol only

**Decided 2026-12-09.** The TypeScript SDK generates wire types from `platform/protocol/bot.openapi.yaml` only. The generated `control-plane-protocol.ts` file and its drift check are removed. `control-plane.openapi.yaml` stays in `platform/protocol` as the written description of the one endpoint the control plane serves to bots, but no generator reads it and no test checks the SDK against it. This clarifies D-35.
**Considered:** keeping generation from both files so the control-plane spec stays checked for drift; hand-writing a test that compares the SDK's platform client with the control-plane spec.
**Why:** No code imported the generated control-plane types. The SDK's platform client is written by hand against the endpoint, so generation and the drift check guarded a file nothing used. A spec that nothing checks can drift; until a test covers it, changes to that endpoint are checked by review.

### D-48. Embed images can be uploaded; the control plane stores and serves them

**Decided 2026-12-10.** The embed widget's four image fields (author `iconUrl`, `thumbnailUrl`, `imageUrl`, footer `iconUrl`) get an "Upload image" button under the URL input; the two link fields (`url`, author `url`) do not. A pasted URL keeps working. The dashboard sends the file as the raw body of `POST /api/v1/media` (session required, no multipart). The control plane reads the type from the file's bytes, accepts PNG, JPEG, GIF and WebP up to 5 MiB (5,242,880 bytes; 413 above, 415 for anything else), stores the bytes once per SHA-256 in `platform.media` (migration `0002_media.sql`), records a `media.uploaded` event, and answers 201 with `{ id, url, contentType, size }`, where `url` is `PUBLIC_URL/media/<sha256>.<ext>` (`png`, `jpg`, `gif`, `webp`). The dashboard puts that URL in the field, so the stored configuration is still an http(s) URL and the protocol, the rules file, both SDKs and every bot are unchanged. `GET /media/<sha256>.<ext>` is public (Discord fetches it without a cookie), answers the stored bytes with the stored `Content-Type`, `Cache-Control: public, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`, and 404 for a name that is malformed, unknown, or whose extension does not match the stored type. Caddy sends `/media/*` to the control plane. Images are ephemeral: only images that a bot's current configuration references are kept. An image is referenced when the path `/media/<sha256>.<ext>` appears in any string of any current document (global or guild, any bot), whatever the host, so a change of `PUBLIC_URL` deletes nothing. After every configuration write (global save, guild save, guild override removal, restore) and on the hourly retention tick, the control plane marks every referenced image as used and deletes every unreferenced image that was used before or was uploaded more than 24 hours ago. Saving a change that replaces an uploaded image therefore deletes the old one at once, and an upload that is never saved is gone within a day. Uploading bytes that are already stored restarts their 24 hours. A failed sweep is logged and never fails the write.
**Considered:** storing the image in the configuration as a `data:` URL and having the SDK send it as a Discord attachment (`attachment://`; a protocol, rules and SDK change in both languages, configuration revisions of several megabytes, and Discord JSON export that Discord refuses); a public Cloud Storage bucket (Terraform, a service account key on the VM and an open secrets decision for an image field); uploading to a Discord channel and using the CDN link (Discord signs attachment links and they expire); keeping every upload forever.
**Why:** Discord shows an embed image by fetching a URL, so an uploaded file needs a public one, and the control plane already has the database, the session and the public origin. Keeping the field a URL keeps the change out of the bot contract. Discord documents only `.jpg`, `.jpeg`, `.png`, `.webp` and `.gif` for embed attachments and no list for fetched URLs, so the upload accepts those four; SVG is refused because Discord does not render it and it can carry script. The operator asked for images to live only as long as a configuration uses them, so the platform does not accumulate files nobody can see. The cost: a configuration revision restored after its image was replaced points at a deleted image, which Discord then shows without it (re-upload the file), and a message Discord already sent may lose its image once Discord's own cache expires. Images are platform data, not bot data, so rule 5 does not apply. In development `PUBLIC_URL` is `localhost`, which Discord cannot fetch; the dashboard preview still shows the image.

### D-49. pago renders /stats and /ranking as images; embeds remain for three cases

**Decided 2026-12-10.** pago 0.5.0 adds two member commands with no options. `/stats` answers with a 960 × 416 PNG of the caller's season (the Pago Profile banner); `/ranking` with a 960 × H PNG of the season's ranking (the Pago Profile ranking table). Each image is rendered per invocation inside the bot: Satori 0.64.3 builds an SVG from an element tree written with a small `h()` factory in `bots/pago/src/render/` (no `.tsx`), and @resvg/resvg-js 2.6.2 rasterises it with its synchronous call; both pinned exactly. Fonts (Saira Condensed 700 and 800, Barlow 700, OFL) ship in the image and load once per process. No network at render time: names with glyphs outside the fonts are filtered by a codepoint set generated at dev time and committed, then fall back to the username, then `MEMBRO`; avatars are fetched by the bot as static PNGs with timeouts. No PNG cache; avatar bytes in a small LRU keyed by URL; names and totals are fetched fresh on every call. No blur anywhere (the panel shadow is a gradient strip); renders are serialised; Node runs with `--expose-gc` and calls `gc()` after each render; `mem_limit` stays 256m, and memory is measured with `docker stats` after deploy. Both commands are public unless the guild sets `statsEphemeral` or `rankingEphemeral`, and visibility is read before `deferReply`. `imageTheme` (`night` by default, or `day`) and `imageCooldownSeconds` (0 to 300, default 10) are guild fields. The cooldown is keyed `guild:user:command`, checked before the defer and answered ephemerally with `<t:…:R>`; concurrent `/ranking` calls in a guild share their in-flight member lookups and, when their images would be identical, one render, while each reads totals itself. Guard replies (no guild, no database, `config.version` null, cooldown) are ephemeral plain text; both commands refuse while `config.version` is null, as `/pago` does. The ranking image draws `min(rankingSize, 10)` rows and the footer `E MAIS N PARTICIPANTES`; `rankingSize` and its maximum are unchanged and still govern the text ranking; a caller below the drawn rows gets no extra row, and the content line gives their position. Departed members stay listed: `client.users.fetch` for `globalName ?? username` with the default avatar `(BigInt(id) >> 22n) % 6n`, then `EX-MEMBRO`. Medals are always drawn on images, whatever `showMedals` says. On a canvas, `emptyRankingText` is uppercased with emoji and the trailing full stop stripped, drawn as a wrapping label. The week strip is the rolling last seven days ending today; the streak label is the current streak, the diamond the best streak in the season. Achievements: all three shapes are built; target (check-ins) and diamond (best streak) are wired in v1; the shield is deferred to v1.1 (OD-22). Figures are out of v1 (OD-21); if they ever ship, it is behind a guild boolean `showFigure`, from a frozen, append-only ordered list picked by `FNV-1a(userId) % N`, with shadows pre-baked. Embeds remain only for `/pago`'s configured embed (D-43), and as the pt-BR fallback with `buildRankingEmbed`, sent with `editReply` and never a rethrow, when a render fails, the PNG exceeds the interaction's attachment limit, or the bot lacks Attach Files. Each image goes out as a bare attachment with pt-BR alt text of at most 1024 characters and one content line, `allowedMentions: { parse: [] }`. There is no Control Center image preview in v1. `/pago`'s reply and the embed colour default are unchanged; the operator may set `#ee0000` in the Control Center. Images are current at the time of the command and never edited afterwards; a self-updating ranking message is out of scope. Nothing changes in the protocol, the SDKs, the control plane or the dashboard code; `contractVersion` stays `1`. Plan: `docs/14-pago-images-plan.md`.
**Considered:** sending the images as embed images under `/pago` (as the design system first described); keeping text-only replies; a content-hash PNG cache; a time-to-live cache; sharing one data read between concurrent `/ranking` calls; resvg's `renderAsync` on the libuv pool; `@resvg/resvg-wasm`; `sharp`; a worker thread; `.tsx` with `satori/jsx`; a render package or SDK feature; gateway op 8 for member lookups; network glyph fallback (Twemoji, Google Fonts); raising `mem_limit`; a Control Center preview endpoint.
**Why:** The design system's banner and ranking cannot be expressed as embeds (ten avatars, aligned columns, drawn medals, brand fonts), and they are worth sending only if they are current, which means rendering on each call inside the bot. Dedicated commands leave `/pago`'s operator-authored embed (D-43) as it is. Without blur, a ranking renders in about 160 ms at 0.5 CPU and the process peaked near 150 MB under 256 MB in the spike with the synchronous raster; `renderAsync` kept about 35 MB per pool thread and peaked at 210 MB, and blurred shadows took over a second and ran out of memory. Reading totals per call keeps every image current; sharing member lookups bounds REST use. Pinning guards against a fast-moving Satori whose undocumented behaviour the layout touches. Plain attachments carry alt text, which embed images do not. REST member lookups need no privileged intent. Figure licensing and past-season podiums need the operator's ruling first.

### D-50. pago figures: operator-imported, on by default; images always draw check-ins

**Decided 2026-12-10.** The operator ruled that figures may ship in this public repository and its public image. The operator is responsible for holding the right to publish each figure (D-34). Closes OD-21.

**Decision:**

- Figures are imported and committed by the operator with `pnpm --filter @platform/bot-pago figures:import`, which validates each PNG (512 × 384, 8-bit with transparency: RGBA, grey with alpha, or a palette with `tRNS`; and the whole file: every chunk's CRC, IEND last, the IDAT stream inflating to exactly the scanlines the header gives, so a truncated file is refused before anything is written), copies it to `bots/pago/assets/figures/`, bakes its two drop shadows offline with resvg (`shadow-512/` and `shadow-352/`: alpha blurred with stdDeviation 24, which Chromium's `drop-shadow(0 12px 24px)` uses as the deviation, painted black, padded 72 px (3σ); the shadows are 656 × 528 and 496 × 408) and appends it to `index.json`. Nothing blurs at render time (D-49 (21)). The bot never fetches or generates figure art.
- `index.json` is frozen and append-only: entries are only appended, sorted by file name within one import. Changing the order reassigns every member's figure. A file already listed with another hash is an error.
- A member's figure on `/stats` is `figures[fnv1a32(userId) % N]` (FNV-1a, 32-bit, over the UTF-8 user id). On `/ranking` it is the season leader's, the first drawn row. An empty list means no figure.
- `showFigure` is a guild boolean, default `true`. With a figure the banner is 960 × 528 (the card 112 px down, the figure at 584 px left, a front plate for the stat and achievements); the ranking draws the figure at 440 px left, behind the panel. A figure that fails to load is logged by file name and the image is drawn without it.
- The points word on the images is `PONTO`/`PONTOS` when the configured word is `TREINO`/`TREINOS` (`imagePointWord`): the check-in column already says that, and the bundle falls back to `pontos` in the same case. Alt text and replies keep the configured words; the manifest defaults are unchanged.
- Both canvases draw check-ins, as the design system's `bundle.js` does; an empty ranking draws only the points column. This supersedes the D-49 line that sent rows without check-ins. The `showCheckins` switch is removed from the models, the alt text and the content lines. Numbers are never shrunk to fit a column: each is one proportional text run (Saira has no tabular figures, and Chromium's reference draws proportional digits), and a number wider than its 136 px column overflows to the right, as the bundle's text does. An empty ranking's body grows with its wrapped text. The row rules follow the rows' rounded corners.
- The shipped index is empty, so the repository carries no figure until the operator imports one.

**Considered:** per-digit cells at the widest digit's advance (used until this revision; they spaced the 1s out where the reference's digits are proportional); a random pick per call; a hash over the figures' names; blurred shadows at render time (rejected by D-49 (21)); fetching figures at start; keeping the `showCheckins` switch, so rows whose points equal their check-ins drop the treinos column; stepping the flaps down for long numbers.
**Why:** A fixed order keeps a member's figure stable as figures are added, and an append-only file makes that order reviewable in git. Baking shadows offline keeps the render path free of blur, which the memory measurements in D-49 require. Check-ins always drawn: the operator's review found the images one version behind the design system, and a column that appears only for some seasons makes the same command look different from week to week. The design system's preview, rendered in Chromium with `tokens.json` values for `--rank-column` and `--plate-width` (missing from `tokens.css`), is the reference for the pixel comparison in `docs/14-pago-images-plan.md` section 2.11. Black at 0.4 stands in for the day theme's `#131417` shadow; the difference is below what the shadow shows.

### D-51. pago points from streaks

**Decided 2026-12-11.** Hugo asked for a points system tied to the treino: +1 a day, more points on a streak, up to a cap, a penalty only when a live streak is missed, and a ranking that never goes below 0. He accepted every recommended default and changed the rest rule to weekends. The full specification is `docs/15-pago-points-plan.md`.

**Decision:**

- A check-in earns `pointsPerCheckin × multiplier`. The multiplier is the largest step reached in `streakSteps`, by default x2 from the 3rd check-in in a row and x3 from the 5th (the cap).
- The days in `restWeekdays` (default sábado and domingo) are folga. A check-in on one of them counts and grows the streak; a missed one neither breaks the streak nor costs anything.
- Missing any other day breaks the streak (`s = 0`). If the run's last check-in had a multiplier above 1, the member loses that check-in's bonus (`streakPenalty: bonus`, so 1 or 2 points), once per gap. The penalty never takes the running balance below 0.
- `points`, `multiplier`, `at_risk` and `rest_mask` are stored on each row when it is made (migration 0003). Totals are one fold over stored rows, and a missed day is derived at read time, never written, so no scheduler is needed. No scoring setting re-prices history; `pausedDays` is the one retroactive setting, and it only restores streaks and cancels penalties.
- Adjustments may carry a `day`: a dated entry is applied on its day under the running floor. Undated entries, which include every entry made before this decision, are applied after the fold and then floored, so they act as a debt.
- Ties on points go to more check-ins, then to the earlier last check-in. The penalty and folga lines go to the member privately (an ephemeral follow-up); the public reply shows the gain, the streak and the multiplier.
- The new defaults are on, which breaks pago's convention that new defaults reproduce the previous reply. The point labels become ponto and pontos. Flat scoring is `streakSteps: []`.

**Considered:** the first sketch (1, 2, 5 at the 3rd and 5th check-ins, with every miss on a streak losing the last check-in's points); one folga in any rolling 7 days; two folgas a week; charging runs of 1 or 2 check-ins; writing penalty rows from a scheduler; a replay that re-prices history with the current settings.

**Why:** In a seeded simulation of 9 archetypes, 1, 2, 5 cut the ranking's agreement with attendance to a Kendall tau of 0.56. Under it, a member resting one day a week scored 34% of a perfect member, and one miss cost about 5 days of the leader's income. A cap of 3 with a bonus-sized penalty kept the largest loss at 2 points. Penalties work when they take away something earned (STEP UP, _JAMA Internal Medicine_ 2019), and highlighting a broken streak in public lowers later engagement (Silverman & Barasch 2023), hence the private line. Hugo chose weekends as the folga so that weekday-only trainers keep their streaks (2.65 points per check-in, against 1.38 under one rolling folga). Members who rest on a weekday instead break every week; OD-23 revisits the balance after the first season. Storing the snapshot on each row keeps pago invariant 5 and keeps the insert a single statement (invariant 2).

### D-52. pago career badges

**Decided 2026-12-11.** Hugo asked for a max-streak badge and a badge for total treinos across all seasons.

**Decision:**

- The target (`checkins`) counts distinct check-in days across all seasons; the day a season changes counts once. Tiers: 10, 50, 150, 365.
- The diamond (`streak`) is the best run ever, folded over those days with the same folga and pause rules as points. Tiers: 7, 30, 100, 250.
- The shield stays per season (OD-22).
- Badges count days, never points, and come from append-only rows, so they are never revoked. Removing a `pausedDays` entry can shorten a record.
- A tier reached by a new `/pago` is announced publicly (`achievementMessage`). Tiers awarded retroactively at the release are not announced.
- The Pago Profile design system changes only its tier table and its texts: "all seasons", `100 TREINOS NO TOTAL` and `N TREINOS SEGUIDOS`. There is no new shape and no new colour.

**Considered:** separate career shapes (the design system forbids a fourth shape without a table change); keeping the badges per season, which makes 250 check-ins and a 60-day run unreachable in any season shorter than about a year; a "semanas cheias" kind; badges for career points, the maximum multiplier or a comeback.

**Why:** These are the two badges Hugo asked for, and they reuse the existing shapes. Career scope makes the top tiers reachable. Counting days keeps the badges stable while the points rules are tuned.

### D-53. `/pago` replies with one embed in native Discord markup; the Control Center groups pago's settings by command

**Decided 2026-12-12.** pago 0.7.0. Supersedes the message templates of D-51 and D-52; their scoring and badges are unchanged.

**Decision:**

- A counted `/pago` replies publicly with one embed, `pagoEmbed`, designed in the Control Center's embed builder, under fixed pt-BR lines the bot writes from the points (D-51, D-52): `✅ **+3** · 4 treinos seguidos · x2. Você agora tem **12 pontos** no ranking.`, then `Próximo: x3 no 5º treino seguido.` or `Multiplicador máximo (x3).`, then one `🏅 Nova conquista: 50 treinos (prata)!` per badge reached. A break that cost points sends the member the fixed private line `🔁 Nova sequência começando. A de 6 treinos seguidos terminou (-4).`. No ranking: members see it with `/ranking`. The default is a green embed whose description is `Pagou o treino!`; Discord's own "**Name** used /pago" line above the reply names the member.
- The bot sends the embed exactly as written. It substitutes nothing: `{user}`, `{total}`, `{season}` and `{ranking}` are gone along with `fillTemplate`. The operator writes Discord's own markup (`<@USER_ID>`, `<@&ROLE_ID>`, `<#CHANNEL_ID>`, `<t:UNIX:STYLE>`, `<:NAME:ID>`), which Discord renders in the description and field values. Empty keys are left out; an embed with nothing visible falls back to `Pagou o treino!`.
- A repeated `/pago` on the same day gets a fixed, ephemeral pt-BR text: `Você já pagou o treino hoje. Só um /pago por dia conta.` The public deferred reply is deleted first. It is not configurable.
- `embed` and the seven message templates (`countedMessage`, `repeatMessage`, `progressMessage`, `capMessage`, `achievementMessage`, `penaltyMessage`, `restMessage`) are removed, along with their placeholders. The rest notice (`restMessage`, off by default) has no fixed replacement. `pagoEmbed` is a new key, so a stored 0.5.0 embed holding `{ranking}` is never sent literally; the old keys stop applying at 0.7.0 (the control plane pushes declared keys only) and leave the stored document at its next save, as in D-43.
- The text fallback of `/stats` and `/ranking` (E2 and E3 of D-49) keeps the 0.5.0 default look, frozen in code: colour `#2ecc71`, title `🏆 Ranking de treinos`, the ranking lines, footer `Só um /pago por dia conta para o ranking.`. With the 0.5.0 labels it is identical to 0.5.0; a guild that had customised `embed` sees the default look there.
- pago's settings are grouped by command: `/pago` (`pagoEmbed`), `/ranking and /stats` (image theme, figure, cooldown, visibility, ranking size, empty text, medals), and `Shared by all commands` (timezone, day start, points per check-in, point labels, streak steps, streak penalty, rest weekdays, paused days, season, adjustments). Keys, types, limits, defaults and scopes are unchanged.
- The dashboard, for every bot: each top-level group is collapsible (first open, others closed, a group holding an error opens itself, closed groups keep their fields mounted). The embed builder carries a closed "Discord formatting" reference listing the markup above, and its preview renders mentions, timestamps (all nine styles) and custom emoji only in the description and field values, emphasis only in the title and field names, and plain text in the author and footer, as Discord does.
- No protocol change; `contractVersion` stays `1`. The generic `previewValues` and `previewMessages` stay for other bots. Plan: `docs/16-pago-embed-plan.md`.

**Considered:** keeping the points templates next to the builder; dropping the points feedback from `/pago` (seen only in `/stats`); keeping `{user}` with a one-line substitution (the operator ruled it out: native markup only); a second embed builder for the repeat case; re-sending the same embed publicly on a repeat; keeping the old embed configuration as a configurable fallback for `/stats` and `/ranking`; reusing the `embed` key; listing the markup through a new `x-ui` key (a protocol change for content that is the same for every bot).

**Why:** The operator wants `/pago` configured with one builder and no bot-specific placeholder rules to learn, while members keep the points feedback D-51 and D-52 gave them, now as fixed text. Discord's markup is documented and renders without bot code; the reference in the builder saves a trip to the docs. Freezing the fallback removes the last reader of the old configuration without changing what `/stats` and `/ranking` show by default. Grouping by command, behind collapsible sections, shows which setting changes which command.

### D-54. pago's generic render core becomes the shared package `@platform/render`

**Decided 2026-12-18.** Closes the deferred row "A shared render package" of `docs/14-pago-images-plan.md` (out of scope until a second bot needed it). Plan: `docs/17-bebu-plan.md`.

**Decision:**

- `sdks/render` is the workspace package `@platform/render`. It pins `satori@0.64.3` and `@resvg/resvg-js@2.6.2` exactly and exports the element factory `h`, `renderSvg`, `rasterise`, `renderPng`, `setStyleErrorHandler`, `RenderQueue`, `QueueFullError`, the font-table reader (`readFont`, `coveredRanges`, `advanceFractions`), `graphemes`, `createGlyphFilter`, `loadFonts`, `warmRenderer` and `generateGlyphTable`.
- Fonts are an argument, not a constant. Each bot ships its own font files and its generated glyph table, and resolves them from its own `import.meta.url`.
- `rasterise` and `renderPng` take an optional `scale`; 1 (the default) keeps resvg's `fitTo: original`, so pago's output is unchanged.
- Tokens, primitives, components, copy, figures, avatars and identity lookup stay in each bot. Every D-49 rule still holds for every consumer: no blur, serial queue, `gc()` after each render with `--expose-gc`, no network at render time, fonts in the image, `mem_limit` 256m.
- The Python SDK has no equivalent; OD-25 records it.

**Considered:** importing from `bots/pago` (pulls pago's whole package and figures into another image, and pago's visual changes would move the other bot); copying the files into bebu (two copies of the same Satori and resvg handling to keep in step); a render feature in `@platform/sdk` (every bot would carry satori and resvg).

**Why:** bebu is the second bot to draw images. One package keeps one pinned stack, one memory discipline and one set of renderer tests, while each bot keeps its own look.

### D-55. The TypeScript SDK passes gateway events to bot code and calls an `onShutdown` hook

**Decided 2026-12-18.** SDK only; `contractVersion` stays `1`. Plan: `docs/17-bebu-plan.md`.

**Decision:**

- `defineBot` accepts `events`, a map from discord.js client event names to `(ctx, ...args)` listeners. They are attached before the gateway connects, so `clientReady` and early events are not missed. They are ignored while offline (contract-test mode) and after shutdown starts. A listener that fails is logged and never crashes the bot. Shutdown waits for listeners already running.
- `defineBot` accepts `onShutdown(ctx)`. `stop()` calls it after the gateway is closed and before the database is, for at most 5 s.
- Stopping the scheduler waits for a job already running.
- The client caches no messages (`MessageManager: 0`).
- The SDK re-exports `Events` and the discord.js types bots need for events, so bots still import discord.js only through the SDK.
- The Python SDK gap is OD-25.

**Considered:** exposing the client on the context and attaching listeners in `onReady` (events between connect and `onReady` would be lost); a bot-level `process.on('SIGTERM')` (misses `POST /v1/shutdown` and races `database.close()`); declaring events in the manifest (a protocol change for something only the bot's own code consumes).

**Why:** bebu has to see voice state changes and messages, and to save open voice sessions before it stops. The contract describes what the control plane sees; gateway events and shutdown order are inside the bot, so they belong to the SDK.

### D-56. bebu records voice time and message counts per member per day and draws them with Botequeiros

**Decided 2026-12-18.** bebu 0.1.0. Plan: `docs/17-bebu-plan.md`.

**Decision:**

- Bot id `bebu` (Discord application "bebu-bot"). Intents `Guilds`, `GuildVoiceStates`, `GuildMessages`; no privileged intent, no `MessageContent`.
- It stores counts and durations only, per guild, user and day, in `bot_bebu`: no message content, no channel ids, no names. The data is kept with no expiry (rule 5).
- Voice time counts in every voice or stage channel except the AFK channel, muted, deafened or alone. Messages count once each in server channels and threads; bots, webhooks, system messages and edits do not count. Bots are never tracked.
- Open voice sessions are saved every 60 s and at shutdown. After a crash, time up to the last save is kept and downtime is not counted.
- "Último mês" is the rolling 30 days ending yesterday in the guild's timezone. The ranking key defaults to total voice time and is a guild setting (`rankBy`).
- Commands `/btq-leaderboard` (public Leaderboard image), `/btq-profile [membro]` (public RankBadge card) and `/btq-help` (ephemeral embed with the Control Center link from the global `controlCenterUrl` field). Text fallback on any image failure.
- Images follow the Botequeiros design system, with two adaptations: the Leaderboard sits on a filled foam plate (`#fbf1df`) so it reads on Discord's dark theme, and `shadow-plate`'s blur is dropped (D-49's no-blur rule). Output is 2×.

**Considered:** storing raw events or sessions instead of daily totals (more rows, more personal detail, no question they answer); the previous closed month for "último mês"; ranking by messages; a transparent Leaderboard as the design system draws it (unreadable on the dark theme); counting the AFK channel.

**Why:** These are the operator's answers to the bebu questions of 2026-12-18. Daily totals answer every number the design system shows, including any 30-day window, with the least data about members.

### D-57. Audio uploads are converted once, in a one-shot transcoder container

**Decided 2026-12-21.** Amends D-13 and D-48. Plan: `docs/18-bebu-fechando-bar-plan.md`, Part 1.

**Decision:**

- `POST /api/v1/media` also accepts mp3, ogg and wav (read from the bytes) up to 10 MiB. Images keep their 5 MiB limit.
- Each audio upload is converted by a container the control plane creates from the `transcoder` image (`platform/transcoder`, Alpine plus ffmpeg), with fixed arguments, no network, a read-only root, a non-root user, 256 MiB, 64 processes, all capabilities dropped and a 30 s timeout. The file goes in on stdin and the result comes back on stdout. The container is removed when it exits. Conversions run one at a time.
- The result is Ogg Opus, 48 kHz stereo, 96 kb/s, loudness normalised to -16 LUFS. Clips over 5 minutes are refused. Only the result is stored, in `platform.media`, named by its SHA-256 and served at `/media/<sha256>.ogg` under D-48's rules: public by hash, kept only while a current configuration references it.
- This is the one exception to D-13. The control plane creates no other container, and none from any other image. Compose declares the image under a profile that never starts, so the deploy pulls it and a rollback rolls it back.
- In development, the control plane uses a local `ffmpeg` if one is installed, and otherwise accepts only files already in Ogg Opus.

**Considered:** ffmpeg inside bebu (about +100 MB of image, a process at every play inside the bot's 256 MiB, and the same work again in any later bot); ffmpeg inside the control-plane image (the most privileged container would parse untrusted media); Opus-only uploads converted by hand (friction for every clip); converting in the browser with WebCodecs (uneven browser support, and an Ogg muxer to own); keeping D-13 literal with a long-running converter service (memory used all day for a few uploads a month).

**Why:** The operator proposed it: convert once at upload and stop, so no bot pays for conversion and nothing runs between uploads. Playback then needs no encoder. Bots stay small and only ever receive one format. The control plane already holds the Docker socket, so creating a locked-down container from one pinned image adds a use of that privilege, not a new one. Running ffmpeg outside the control plane, with no network, keeps the parser of uploaded files away from anything it could reach.

### D-58. An `audio` widget in the config schema, and `media.fetch` in the TypeScript SDK

**Decided 2026-12-21.** Plan: `docs/18-bebu-fechando-bar-plan.md`, Part 2.

**Decision:**

- `x-ui.widget` gains `audio`, for a string property whose pattern is the rules file's `audioPattern` (or its optional form). The value is the URL the upload returned. The dashboard renders an upload button, a preview player and the duration, at any depth, array items included. The contract tests check the shape.
- `contractVersion` stays `1`, as in D-43: an optional, additive hint that no existing manifest uses.
- The TypeScript SDK adds `ctx.media.fetch(url)`. It takes the `/media/<sha256>.<ext>` path from a configured URL and fetches it from `PLATFORM_URL`, never from the stored host. It checks the SHA-256 of the body against the name and caches by hash. `/media` stays outside the bot protocol, which describes only what the control plane sees.
- The Python SDK gap is OD-26.

**Considered:** bebu reading `PLATFORM_URL` and fetching on its own (every bot that plays audio would repeat it, and the hash check is easy to forget); fetching the public URL (in development it is `localhost`, which inside a container is the bot itself); a bot-specific clip editor (rule 3).

**Why:** Rule 3 means an uploaded clip has to be a widget any bot can declare. The hash check turns a configured URL into exactly the bytes the operator uploaded.

### D-59. bebu Fechando Bar: a daily voice drop for watched members

**Decided 2026-12-21.** bebu 0.2.0. Plan: `docs/18-bebu-fechando-bar-plan.md`, Part 3, rulings R1 to R18.

**Decision:**

- Every day at a configured local time, bebu joins the voice channel with the most watched members, plays one clip from the Control Center library, and leaves. A job runs every 30 s. A day's run is due for 5 minutes from the first instant at or after the configured time. It is claimed in `bot_bebu.fechando_bar_runs` before it starts, so restarts and DST never run it twice, and nothing catches up after the window.
- There is no slash command. The test run is the guild field `fechandoBarTestRun`: a change to it that arrives in a live config push plays once in that server, regardless of the switch and the daily limit. This is a value that stands for an action, which D-42 avoided. It is accepted here because a test run has no result to state, and because it does exactly what the operator would otherwise do by waiting for the time. Startup never fires it. Restoring a revision with a different number does.
- The last outcome is a row and a log line, not a dashboard view. A generic bot status surface is OD-27.
- bebu depends on `@discordjs/voice` directly. This is an exception to D-55's "bots import discord.js only through the SDK": only bebu plays audio, and putting voice in the SDK would add the native DAVE module to every TypeScript bot. If a second bot plays audio, voice moves into a shared package. Python gap: OD-26.
- No channel ids or names are stored (D-56 holds). The channel id is only in the log line.

**Considered:** the brief's Manage Server command `/btq-fechando-bar` (rule 12, D-42, contract section 3); a counter that fires only when raised (it misfires or goes silent after "Remove override"); a declarative "test at" time (typing a date-time to press a button); OD-15's protocol actions (a contract change for one test button); a strict `HH:MM` match on a 60 s tick (the SDK's interval is not aligned to the minute, so a slow tick would skip the day).

**Why:** These are the operator's answers of 2026-12-21. They keep every operator action in the Control Center, and keep the routine's decisions in pure functions that a fake clock and a fake voice connection can test, since voice cannot run in CI.

### D-60. The TypeScript SDK calls an `onStopping` hook before the gateway closes

**Decided 2026-12-21.** SDK only; `contractVersion` stays `1`. Amends D-55's shutdown order. Found by the final review of D-59.

**Decision:**

- `defineBot` accepts `onStopping(ctx)`. `stop()` calls it first, before the scheduler stops and the gateway closes, for at most 2 s. Failures are logged as `onStopping failed`, a timeout as `onStopping timed out`.
- The order is now: `onStopping`, scheduler stop, gateway close, `onShutdown` (at most 5 s), database close. The 8 s hard deadline still holds; a bot that uses both hooks to their limits can reach it.
- bebu aborts its Fechando Bar runs in `onStopping`, so each run's leave reaches Discord over a live gateway, and keeps the activity flush in `onShutdown`.
- The Python SDK gap is added to OD-25.

**Considered:** having the SDK destroy every voice connection before the gateway closes (the SDK would have to know about `@discordjs/voice`, which D-59 kept out of it); leaving bebu's abort in `onShutdown` (the clip keeps playing until the gateway closes, and the leave is never sent).

**Why:** `onShutdown` runs after the gateway is gone, which suits flushing state but not ending work that needs the gateway. A bot in a voice channel has to say goodbye while it can still talk.

### D-61. bebu counts muted time apart from voice time, and starts from zero

**Decided 2026-12-24.** bebu 0.3.0. Amends D-56.

**Decision:**

- Voice time is split in two. Time spent muted or deafened, by the member or by a moderator, is muted time. Everything else is voice time, and only voice time ranks. Being alone in a channel still counts. Camera and screen share make no exception for a muted member. A stage listener (`suppress`) is not muted. The AFK channel and bots still count nowhere.
- `/btq-leaderboard` gains a "Tempo mutado" section under the ranking: the five members with the most muted time, a minute at least, with the total and the last month, no medals and no accent colour. It is absent when nobody qualifies. Muted time never orders the ranking, not even on a tie. A member with nothing but muted time is not in the ranking, and their `/btq-profile` card has no position.
- Every count starts from zero with this release: voice, messages and muted time. Migration `0003` creates `member_days`, and `activity_days` is kept as an archive that nothing reads or writes. Until a server has a whole 30-day window, the image footers say "Contando desde dd/mm" in place of the window.
- The mute state is read from the voice states bebu already receives. No new intent or permission. Only the durations are stored, not when anyone muted.
- A mute or unmute missed while the gateway was down is unknown, so the outage counts as what the member was before it. The same goes for a change the database refused: the time up to the next successful save, at most a minute after the database is back, stays with the state before.
- The Fechando Bar is unchanged: a muted or deafened watched member still qualifies a channel (D-59, R11).

**Considered:** dropping muted time altogether (the operator wants it visible); the guild's AFK channel (the operator does not want Discord to move people); presence (`GuildPresences` is privileged, and idle says nothing about the call); speaking detection (bebu would have to sit in the channel, one per server, and `@discordjs/voice` does not guarantee receiving audio); extra table columns for muted time (the image grows 25% wider, and members outside the top eight would never show). For the fresh start: a `season` number in the key of `activity_days`, as in pago (the previous image upserts on the old key, so after a rollback every write would fail while the bot reports healthy; and bebu writes from events even on schema defaults, so a failed config fetch would file time under the wrong season); a "count from" date field (whole days only, and set by hand).

**Why:** Members who left their machine connected ranked above those who were there. Mute is the one signal of absence that is already in the data, that members understand, and that needs no approval from Discord. It is not proof: someone who leaves with an open microphone still ranks, and someone who listens muted does not.
