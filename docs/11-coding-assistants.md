# Coding assistants

Last updated 2026-12-09. Future bots will be written partly by coding assistants: Claude Code, Codex and whatever comes next. This document says how the repository teaches them the platform, so an assistant-written bot drifts no more than a human-written one.

## Single source: `AGENTS.md`

- Codex reads `AGENTS.md`. Claude Code reads `CLAUDE.md`. Both files exist at the repository root and in every bot folder.
- `AGENTS.md` holds all content. `CLAUDE.md` contains exactly one line, `@AGENTS.md`, which Claude Code expands as an import. The contract test fails any `CLAUDE.md` that contains anything else.
- Root `AGENTS.md` covers the platform: what it is, where the contract lives, the commands, the rules that are not obvious from the code. It links to the docs rather than repeating them.
- Bot `AGENTS.md` covers that bot only: what it does, its config fields, its tables, the one or two invariants an assistant would otherwise break. The template ships a skeleton with headings and a checklist to fill in.

## Playbooks and skills

Step-by-step procedures live as plain Markdown in `docs/playbooks/`, so every assistant and every human can read them. Claude Code skills in `.claude/skills/<name>/SKILL.md` are thin wrappers: a trigger description and a pointer to the playbook. Codex reaches the same playbooks through links in `AGENTS.md`.

| Playbook              | Skill              | Covers                                                                                                                                                                                                                                                                                        |
| --------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new-bot.md`          | `new-bot`          | Run the generator, create the Discord application, fill the env file, start it, verify in the dashboard, fill in the bot's `AGENTS.md`.                                                                                                                                                       |
| `add-config-field.md` | `add-config-field` | Add a property to the manifest schema with `x-scope`, a default and `x-ui`; regenerate types; read it through the accessor; derive command choices inside `commands(config)` (the SDK re-registers on change); use `onConfigChange` only for other bot-specific work; run the contract tests. |
| `add-command.md`      | `add-command`      | Declare a members' slash command in the SDK's builder, handle it, test it, confirm per-guild registration. Operator actions are config fields.                                                                                                                                                |
| `add-migration.md`    | `add-migration`    | Create `NNNN_description.sql` in the bot's migrations folder, keep `guild_id` in keys, add `updated_at` for read-modify-write rows, run locally.                                                                                                                                              |
| `change-protocol.md`  | none               | How to change `platform/protocol`: bump `contractVersion`, update both SDKs and the contract tests in one PR, append to the decision log. Deliberately not a skill. It should be rare and considered.                                                                                         |

## Subagents

`.claude/agents/contract-reviewer.md`: a read-only reviewer that is given a bot folder and checks it against [02-bot-contract.md](02-bot-contract.md) section by section, with special attention to the behavioural rules the contract tests cannot cover: config read only through the accessor, nothing written to disk, no message content logged, guild-keyed data, idempotent scheduled jobs. Invoked by the `new-bot` playbook's last step and available on demand.

## Rules

`.claude/rules/*.md` are path-scoped and auto-loaded by Claude Code; `AGENTS.md` lists them so Codex sees them too. Carried over from the previous repository:

- `no-secrets-in-code.md`: secret handling, applies to config and source file paths.
- `github-actions-security.md`, `secret-scanning-workflow.md`, `trufflehog-config.md`, `pre-commit-trufflehog.md`: workflow pinning and scanning.

New for this repository:

- `bot-contract.md`, scoped to `bots/**` and `templates/**`: the ten behavioural rules from the contract in imperative form, and the instruction to run `pnpm contract-test <bot>` before declaring work done.
- `protocol-changes.md`, scoped to `platform/protocol/**`: do not edit without reading `change-protocol.md`.
- `infra.md`, scoped to `infra/**` and `deploy/**`: never apply `infra/bootstrap` from CI, never add cloud keys to GitHub secrets, never give the VM a git checkout, keep deletion protection on the VM, and run `terraform fmt` and `tflint` before pushing.

## What assistants must be told that code does not say

These go in the root `AGENTS.md` because no amount of reading the code surfaces them:

1. The contract is the protocol in `platform/protocol`, not the TypeScript SDK. Changing the SDK alone is not changing the contract.
2. Bots never read env for behaviour, only for secrets. If a value needs to change at runtime it is config.
3. The dashboard has no bot-specific code and never will. If a bot needs UI, it declares schema.
4. Commands register per guild. Do not add global registration.
5. The platform never deletes bot data. Removal is manual and documented.
6. Alerts, logs and health are the observability surface. Do not add metrics libraries without an open decision being closed.
7. Both SDKs must pass the same contract tests. A feature added to one SDK is incomplete until it is in the other or recorded as a gap in `docs/10-open-decisions.md`.
