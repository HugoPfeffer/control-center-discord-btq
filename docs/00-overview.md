# Overview

**Status:** stage 1 complete and deployed to the VM (release `ae6d8f1`, 2026-12-08). Production acceptance is 9 of 14 checks; the results are in [08-stage-1-plan.md](08-stage-1-plan.md). Last updated 2026-12-09.

## What this is

A personal platform for developing, deploying and operating Discord bots on a single GCP virtual machine. It is built for one operator, Hugo, and is not a product. Its job is to make the next bot cheap to start, hard to get wrong, and easy to run alongside the ones before it.

The platform has four parts:

| Part          | Role                                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Control plane | Supervises bot containers, stores configuration, exposes the management API.                                           |
| Dashboard     | Web UI on top of the control plane. Discord OAuth2 login, allowlisted users only.                                      |
| Bot SDKs      | Thin libraries, one per language, that implement the bot contract so a bot author never touches the protocol directly. |
| Bots          | Independent containers, one Discord application each, built from a template that already satisfies the contract.       |

The thing that keeps future bots from drifting is the **bot contract**: a language-neutral protocol between the control plane and every bot, plus a template and a contract test suite. See [02-bot-contract.md](02-bot-contract.md).

## Goals

1. One command scaffolds a new bot that is deployable, configurable from the dashboard, and passes the contract tests before any feature code is written.
2. Every bot is isolated: own process, own Discord identity, own database schema, own log stream. One bot crashing never touches another.
3. All runtime configuration is edited in the dashboard, validated against a schema the bot declares, and applied live without a restart.
4. The platform runs on one VM from one compose file. The VM and everything around it is created by Terraform, and a push to `main` deploys, smoke tests and rolls back on failure without a human on the box.
5. Coding assistants working in this repository find the rules, the contract and the playbooks in predictable places, so AI-written bots drift as little as human-written ones.

## Non-goals

These are out of scope. The first group is rejected. The second group is deferred and has an entry in [10-open-decisions.md](10-open-decisions.md).

Rejected:

- Other people operating the platform. One operator, one allowlist.
- Public bots, a bot listing, or an install flow for strangers. Bots are installed by Hugo into servers Hugo administers.
- Sharding, horizontal scaling, high availability, multi-region.
- Mobile UI for the dashboard.
- Cloud Logging or any external observability vendor.

Deferred:

- Metrics beyond a health endpoint.
- Database backups.
- GCP Secret Manager. Stage 1 uses an env file on the VM.
- Google IAP in front of the dashboard.
- "Services" that are not bots, such as an integrations service or API gateway. On hold until a concrete need exists.
- Python SDK. Stage 2, built against the same protocol tests as the TypeScript SDK.

## Stage 1 definition of done

1. The platform bot is online in Hugo's Discord server and answers `/help`.
2. A second bot, generated from the template with no platform code changes, is online and answers a slash command.
3. The dashboard lists both bots, shows their health, restarts one, tails its logs, and edits one config value that the bot applies without a restart.
4. The GCP infrastructure is created by Terraform from the repository, and a push to `main` builds, deploys and smoke tests the platform on the VM, rolling back automatically on failure.
5. The contract test suite passes against both bots, and CI runs lint, type checks, unit tests and the contract tests on every push.

Stage 1 closed with these items partly carried over. Item 2 (`hello` answers in Discord) and item 4 (automatic rollback on a deliberately broken commit) are not fully verified, and item 3's second-server check is open. The checks, with evidence, are in [08-stage-1-plan.md](08-stage-1-plan.md#acceptance-checklist).

## Document map

| File                                               | Contents                                                                                              |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [01-architecture.md](01-architecture.md)           | Components, runtime topology, networking, process model.                                              |
| [02-bot-contract.md](02-bot-contract.md)           | The protocol every bot implements, the SDK's responsibilities, the template, the contract tests.      |
| [03-config-model.md](03-config-model.md)           | Schema-driven two-tier configuration and live reload.                                                 |
| [04-data-model.md](04-data-model.md)               | Postgres layout, roles, migrations.                                                                   |
| [05-dashboard.md](05-dashboard.md)                 | Auth, features, API surface.                                                                          |
| [06-operations.md](06-operations.md)               | VM, compose, logs, alerts, secrets, the manual touchpoints around deploys, runbook.                   |
| [07-repository-layout.md](07-repository-layout.md) | Monorepo structure, tooling, CI.                                                                      |
| [08-stage-1-plan.md](08-stage-1-plan.md)           | Milestones and acceptance checklist.                                                                  |
| [09-decision-log.md](09-decision-log.md)           | Every decision taken so far, with alternatives and reasons.                                           |
| [10-open-decisions.md](10-open-decisions.md)       | What is still undecided, the recommendation, and when it must be decided.                             |
| [11-coding-assistants.md](11-coding-assistants.md) | AGENTS.md policy, skills, subagents, rules.                                                           |
| [12-infrastructure.md](12-infrastructure.md)       | Terraform modules, bootstrap, bring-up.                                                               |
| [13-deploy-pipeline.md](13-deploy-pipeline.md)     | Image build, deploy over IAP, smoke test, rollback.                                                   |
| [14-pago-images-plan.md](14-pago-images-plan.md)   | pago /stats and /ranking images: plan and results.                                                    |
| [15-pago-points-plan.md](15-pago-points-plan.md)   | pago points from streaks and career badges (D-51, D-52).                                              |
| [16-pago-embed-plan.md](16-pago-embed-plan.md)     | pago native /pago embed and settings grouped by command (D-53).                                       |
| [17-bebu-plan.md](17-bebu-plan.md)                 | bebu voice and message activity, the shared render package and the SDK gateway events (D-54 to D-56). |

## Glossary

- **Bot**: one Discord application, one container, one database schema, one entry in the dashboard. Built on an SDK.
- **Platform bot**: the bot that represents the platform itself in Discord. It is an ordinary bot built on the contract and is the first one shipped.
- **Control plane**: the service that supervises bots and owns configuration. There is exactly one.
- **Manifest**: the file a bot ships that declares its identity, config schema, intents and capabilities.
- **Contract**: the manifest format plus the HTTP protocol plus the behavioural rules every bot must follow. Enforced by the contract test suite.
- **Guild**: Discord's name for a server. Used throughout the code and docs because that is what the API calls it.
- **Global config**: a bot's configuration values that apply everywhere the bot is installed.
- **Guild override**: a per-guild value for a config field that allows it, layered on top of global config.
