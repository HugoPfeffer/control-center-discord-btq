# Repository layout

Last updated 2026-12-09. One monorepo on GitHub.

```
.
├── AGENTS.md                      # single source of truth for coding assistants
├── CLAUDE.md                      # @AGENTS.md
├── README.md                      # points at docs/
├── docs/                          # these documents, plus playbooks/
│   └── playbooks/                 # step-by-step guides that skills wrap
├── .claude/
│   ├── rules/                     # path-scoped rules (secrets, workflows)
│   ├── skills/                    # new-bot, add-config-field, add-command, add-migration
│   └── agents/                    # contract-reviewer
├── .github/workflows/             # ci.yml, infra.yml, trufflehog.yml, all actions SHA-pinned
├── platform/
│   ├── protocol/                  # THE contract: bot.openapi.yaml, control-plane.openapi.yaml, manifest.schema.json, config-schema.rules.json
│   ├── control-plane/             # TypeScript service
│   ├── dashboard/                 # React + Vite SPA
│   └── contract-tests/            # runs against any bot image
├── sdks/
│   ├── typescript/                # @platform/sdk
│   ├── render/                    # @platform/render, shared image renderer (D-54)
│   └── python/                    # stage 2
├── bots/
│   ├── platform-bot/
│   ├── hello/
│   ├── pago/                      # daily training check-in and ranking
│   └── bebu/                      # voice and message activity, leaderboard and profile images (docs/17-bebu-plan.md)
├── templates/
│   ├── bot-typescript/
│   └── bot-python/                # stage 2
├── tools/
│   ├── new-bot/                   # the generator
│   └── dev-stack/                 # real control plane + real bots, fake Docker, in-memory store; for UI work and Playwright
├── deploy/
│   ├── compose.yaml               # image references, what the VM runs
│   ├── compose.dev.yaml           # override with build contexts for local runs
│   ├── Caddyfile
│   ├── routes.caddy               # Caddy routes, included by Caddyfile
│   ├── deploy.sh                  # pull, up, smoke test, rollback; runs on the VM
│   ├── smoke.py, discord_env.py   # on-VM smoke check; Discord settings writer
│   ├── test/                      # tests: release.sh and e2e.sh, Python unittest, ops-config vitest
│   ├── env.example/
│   └── postgres/init/
└── infra/
    ├── bootstrap/                 # state bucket, WIF, CI service accounts; applied by hand once
    └── main/                      # VM, network, DNS; applied by infra.yml
```

`platform/protocol` is the only folder both SDKs depend on. It contains no code, only OpenAPI and JSON Schema files, and both SDKs generate their types from it. Changing the protocol means changing this folder, both SDKs and the contract tests in one pull request.

## Tooling

| Concern                                | Choice                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package manager, TS                    | pnpm workspaces. Workspace packages: `platform/*`, `sdks/typescript`, `sdks/render`, `bots/*` with a TS manifest, `templates/bot-typescript`, `tools/*`.                                                                                                                                                                               |
| TypeScript                             | Strict mode, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, ESM only, Node 26 (`.node-version`), engines `>=24`. TypeScript pinned to 6.0.x until typescript-eslint supports 7.                                                                                                                                             |
| Lint and format, TS                    | ESLint 10 flat config, typescript-eslint `strictTypeChecked` + `stylisticTypeChecked`, Prettier. `--max-warnings 0`.                                                                                                                                                                                                                   |
| Tests, TS                              | Vitest.                                                                                                                                                                                                                                                                                                                                |
| Python, stage 2                        | uv, ruff, mypy strict, pytest.                                                                                                                                                                                                                                                                                                         |
| Discord library, TS                    | discord.js.                                                                                                                                                                                                                                                                                                                            |
| HTTP server, control plane and SDK     | Fastify. Small, typed, fast enough.                                                                                                                                                                                                                                                                                                    |
| Database access, control plane and SDK | `postgres` (porsager) with hand-written SQL. No ORM. Bots may choose their own query layer on top of the SDK's connection.                                                                                                                                                                                                             |
| Protocol and config types, TS          | `openapi-typescript` generates wire types from `bot.openapi.yaml` into `sdks/typescript/src/generated/`; `platform-sdk generate-config` generates each bot's config type from its manifest. Both committed, both drift-checked by `pnpm generate:check` (D-35, clarified by D-47: `control-plane.openapi.yaml` is not generated from). |
| Schema validation                      | Ajv with 2020-12 support, in the control plane and the TS SDK. Python SDK will use `jsonschema`.                                                                                                                                                                                                                                       |
| Task runner                            | pnpm scripts at the root: `check`, `lint`, `format`, `typecheck`, `test`, `build`, `contract-test`, `new-bot`.                                                                                                                                                                                                                         |
| Infrastructure                         | Terraform with pinned provider versions and a committed lock file, `tflint` with the GCP ruleset.                                                                                                                                                                                                                                      |
| Commits                                | Conventional commits. Scope is the package: `feat(sdk-ts): ...`, `fix(control-plane): ...`, `feat(bot/hello): ...`.                                                                                                                                                                                                                    |

## CI and deploy

`ci.yml` on every push and pull request runs these jobs:

1. `check`: install, lint, format check, build, typecheck, then `pnpm test` for every workspace package. The dashboard schema snapshot test over every bot manifest runs here.
2. `images`: builds every image under `bots/` and `platform/`, runs `contract-tests` against each bot image with a throwaway Postgres service container, and generates a bot from the template (`pnpm new-bot`) and contract-tests it the same way.
3. `e2e`: `deploy/test/e2e.sh`, the Compose flow from source with Docker and Postgres.
4. `browser`: builds the dashboard and runs its Playwright flow against the dev stack.
5. `release-test`: the release archives are loaded and the VM deploy script is run against a disposable Compose project. See [13-deploy-pipeline.md](13-deploy-pipeline.md).

On `main` only, after all five are green: `publish` pushes the images to GitHub Container Registry and `deploy` runs `deploy.sh` on the VM over IAP SSH, with smoke test and automatic rollback.

`infra.yml` on changes under `infra/` (both modules): `terraform fmt -check`, `validate`, `tflint`, `plan` on pull requests against `infra/main`; `apply` on `main` behind the `production` environment approval; `verify` after apply. See [12-infrastructure.md](12-infrastructure.md).

A failure anywhere blocks merge to `main`. GitHub authenticates to GCP through Workload Identity Federation; there are no cloud keys in repository secrets. All third-party actions pinned to full commit SHAs with a version comment, kept current by Dependabot, as in the previous repository.

## Branching

`main` is deployable. Work happens on short-lived branches and merges by pull request so CI runs. For a one-person repository this is light ceremony, but it is what makes the contract tests a gate rather than a suggestion.
