# AGENTS.md: pago

Bot-specific guidance for coding assistants. The platform-wide rules are in the root `AGENTS.md` and `docs/02-bot-contract.md`; this file covers only what is particular to `pago`.

## What it does

A daily check-in counter for a Counter-Strike aim training routine among friends. A member sends `/pago` ("paid", as in "treino pago") after training. The first `/pago` of the day adds one point; the reply is public and always carries an embed ranking every member of the server by total check-ins. A second `/pago` on the same day replies, also publicly, that it does not count, followed by the same ranking. All member-facing text is Brazilian Portuguese.

## Commands and configuration

| Command | Who      | What                                                         |
| ------- | -------- | ------------------------------------------------------------ |
| `/pago` | Everyone | Records today's check-in if there is none, shows the ranking |

| Field      | Scope | Default             | What                                                                                                          |
| ---------- | ----- | ------------------- | ------------------------------------------------------------------------------------------------------------- |
| `timezone` | guild | `America/Sao_Paulo` | Timezone whose midnight starts a new day. An `enum`, so the dashboard renders a select and cannot store junk. |

No bot-specific secrets. `DATABASE_URL` comes from provisioning. On the VM, `DISCORD_TOKEN` and `DISCORD_APPLICATION_ID` come from the GitHub settings `PAGO_DISCORD_TOKEN` (secret) and `PAGO_DISCORD_APPLICATION_ID` (variable); `pago` is listed in `MANAGED_BOTS` in `deploy/discord_env.py` and `managed_bots` in `deploy/deploy.sh`.

## Data

One table in `bot_pago`, from `migrations/0001_checkins.sql`:

`checkins (guild_id text, user_id text, day date, created_at timestamptz)`, primary key `(guild_id, user_id, day)`.

It is an insert-only log: one row per counted check-in. Totals are `count(*)` per member, never a stored counter, so there is no read-modify-write state and no `updated_at`. Member names are not stored; the embed renders `<@user_id>` mentions.

## Files

| Path                             | What                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `bot.manifest.json`              | Identity, the Guilds intent, `configSchema` with `timezone`.                          |
| `src/index.ts`                   | `defineBot(...)`: the command, guards, defer, and turning the result into an embed.   |
| `src/pago.ts`                    | `runPago`: record the attempt, load the ranking, build the reply. No Discord imports. |
| `src/ranking.ts`                 | Pure: local day key, tie-aware positions, Portuguese texts.                           |
| `src/store.ts`                   | The two SQL statements behind `CheckinStore`.                                         |
| `src/config.generated.ts`        | Generated from the manifest by `pnpm generate`. Never edit by hand.                   |
| `migrations/`                    | `0001_checkins.sql`. Add changes as a new numbered file; never edit a shipped one.    |
| `test/ranking.test.ts`           | Day keys for every manifest timezone, positions, embed and reply texts.               |
| `test/pago.test.ts`              | `runPago` against an in-memory store: first, repeat, next day, guild isolation.       |
| `test/store.integration.test.ts` | Runs the real migration and store against Postgres when `TEST_DATABASE_URL` is set.   |
| `Dockerfile`                     | Multi-stage, built from the repository root, non-root, labelled `platform.bot.id`.    |

## Invariants

1. "Once per day" is enforced by the primary key, not by handler code. `recordCheckin` is a single `insert ... on conflict do nothing returning`; keep it one statement so two racing `/pago` from the same member cannot both count. Do not replace it with a select followed by an insert.
2. `day` is computed in the bot from the guild's `timezone` (`dayKey`) and the instant the member sent the command (`interaction.createdAt`), not from `new Date()` after the defer and not with `now()` in SQL. Read `timezone` through `ctx.config.forGuild(guildId)` on every interaction; never cache it.
3. Changing a guild's `timezone` shifts where the day boundary falls for future check-ins only. Stored rows keep the day they were recorded under, so a member can gain or lose at most one check-in around the switch. That is accepted; do not rewrite history to compensate.
4. Ties share a position (1, 1, 3). The store orders tied members by who reached the total first (`max(created_at)`), then `user_id`, so the order is stable between calls.
5. Replies set `allowedMentions: { parse: [] }`. The ranking names people without pinging them.
6. The handler defers before touching the database. Keep the guard replies (no guild, no database) before the defer so they can stay ephemeral.
7. The embed shows at most `MAX_RANKING_LINES` members and then a count of the rest, which keeps the description under Discord's 4096 characters.
8. Check-ins are never deleted by the bot. Resetting a ranking is a manual operation on `bot_pago.checkins`.
9. After editing `configSchema`, run `pnpm --filter @platform/bot-pago generate` and commit `src/config.generated.ts`. CI fails if it is stale. A zone added to the `timezone` enum is covered by `test/ranking.test.ts` automatically.
10. Before declaring work done: `pnpm contract-test bots/pago --postgres-admin-url "$TEST_POSTGRES_ADMIN_URL"` against a disposable Postgres. Without the URL the database check is skipped, and this bot has a table.
