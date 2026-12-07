# AGENTS.md: hello

Bot-specific guidance for coding assistants. The platform-wide rules are in the root `AGENTS.md` and `docs/02-bot-contract.md`; this file covers only what is particular to `hello`.

## What it does

One slash command, `/hello`, replying with the guild's configured greeting and the caller's display name. No database, no scheduled jobs, no privileged intents.

## Why it exists

It is the reference bot: the contract tests, the CI image build and the deploy pipeline run against it, and `templates/bot-typescript` is extracted from it in M5. Keep it minimal. A feature that is not needed to demonstrate the contract does not belong here.

## Files

| Path                      | What                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `bot.manifest.json`       | Identity, intents, `configSchema` with the one `greeting` field.                   |
| `src/index.ts`            | `defineBot(...)`: the command builder and its handler. Nothing else.               |
| `src/greet.ts`            | The pure formatting function, unit tested in `test/`.                              |
| `src/config.generated.ts` | Generated from the manifest by `pnpm generate`. Never edit by hand.                |
| `migrations/`             | Empty on purpose. See its README before adding a table.                            |
| `Dockerfile`              | Multi-stage, built from the repository root, non-root, labelled `platform.bot.id`. |

## Invariants

1. Read `greeting` only through `ctx.config.forGuild(interaction.guildId)`. Never cache it in module state; the dashboard changes it at runtime.
2. After editing `configSchema`, run `pnpm --filter @platform/bot-hello generate` and commit `src/config.generated.ts`. CI fails if it is stale.
3. Do not add a `DATABASE_URL` dependency unless the bot really stores something. If it does, the first migration keys rows by `guild_id`.
4. Before declaring work done: `pnpm contract-test bots/hello`.
