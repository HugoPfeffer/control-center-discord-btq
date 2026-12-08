# AGENTS.md: pago

Bot-specific guidance for coding assistants. The platform-wide rules are in the root `AGENTS.md` and `docs/02-bot-contract.md`; this file covers only what is particular to `pago`.

## What it does

A daily check-in counter for a Counter-Strike aim training routine among friends. A member sends `/pago` ("paid", as in "treino pago") after training. The first `/pago` of the day adds points; the reply is public and always carries an embed ranking every member of the server by total. A second `/pago` on the same day replies, also publicly, that it does not count, followed by the same ranking. All member-facing text is Brazilian Portuguese.

The operator shapes each server from the dashboard: when the day turns over, what a check-in is worth, and how the embed and the two messages read. Administrators manage the data from Discord with `/pago-admin`: start a new season, adjust a member's points, undo a check-in, delete seasons.

## Commands

| Command                      | Who            | Reply   | What                                                                                              |
| ---------------------------- | -------------- | ------- | ------------------------------------------------------------------------------------------------- |
| `/pago`                      | Everyone       | Public  | Records today's check-in if there is none, shows the ranking of the current season.               |
| `/pago-admin nova-temporada` | Administrators | Public  | Starts the next season. The ranking restarts from zero, today counts again, nothing is deleted.   |
| `/pago-admin temporadas`     | Administrators | Private | Lists the seasons with their start, participants, check-ins and adjustments.                      |
| `/pago-admin ajustar`        | Administrators | Public  | `membro`, `pontos` (-1000 to 1000, not 0), optional `motivo`. Adds a row to `adjustments`.        |
| `/pago-admin desfazer`       | Administrators | Public  | `membro`. Deletes that member's check-in for the current day, so their next `/pago` counts again. |
| `/pago-admin apagar`         | Administrators | Public  | `alvo` (`atual` or `anteriores`), `confirmar` must be `APAGAR`. Deletes rows for good.            |

`/pago-admin` is gated with `setDefaultMemberPermissions(Administrator)` on the command, not in handler code. A refused command (zero points, wrong confirmation word) answers privately and touches nothing.

## Configuration

Every field is guild-scoped: the global value is the default and each server may override it.

| Field                | Default                                     | What                                                                                    |
| -------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------- |
| `timezone`           | `America/Sao_Paulo`                         | Timezone the day is counted in. An `enum`, so the dashboard renders a select.           |
| `dayStartHour`       | `0`                                         | Local hour (0 to 23) at which a new `/pago` day starts.                                 |
| `pointsPerCheckin`   | `1`                                         | Points a counted `/pago` is worth (1 to 100). Stored on the check-in when it is made.   |
| `rankingSize`        | `25`                                        | Members listed before "and N more" (1 to 25).                                           |
| `embedTitle`         | `🏆 Ranking de treinos`                     | Embed title. `{season}` is the season number.                                           |
| `embedColor`         | `#2ecc71`                                   | Embed colour, `#rrggbb`, rendered as a colour picker.                                   |
| `embedFooter`        | `Só um /pago por dia conta para o ranking.` | Embed footer, `{season}` allowed. Empty means no footer.                                |
| `emptyRankingText`   | `Ninguém pagou o treino ainda.`             | Embed text while the current season has no points.                                      |
| `showMedals`         | `true`                                      | 🥇 🥈 🥉 for the first three positions; numbers when off.                               |
| `pointLabelSingular` | `treino`                                    | Word after a total of exactly one.                                                      |
| `pointLabelPlural`   | `treinos`                                   | Word after any other total.                                                             |
| `countedMessage`     | `✅ Treino pago, {user}! …`                 | Message above the embed when a `/pago` counts. `{user}`, `{total}`, `{season}`.         |
| `repeatMessage`      | `⚠️ {user}, você já usou …`                 | Message above the embed when the member already checked in that day. Same placeholders. |

The defaults reproduce exactly what the bot said before these fields existed; `test/ranking.test.ts` pins that.

No bot-specific secrets. `DATABASE_URL` comes from provisioning. On the VM, `DISCORD_TOKEN` and `DISCORD_APPLICATION_ID` come from the GitHub settings `PAGO_DISCORD_TOKEN` (secret) and `PAGO_DISCORD_APPLICATION_ID` (variable); `pago` is listed in `MANAGED_BOTS` in `deploy/discord_env.py` and `managed_bots` in `deploy/deploy.sh`.

## Data

Three tables in `bot_pago`, from `migrations/0001_checkins.sql` and `0002_seasons_and_adjustments.sql`:

- `checkins (guild_id, season, user_id, day date, points, created_at)`, primary key `(guild_id, season, user_id, day)`. One row per counted check-in.
- `adjustments (id, guild_id, season, user_id, points, reason, created_by, created_at)`. One row per `/pago-admin ajustar`; `points` is never zero.
- `seasons (guild_id, season, started_by, started_at)`, primary key `(guild_id, season)`. Season 1 is implicit: a guild has rows here only from its second season on, and its current season is `coalesce(max(season), 1)`.

Rows are inserted and deleted, never updated, so there is no read-modify-write state and no `updated_at`. A member's total is `sum(points)` over their check-ins and adjustments in the current season, never a stored counter. Member names are not stored; replies render `<@user_id>` mentions.

## Files

| Path                             | What                                                                                           |
| -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `bot.manifest.json`              | Identity, the Guilds intent, `configSchema`.                                                   |
| `src/index.ts`                   | `defineBot(...)`: guards, defer, reading options, turning results into replies.                |
| `src/commands.ts`                | The two slash command definitions, apart from `index.ts` so a test can build them.             |
| `src/pago.ts`                    | `runPago`: record the attempt, load the ranking, build the reply. No Discord imports.          |
| `src/admin.ts`                   | `rejectAdmin`, `isPrivate`, `runAdmin`: everything `/pago-admin` does. No Discord imports.     |
| `src/ranking.ts`                 | Pure: day key, tie-aware positions, labels, templates, the embed.                              |
| `src/store.ts`                   | Every SQL statement, behind `CheckinStore`.                                                    |
| `src/config.generated.ts`        | Generated from the manifest by `pnpm generate`. Never edit by hand.                            |
| `migrations/`                    | Numbered SQL files. Add changes as a new file; never edit a shipped one.                       |
| `test/helpers.ts`                | The manifest's defaults through the SDK's `ConfigStore`, and an in-memory `CheckinStore`.      |
| `test/ranking.test.ts`           | Day keys (every manifest timezone, day start hour, DST), positions, embed and reply texts.     |
| `test/pago.test.ts`              | `runPago` on defaults and with settings changed; a live edit and a guild override via the SDK. |
| `test/admin.test.ts`             | Every `/pago-admin` subcommand against the in-memory store, and the command definitions.       |
| `test/store.integration.test.ts` | The real migrations and store against Postgres when `TEST_DATABASE_URL` is set.                |
| `Dockerfile`                     | Multi-stage, built from the repository root, non-root, labelled `platform.bot.id`.             |

## Invariants

1. "Once per day" is enforced by the primary key, not by handler code. `recordCheckin` is a single `insert ... on conflict do nothing returning`; keep it one statement so two racing `/pago` from the same member cannot both count. Do not replace it with a select followed by an insert.
2. `day` is computed in the bot (`dayKey`) from the guild's `timezone` and `dayStartHour` and the instant the member sent the command (`interaction.createdAt`), not from `new Date()` after the defer and not with `now()` in SQL. `dayKey` compares the local wall-clock hour with `dayStartHour`; do not replace that with subtracting hours from the instant, which is off by an hour around a DST change.
3. Read configuration through `ctx.config.forGuild(guildId)` on every interaction; never cache it. Changing `timezone` or `dayStartHour` moves the day boundary for future check-ins only, so a member can gain or lose at most one check-in around the switch. That is accepted; do not rewrite history to compensate.
4. `pointsPerCheckin` is written into `checkins.points` when the check-in is made. Changing it never re-prices earlier check-ins.
5. A reset is a new season, not a delete. `/pago-admin nova-temporada` inserts into `seasons`; every read and write uses the current season. The bot has no command to take back a season started by mistake. Doing it by hand means deleting that season's rows from `checkins` and `adjustments` first and its `seasons` row last: season numbers are `max + 1`, so a row left behind would reappear in the ranking when that number is used again.
6. The bot deletes rows in exactly two places, both an administrator's explicit command: `desfazer` removes one check-in, `apagar` removes whole seasons after the confirmation word. `apagar anteriores` also removes the earlier seasons' rows from `seasons` and keeps the current one, which is what makes it current. `apagar` runs in one transaction. Nothing else deletes, and nothing is ever updated.
7. An adjustment is a new row, also when it corrects an earlier one. Never edit or delete an adjustment to "fix" it.
8. The ranking hides a member whose adjustments sum to zero and who has no check-in in the season; a member who checked in stays listed at any total, including zero or below.
9. Ties share a position (1, 1, 3). The store orders tied members by who reached the total first (`max(created_at)` over check-ins and adjustments), then `user_id`, so the order is stable between calls.
10. Replies set `allowedMentions: { parse: [] }`. The ranking and the admin announcements name people without pinging them, and operator-written templates cannot ping either.
11. Handlers defer before touching the database. Guard replies (no guild, no database, a refused admin command) come before the defer so they can be ephemeral; whether an admin answer is private is decided by `isPrivate` before the defer, not by the outcome.
12. The embed never lists more than `MAX_RANKING_LINES` members, whatever `rankingSize` says, and `/pago-admin temporadas` never lists more than `MAX_SEASON_LINES` seasons. Both keep a reply inside Discord's limits. The manifest's maximum for `rankingSize` equals `MAX_RANKING_LINES`; a test fails if they drift.
13. `{user}`, `{total}` and `{season}` are the only placeholders. Unknown ones are left as written rather than failing, because the text is the operator's. `fillTemplate` looks names up with `Object.hasOwn`, so `{constructor}` and the like stay text too. The manifest's `maxLength` values are what keep a filled title, footer and message inside Discord's limits; `test/ranking.test.ts` builds the worst case, so raise a limit only with that test in view.
14. The reason of an adjustment is free text. It is stored and shown, and never logged.
15. After editing `configSchema`, run `pnpm --filter @platform/bot-pago generate` and commit `src/config.generated.ts`, then update the dashboard snapshot (`pnpm exec vitest run platform/dashboard/src/schema-form/all-manifests.test.tsx -u`). CI fails if either is stale. A zone added to the `timezone` enum is covered by `test/ranking.test.ts` automatically.
16. Before declaring work done: `pnpm contract-test bots/pago --postgres-admin-url "$TEST_POSTGRES_ADMIN_URL"` against a disposable Postgres. Without the URL the database check is skipped, and this bot has tables.
17. Each statement finds the current season itself, so a `/pago` or an adjustment sent in the same instant as `nova-temporada` can land in the season that just closed while the reply shows the new one. Nothing is lost (the member's next `/pago` that day counts in the new season) and it needs two people acting within milliseconds. Accepted; do not add locking for it.
18. `readAdminCommand` in `src/index.ts` returns null for a subcommand or delete target it does not know, and the handler then refuses. Never give it a default that deletes.
19. `src/index.ts` has no unit tests: it is the glue between Discord and the tested modules. Keep logic out of it.
