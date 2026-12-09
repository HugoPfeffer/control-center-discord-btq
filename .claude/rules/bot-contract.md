---
paths:
  - 'bots/**'
  - 'templates/**'
  - 'sdks/**'
---

# Bot contract

Full text: `docs/02-bot-contract.md`. The rules the contract tests cannot check, in imperative form:

1. Read configuration only through the SDK accessor. Never from env, files or your own tables.
2. Read env only for secrets and platform wiring (`DISCORD_TOKEN`, `DATABASE_URL`, `PLATFORM_URL`, `PLATFORM_BOT_TOKEN`, `BOT_ID`, `LOG_LEVEL`).
3. Apply config changes without reconnecting to the gateway. Mark fields that truly need a restart with `x-restartRequired`.
4. Register slash commands per guild, never globally. Commands are for members: add no admin-only or operator command, and no command that shows or changes settings. What an operator does to a bot (a setting, a reset, a correction) is a config field edited in the Control Center.
5. Key per-guild data by `guild_id` from the first migration. Use `updated_at` as an optimistic lock on read-modify-write rows.
6. Write only to your own schema. Run your own migrations at startup from `migrations/NNNN_description.sql`.
7. Scheduled jobs are idempotent and tolerate skipped runs.
8. Log JSON lines to stdout with `ts`, `level`, `msg`, `botId`. Never log tokens, message content or full interaction payloads. Write nothing to disk.
9. Crash on unrecoverable errors. Exit 0 within 10 s of `SIGTERM` or `POST /v1/shutdown`.
10. Keep `AGENTS.md` current and `CLAUDE.md` equal to `@AGENTS.md`.

Before declaring bot work done: `pnpm contract-test bots/<id>`.
