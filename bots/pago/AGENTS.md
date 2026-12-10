# AGENTS.md: pago

Bot-specific guidance for coding assistants. The platform-wide rules are in the root `AGENTS.md` and `docs/02-bot-contract.md`; this file covers only what is particular to `pago`.

## What it does

A daily check-in counter for a Counter-Strike aim training routine among friends. A member sends `/pago` ("paid", as in "treino pago") after training. The first `/pago` of the day adds points; the reply is public and always carries an embed ranking every member of the server by total. A second `/pago` on the same day replies, also publicly, that it does not count, followed by the same ranking. `/stats` and `/ranking` answer with an image rendered on the spot (Satori, then resvg) from the database and the guild's configuration: the caller's season card and the season's ranking. They read and never write. All member-facing text is Brazilian Portuguese.

Everything the operator does to pago happens in the Control Center, as configuration (root rule 12, D-42): when the day turns over, what a check-in is worth, how the embed and messages read, which season the ranking counts, and corrections to members' points. There is no admin command.

## Commands

| Command    | Who      | Reply                                      | What                                                                                      |
| ---------- | -------- | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `/pago`    | Everyone | Public                                     | Records today's check-in if there is none, shows the ranking of the current season.       |
| `/stats`   | Everyone | Public, or private with `statsEphemeral`   | The caller's season card as a 960 × 416 PNG, with a content line and alt text.            |
| `/ranking` | Everyone | Public, or private with `rankingEphemeral` | The season's ranking as a 960 × H PNG, at most 10 rows, with a content line and alt text. |

No command takes options. `test/pago.test.ts` fails if a command gains a permission gate or options. The design and its decisions are in `docs/14-pago-images-plan.md` and D-49.

## Configuration

Every field is guild-scoped: the global value is the default and each server may override it.

| Field                  | Default                                            | What                                                                                                                                                         |
| ---------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `timezone`             | `America/Sao_Paulo`                                | Timezone the day is counted in. An `enum`, so the dashboard renders a select.                                                                                |
| `dayStartHour`         | `0`                                                | Local hour (0 to 23) at which a new `/pago` day starts.                                                                                                      |
| `pointsPerCheckin`     | `1`                                                | Points a counted `/pago` is worth (1 to 100). Stored on the check-in when it is made.                                                                        |
| `rankingSize`          | `25`                                               | Members listed before "and N more" (1 to 25).                                                                                                                |
| `season`               | `1`                                                | Season the ranking counts and new check-ins are stored under. Raising it is the reset.                                                                       |
| `adjustments`          | `[]`                                               | List of `{ userId, points, season, reason }`, at most 100. Added to check-ins of that season.                                                                |
| `embed`                | See below. The defaults reproduce the 0.3.0 reply. | The embed under every reply: colour, title, link, description with `{ranking}`, author, thumbnail, image, fields, footer, timestamp. Edited with the widget. |
| `emptyRankingText`     | `Ninguém pagou o treino ainda.`                    | Embed text while the current season has no points.                                                                                                           |
| `showMedals`           | `true`                                             | 🥇 🥈 🥉 for the first three positions; numbers when off.                                                                                                    |
| `pointLabelSingular`   | `treino`                                           | Word after a total of exactly one.                                                                                                                           |
| `pointLabelPlural`     | `treinos`                                          | Word after any other total.                                                                                                                                  |
| `countedMessage`       | `✅ Treino pago, {user}! …`                        | Message above the embed when a `/pago` counts. `{user}`, `{total}`, `{season}`.                                                                              |
| `repeatMessage`        | `⚠️ {user}, você já usou …`                        | Message above the embed when the member already checked in that day. Same placeholders.                                                                      |
| `imageTheme`           | `night`                                            | `night` or `day`: the colours of the `/stats` and `/ranking` images.                                                                                         |
| `imageCooldownSeconds` | `10`                                               | Seconds (0 to 300) a member waits between two `/stats`, or two `/ranking`. Keyed `guild:user:command`, in memory.                                            |
| `statsEphemeral`       | `false`                                            | `/stats` replies privately. Read before the defer.                                                                                                           |
| `rankingEphemeral`     | `false`                                            | `/ranking` replies privately. Read before the defer.                                                                                                         |

The defaults reproduce exactly what the bot said before these fields existed; `test/ranking.test.ts` pins that.

`embed` is one guild-scoped object rendered by the dashboard's embed builder (`x-ui.widget: "embed"`, D-43). A guild override replaces the whole value, so the dashboard always sends every key. Rules the bot relies on:

- `{ranking}` is replaced in `description` only, in the same pass as `{season}`, so the ranking text is never templated again. Empty ranking: `emptyRankingText` takes its place.
- Empty keys are omitted from the Discord embed: no title, link, author (when its name is empty), footer (when its text is empty, even with an icon), fields, pictures, or timestamp (unless `timestamp` is on).
- `previewValues` and `previewMessages` in its `x-ui` are sample text for the dashboard preview only; the bot does not read them. `previewValues.ranking` is conditional on `showMedals` (`{ when, true, false }`, D-45) and its count text uses `{pointLabelSingular}` and `{pointLabelPlural}`, so the preview follows the labels. `test/ranking.test.ts` pins both branches to what the code prints for four sample members once the labels are filled from the defaults.
- Every key of `embed`, `author` and `footer` is in the manifest's `required` list. A guild override is validated without defaults, so the schema rejects one that leaves a key out (`test/pago.test.ts`); a global document is filled with the nested defaults first and then checked, and that is pinned too. `ranking.ts` still reads a missing key as empty, a missing colour as the default one and a missing description as `{ranking}`, so a reply goes out whatever the stored document holds.
- A link (`url`, `author.url`, `author.iconUrl`, `thumbnailUrl`, `imageUrl`, `footer.iconUrl`) is sent only if `new URL()` parses it and its protocol is `http:` or `https:`. The manifest pattern `^(https?://\S+)?$` lets through strings such as `https://[`, which Discord refuses; such a link is left out and the rest of the embed is sent (`test/ranking.test.ts`).
- The four image keys (`author.iconUrl`, `thumbnailUrl`, `imageUrl`, `footer.iconUrl`) can be pasted as a URL or uploaded in the Control Center. An upload is stored by the control plane and served at `PUBLIC_URL/media/<sha256>.<ext>`, and that URL is what the field holds (D-48), so the bot code and the manifest do not change for it.

The values of `embedTitle`, `embedColor` and `embedFooter` from 0.3.0 stop applying as soon as 0.4.0 starts, because the control plane leaves undeclared keys out of every push. They leave the stored document at the next save of the configuration (D-43); the operator enters the same values again in `embed`.

No bot-specific secrets. `DATABASE_URL` comes from provisioning. On the VM, `DISCORD_TOKEN` and `DISCORD_APPLICATION_ID` come from the GitHub settings `PAGO_DISCORD_TOKEN` (secret) and `PAGO_DISCORD_APPLICATION_ID` (variable); `pago` is listed in `MANAGED_BOTS` in `deploy/discord_env.py` and `managed_bots` in `deploy/deploy.sh`.

## Data

One table in use in `bot_pago`. Migration `0002_seasons_and_adjustments.sql` also creates `seasons` and `adjustments`, but no code reads or writes them: seasons and adjustments live in configuration, as described above. Do not write to those two tables; they stay because the migration has shipped.

`checkins (guild_id, season, user_id, day date, points, created_at)`, primary key `(guild_id, season, user_id, day)`. One row per counted check-in, inserted and never updated or deleted.

A member's total is `sum(points)` over their check-ins in the configured season, plus the `adjustments` entries for that member and season from configuration. It is never a stored counter, so there is no read-modify-write state and no `updated_at`. Member names are not stored; replies render `<@user_id>` mentions. Images resolve names and avatars from Discord at render time and keep none (avatar bytes sit in an in-memory LRU of 64 for at most an hour).

Migration 0002 also created `seasons` and `adjustments` tables for the `/pago-admin` command of release 0.2.0. Since 0.3.0 nothing reads or writes them; the season and the adjustments come from configuration. They are left in place so nothing recorded with that command is lost. Do not start using them again, and do not drop them without the operator's word.

## Files

| Path                                  | What                                                                                                                                      |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `bot.manifest.json`                   | Identity, the Guilds intent, `configSchema`.                                                                                              |
| `src/index.ts`                        | `defineBot(...)`: guards, defer, turning the result into an embed.                                                                        |
| `src/commands.ts`                     | The slash command definitions, apart from `index.ts` so a test can build them.                                                            |
| `src/pago.ts`                         | `runPago`: record the attempt, load totals, build the reply. No Discord imports.                                                          |
| `src/ranking.ts`                      | Pure: day key, totals plus adjustments, tie-aware positions, labels, templates, the embed.                                                |
| `src/store.ts`                        | The two SQL statements behind `CheckinStore`, and the read-only `ProfileStore` for the images.                                            |
| `src/profile.ts`                      | Pure: day arithmetic, streaks, the rolling week, achievements, standings, the image models.                                               |
| `src/images.ts`                       | `/stats` and `/ranking`: guards, cooldown, visibility, defer, data, identities, render, send, fallbacks.                                  |
| `src/identities.ts`, `src/avatars.ts` | Member and user lookups with timeouts and fallbacks; the avatar fetch and its LRU.                                                        |
| `src/cooldown.ts`, `src/replies.ts`   | The per-member cooldown; pt-BR content lines, alt text, guard and fallback texts.                                                         |
| `src/render/`                         | Element factory, tokens, fonts, glyph filter, primitives and the two canvases; `render.ts` is the only module importing Satori and resvg. |
| `assets/fonts/`                       | Saira Condensed 700 and 800, Barlow 700, with their OFL licences and hashes.                                                              |
| `scripts/glyph-coverage.mjs`          | Writes `src/render/glyphs.generated.ts` from the fonts (`pnpm --filter @platform/bot-pago glyphs`).                                       |
| `scripts/render-samples.mjs`          | Writes the review set of sample PNGs to a folder given on the command line.                                                               |
| `src/config.generated.ts`             | Generated from the manifest by `pnpm generate`. Never edit by hand.                                                                       |
| `migrations/`                         | Numbered SQL files. Add changes as a new file; never edit a shipped one.                                                                  |
| `test/helpers.ts`                     | The manifest's defaults through the SDK's `ConfigStore`, and an in-memory `CheckinStore`.                                                 |
| `test/ranking.test.ts`                | Day keys (every manifest timezone, day start hour, DST), ranking with adjustments, embed, texts.                                          |
| `test/pago.test.ts`                   | `runPago` on defaults and with settings changed; a live edit and a guild override via the SDK.                                            |
| `test/store.integration.test.ts`      | The real migrations and store against Postgres when `TEST_DATABASE_URL` is set.                                                           |
| `Dockerfile`                          | Multi-stage, built from the repository root, non-root, labelled `platform.bot.id`.                                                        |

## Invariants

1. No operator commands. `/pago` is for members; anything an operator needs is a field in `configSchema`. Do not add a command gated on a permission, a command that changes settings, or options that carry settings.
2. "Once per day" is enforced by the primary key, not by handler code. `recordCheckin` is a single `insert ... on conflict do nothing returning`; keep it one statement so two racing `/pago` from the same member cannot both count. Do not replace it with a select followed by an insert.
3. `day` is computed in the bot (`dayKey`) from the guild's `timezone` and `dayStartHour` and the instant the member sent the command (`interaction.createdAt`), not from `new Date()` after the defer and not with `now()` in SQL. `dayKey` compares the local wall-clock hour with `dayStartHour`; do not replace that with subtracting hours from the instant, which is off by an hour around a DST change.
4. Read configuration through `ctx.config.forGuild(guildId)` once per interaction and pass that one object down; never cache it across interactions. Changing `timezone` or `dayStartHour` moves the day boundary for future check-ins only, so a member can gain or lose at most one check-in around the switch. That is accepted; do not rewrite history to compensate.
5. `pointsPerCheckin` is written into `checkins.points` when the check-in is made. Changing it never re-prices earlier check-ins.
6. The season comes from configuration and nowhere else. A reset is the operator raising `season`: check-ins are stored under the configured season and the ranking reads only that season, so the earlier ones stay and setting the number back shows them again. Because the season is part of the primary key, a member can check in again on the day it changes.
7. While `ctx.config.version` is null the bot is running on schema defaults and does not know the season the operator set. The handler refuses `/pago` then: a check-in filed under season 1 by mistake could not be moved. Do not remove that guard to make the bot "work" without the control plane.
8. `adjustments` is operator input. The bot reads it and adds each entry to the season it names; it never writes it and never copies it into a table. An entry for another season is ignored, which is why raising `season` does not carry bonuses along. The item's `season` has no default on purpose: the form starts a new entry at 0, which the schema rejects, so the operator has to state the season.
9. The bot never updates or deletes a row. Cancelling a check-in is a negative adjustment. Deleting data is a manual database step.
10. The ranking hides a member who has no check-in in the season and whose adjustments sum to zero; a member who checked in stays listed at any total, including zero or below.
11. Ties share a position (1, 1, 3). Tied members are ordered by who last checked in earlier (`max(created_at)`), then members who only have adjustments, then `user_id`, so the order is stable between calls. `buildRanking` sorts; the store's own order does not matter.
12. Replies set `allowedMentions: { parse: [] }`. The ranking names people without pinging them, and operator-written templates cannot ping either.
13. The handler defers before touching the database. Keep the guard replies (no guild, no database, no configuration yet) before the defer so they can stay ephemeral.
14. The embed never lists more than `MAX_RANKING_LINES` members, whatever `rankingSize` says. The manifest's maximum for `rankingSize` equals `MAX_RANKING_LINES`; a test fails if they drift.
15. `{user}`, `{total}` and `{season}` are the placeholders of the messages. In the embed, `{season}` works in every text and `{ranking}` only in `embed.description`, where it must appear exactly once (the manifest's pattern enforces that; it is what keeps the description bounded). Anything else in braces is left as written, and `fillTemplate` looks names up with `Object.hasOwn`. Discord's limits hold because the manifest caps each text and `test/ranking.test.ts` ("fits Discord limits in the worst case the manifest allows") builds the longest embed the manifest allows, with plain text at full length (no `{season}`, which shrinks): title 256, footer 500, author 256, 5 fields of 100 and 250, and a description of 991 characters plus `{ranking}`. The ranking is 25 numbered lines (no medals) of 30-character labels, 20-digit ids and nine-digit negative totals, then a "… e mais N participantes" line with a seven-digit N; it fills the description to 3012 characters. The whole embed is 5774 characters, which the test pins; Discord's limit is 6000. Lengths are code points, which is what ajv's `maxLength` and the dashboard's counters count. The test's free text is ASCII, where code points and UTF-16 units agree; with emoji at every maximum the UTF-16 length roughly doubles. That holds only if Discord counts code points, which is not verified; if a reply with heavy emoji is ever refused for length, count in UTF-16 units and halve the free-text limits. Raise any limit only with that test in view.
16. After editing `configSchema`, run `pnpm --filter @platform/bot-pago generate` and commit `src/config.generated.ts`, then update the dashboard snapshot (`pnpm exec vitest run platform/dashboard/src/schema-form/all-manifests.test.tsx -u`). CI fails if either is stale. A zone added to the `timezone` enum is covered by `test/ranking.test.ts` automatically.
17. Before declaring work done: `CONTRACT_TEST_POSTGRES_ADMIN_URL=postgres://postgres:<pw>@127.0.0.1:5432/platform pnpm contract-test bots/pago` against a disposable Postgres. Without the URL the database check is skipped, and this bot has tables.
18. `src/index.ts` has no unit tests: it is the glue between Discord and the tested modules. Keep logic out of it.
19. `/stats` and `/ranking` never write. They get a `ProfileStore`, which has no write method, and read inside a read-only transaction.
20. Images take order, positions and totals only from `buildRanking` and `rank`. The renderer never sorts.
21. No blur on a canvas: no `filter`, no `boxShadow` with a blur radius. Renders run one at a time through `render/queue.ts`, rasterised with resvg's synchronous call, followed by `gc()` and an `await setImmediate()`. Do not switch to `renderAsync` without `UV_THREADPOOL_SIZE=1` and a fresh memory measurement: each libuv thread that renders keeps about 35 MB.
22. No network at render time. Satori never receives a URL; every `<img>` is a `data:image/png` the bot fetched itself, with a timeout. No `loadAdditionalAsset`.
23. Fonts are read once into the array `getFonts()` returns; never pass new Buffers. After changing a font file, run `pnpm --filter @platform/bot-pago glyphs` and commit the result.
24. `satori` and `@resvg/resvg-js` are pinned exactly. Upgrade only with the outline snapshot diff reviewed and the samples compared.
25. Guards, cooldown and the visibility read come before `deferReply`, in `prepareImageCommand` (not in `index.ts`); after the defer, every path ends in `editReply`, nothing rethrows, and every reply sets `allowedMentions: { parse: [] }`.
26. The Pago Profile design system is the visual spec. Re-read it before any visual change and record its `lastChange.at` and the file hashes in `render/tokens.ts`. Its "Use" lines about embed delivery are overridden by D-49 (`docs/14-pago-images-plan.md` section 2.9).
27. pago sends embeds only in the cases E1 to E3 of `docs/14-pago-images-plan.md` section 3: `/pago`'s configured embed, and the render-failure, size-limit, send-failure and no-Attach-Files fallbacks of `/stats` and `/ranking`. Guards and the cooldown reply are ephemeral plain text, and the image reply is never an embed.
28. pago does not depend on `discord.js` directly. Discord errors are matched by their numeric `code`; member and guild types come from the SDK's `ChatInputCommandInteraction<'cached'>`, after `interaction.inCachedGuild()`.
29. On a canvas, absolutely positioned decoration (the crosshair motif) paints after in-flow boxes, as in CSS. Content drawn over it must be positioned too, or the decoration covers it (`test/render.test.ts`, "paints the crosshair motif behind the rows").
