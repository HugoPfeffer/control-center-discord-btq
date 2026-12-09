# AGENTS.md: platform-bot

Bot-specific guidance for coding assistants. The platform-wide rules are in the root `AGENTS.md` and `docs/02-bot-contract.md`; this file covers only what is particular to `platform-bot`.

## What it does

One slash command, `/help`, answering privately (ephemerally) with the guild's help text and the dashboard address. Both are configuration: `dashboardUrl` is global and nullable, `helpText` is guild-scoped. No database, no scheduled jobs, no privileged intents.

## Why it exists

D-19: it is the first bot built on the contract, so it dogfoods the protocol from the first commit, and it keeps Discord gateway code out of the control plane. Its Discord application is also the OAuth2 application for dashboard login (`docs/05-dashboard.md`, "Access"). Its client id and client secret therefore live in the platform env file, not in its own env file. Locally they are filled in `env/platform.env` by hand, and token and application id go in `env/platform-bot.env`. On the VM, CI streams all four values from GitHub settings through `deploy/discord_env.py`, which writes `platform.discord.env` and `platform-bot.discord.env`. Those files override the hand-edited ones at each deploy.

## Files

| Path                      | What                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `bot.manifest.json`       | Identity, intents, `configSchema` with `dashboardUrl` (global) and `helpText` (guild). |
| `src/index.ts`            | `defineBot(...)`: the `/help` command, its handler, and `bot.start()`. Nothing else.   |
| `src/help.ts`             | The pure `buildHelpMessage` function and `MAX_MESSAGE_LENGTH`, unit tested in `test/`. |
| `src/config.generated.ts` | Generated from the manifest by `pnpm generate`. Never edit by hand.                    |
| `migrations/`             | Empty on purpose. See its README and D-40 before adding a table.                       |
| `Dockerfile`              | Multi-stage, built from the repository root, non-root, labelled `platform.bot.id`.     |

## Invariants

1. The dashboard address and the help text come only from configuration, read through `ctx.config.forGuild(interaction.guildId)`. Never from environment variables and never from constants. The dashboard changes them at runtime.
2. `/help` always replies ephemerally (`MessageFlags.Ephemeral`).
3. The reply must stay within Discord's 2000 character limit. `buildHelpMessage` enforces it by truncating the help text, never the dashboard line. Keep that function pure and tested.
4. After editing `configSchema`, run `pnpm --filter @platform/bot-platform-bot generate` and commit `src/config.generated.ts`. CI fails if it is stale.
5. No tables. The bot has nothing to store; see D-40 before adding one.
6. Before declaring work done: `pnpm contract-test bots/platform-bot`.
