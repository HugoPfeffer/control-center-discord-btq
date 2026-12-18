# AGENTS.md

Guidance for coding assistants (Claude Code, Codex, others) working in this repository. `CLAUDE.md` imports this file; edit this one.

## What this repository is

GitHub: `HugoPfeffer/control-center-discord-btq` (public, so the VM pulls GHCR images anonymously; D-34). Internal short name used in package scopes, labels and schemas: `platform`. Dashboard title: Control Center.

A personal platform for developing, deploying and operating Discord bots on one GCP VM, for a single operator. It has a control plane, a web dashboard, per-language bot SDKs, and bots. Each bot is its own container, its own Discord application and its own Postgres schema.

Status: **stage 1 is done and deployed** to the GCP VM from `main` (release `ae6d8f1`, 2026-12-08). The platform bot, `hello` and `pago` run. Production acceptance is 9 of 14 checks verified; the five open ones are listed in `docs/08-stage-1-plan.md` with their status. Stage 2 (Python SDK, Secret Manager, backups) is not started; its candidates are in `docs/10-open-decisions.md`. Read `docs/00-overview.md` first, then `docs/02-bot-contract.md`. The stage 1 results are in `docs/08-stage-1-plan.md`.

## Where things are

| Path                               | What                                                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/`                            | Design documents. `09-decision-log.md` records why things are the way they are. `10-open-decisions.md` lists what is still undecided. |
| `docs/playbooks/`                  | Step-by-step procedures. Skills under `.claude/skills/` point at these.                                                               |
| `platform/protocol/`               | The bot contract as OpenAPI and JSON Schema. The TypeScript SDK generates its types from `bot.openapi.yaml` (D-47).                   |
| `platform/control-plane/`          | TypeScript service that supervises bots and owns configuration. Dashboard API spec in its `openapi/`.                                 |
| `platform/dashboard/`              | React + Vite SPA. Contains no bot-specific code, ever.                                                                                |
| `platform/contract-tests/`         | Test suite run against any bot image. Gate for merging.                                                                               |
| `sdks/typescript/`, `sdks/python/` | SDKs. Python is stage 2.                                                                                                              |
| `sdks/render/`                     | `@platform/render`: the shared Satori and resvg image renderer for TypeScript bots (D-54).                                            |
| `bots/<id>/`                       | One folder per bot. Each has its own `AGENTS.md`.                                                                                     |
| `templates/`                       | What the generator copies. Keep in sync with the contract.                                                                            |
| `tools/new-bot/`                   | The generator.                                                                                                                        |
| `tools/dev-stack/`                 | `pnpm dev:stack`: real control plane and bots with fake Docker and an in-memory store. No Docker or Postgres needed.                  |
| `deploy/`                          | `compose.yaml`, Caddyfile, `deploy.sh`, env templates, `test/e2e.sh`. What the pipeline copies to the VM.                             |
| `infra/`                           | Terraform. `bootstrap/` is applied by hand once; `main/` is applied by `infra.yml` behind approval.                                   |

## Rules that the code will not tell you

1. The contract is the protocol in `platform/protocol`, not the TypeScript SDK. Changing the SDK alone does not change the contract. Protocol changes follow `docs/playbooks/change-protocol.md` and get a decision log entry.
2. Bots read environment variables only for secrets and platform wiring. Anything that should change at runtime is configuration, declared in the manifest schema and read through the SDK accessor.
3. The dashboard renders config forms from each bot's JSON Schema. If a bot needs UI, it declares schema. Do not add bot-specific components to the dashboard.
4. Slash commands register per guild, never globally.
5. The platform never deletes bot data. Removing a bot is a manual, documented operation.
6. Observability is health endpoints, JSON logs on stdout and Discord webhook alerts. Do not add metrics or external logging without closing the relevant open decision.
7. Both SDKs must pass the same contract tests. A feature in one SDK is incomplete until it is in the other or recorded as a gap in `docs/10-open-decisions.md`.
8. Every bot folder has `AGENTS.md` with real content and `CLAUDE.md` containing only `@AGENTS.md`.
9. Deploys happen only through `ci.yml` on `main`. The VM has no git checkout; never add steps that build or edit code on it. Infrastructure changes go through `infra/main` and a pull request; `infra/bootstrap` is never applied from CI.
10. Secrets never enter git. TruffleHog runs on pre-commit and in CI. On a verified finding, revoke at the provider first, then remove from code.
11. Before declaring bot work done, run `pnpm contract-test bots/<id>` and read `docs/02-bot-contract.md` section 3 once more.
12. Bots are configured and managed only in the Control Center. Slash commands are for the members who use a bot: no admin-only or operator commands, and no command that shows or changes settings. An operator action such as a reset or a correction is a config field (D-42, `docs/03-config-model.md`).

## Conventions

- TypeScript strict, ESM, Node 26 (engines `>=24`), pnpm workspaces, ESLint + Prettier, Vitest.
- Conventional commits with the package as scope: `feat(sdk-ts): ...`, `fix(control-plane): ...`, `feat(bot/hello): ...`.
- Third-party GitHub Actions pinned to full commit SHAs with a version comment.
- Path-scoped rules live in `.claude/rules/`. Codex: read them too; the frontmatter lists the paths each applies to.

## Commands

Run from the repository root. Node 26 (`.node-version`) and pnpm 12 (`npm i -g pnpm`).

```sh
pnpm install                 # all workspace packages
pnpm check                   # lint + format:check + build + typecheck + test, what CI runs
pnpm lint                    # eslint, zero warnings allowed
pnpm format                  # prettier --write
pnpm typecheck               # tsc --noEmit in every package and in bots/tsconfig.tests.json; run pnpm build first on a fresh clone, bots resolve the SDK's dist/ types
pnpm test                    # vitest run across all packages
pnpm test:watch
pnpm build                   # tsc per package into dist/
pnpm contract-test bots/<id> # builds the image, runs the ten checks; the database check needs --postgres-admin-url (or CONTRACT_TEST_POSTGRES_ADMIN_URL), else it skips; --local runs without Docker and skips the non-root check
pnpm generate                # regenerate protocol types and every bot's config type
pnpm generate:check          # same, then fail if anything changed (CI runs this)
deploy/test/e2e.sh           # compose up from source, provision hello, drive the API and Caddy; needs Docker
pnpm dev:stack               # control plane + hello + platform-bot + demo-tracker on :8080, no Docker; open /dev/login
pnpm --filter @platform/dashboard dev   # Vite on :5173 proxying to the dev stack
pnpm --filter @platform/dashboard e2e   # Playwright browser flow against the dev stack (CI runs it)
pnpm new-bot <id>            # create a TypeScript bot and wire it into Compose
pre-commit install           # TruffleHog on staged changes (needs pre-commit from pip or your distro)
terraform fmt -recursive infra
terraform -chdir=infra/main init -backend=false && terraform -chdir=infra/main validate
tflint --config "$PWD/.tflint.hcl" --chdir infra/main
```

See the [bot development playbooks](docs/playbooks/README.md) for scaffolding, configuration fields, commands, migrations and protocol changes.

Workspace packages: `platform/protocol` (files only), `platform/control-plane`, `platform/dashboard` (React + Vite; its README is the UI spec), `platform/contract-tests`, `sdks/typescript`, `sdks/render`, `tools/new-bot`, `templates/bot-typescript`, `bots/*`. Each code package has `src/index.ts`, colocated `*.test.ts`, its own `tsconfig.json` extending `tsconfig.base.json`, and a `vitest.config.ts` picked up by the root `projects` list.

TypeScript is pinned to the 6.0 line because typescript-eslint does not yet accept 7.x. Lift the pin when `pnpm peers check` is clean on 7.
