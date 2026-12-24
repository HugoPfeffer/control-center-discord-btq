# 17. bebu: voice and message activity, leaderboard and profile images

Last updated 2026-12-18. Status: approved by the operator 2026-12-18 (every recommended default), decisions D-54, D-55 and D-56. Owner: Hugo. This file is the shared contract for every agent working on bebu, the shared render package and the SDK event hook.

## Requirements and Assumptions

bebu is a watcher bot. For each member of each server it is in, it records:

1. the time spent in voice channels;
2. the number of messages sent.

From that data it draws a leaderboard and a member profile. It uses pago's rendering engine and the Botequeiros design system. It never stores or reads message content.

| Requirement                            | How it is met                                                                                                                                                                                                                                 |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name `bebu-bot`                        | Bot id `bebu`; the Discord application can be called "bebu-bot". The id gives `BEBU_DISCORD_TOKEN` and `BEBU_DISCORD_APPLICATION_ID` (`deploy/discord_env.py`), the schema `bot_bebu`, the image `bebu` and the package `@platform/bot-bebu`. |
| Secret `BEBU_DISCORD_TOKEN`            | A GitHub secret, already set. The deploy writes it to `env/bebu.env` on the VM as `DISCORD_TOKEN`. The SDK reads it and never logs it (`sdks/typescript/src/bot.ts`, token redaction).                                                        |
| Variable `BEBU_DISCORD_APPLICATION_ID` | A GitHub variable, already set. Inside the container it is `DISCORD_APPLICATION_ID`.                                                                                                                                                          |
| Reuse pago's rendering engine          | Its generic core moves to the workspace package `@platform/render` (D-54), and both pago and bebu use it.                                                                                                                                     |
| Botequeiros design system              | Tokens, fonts and component rules come from the Botequeiros artifact (`https://claude.ai/artifact/1pZAZ6YBc5V8d6Twg7azhA`), with the two adaptations in [Design Handoff](#design-handoff).                                                    |
| Bot already in the server              | No invite or OAuth flow is needed. Commands register per guild when the bot starts (D-22).                                                                                                                                                    |

Every open detail was settled by the operator on 2026-12-18. Each line below is an assumption now accepted as a rule.

| #   | Topic                 | Rule                                                                                                                                                                                                                                           |
| --- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Language and runtime  | TypeScript on Node 26 with the platform SDK, like every bot here.                                                                                                                                                                              |
| A2  | Database              | The bot's own Postgres schema `bot_bebu`, provisioned by the control plane (D-10).                                                                                                                                                             |
| A3  | Hosting               | A container on the platform VM, deployed by `ci.yml` from `main` (rule 9). `mem_limit` is 256m, as for pago.                                                                                                                                   |
| A4  | Language of replies   | pt-BR, in the Botequeiros tone: informal and friendly, no emoji in images, no exclamation marks in images.                                                                                                                                     |
| A5  | Voice time            | Time in any voice or stage channel counts, except the server's AFK channel. Alone in a channel counts. Bots never count. Since D-61, muted or deafened time is counted apart, as "Tempo mutado", and does not rank.                            |
| A6  | Messages              | Every message a member sends in a server channel or thread counts once. Bot authors, webhooks, system messages and bebu's own messages do not count. Edits and deletes do not change the count.                                                |
| A7  | Privacy               | bebu stores only counts and durations, keyed by guild, user and day. It stores no message content, no channel ids and no names. It does not declare `MessageContent`.                                                                          |
| A8  | Retention             | The data is kept with no expiry, as all bot data is (rule 5). There are no backups yet (OD-10).                                                                                                                                                |
| A9  | History               | Tracking starts when bebu is first deployed. There is no backfill.                                                                                                                                                                             |
| A10 | "Último mês"          | The rolling 30 days ending yesterday, in the guild's `timezone` (default America/Sao_Paulo). The footer prints the exact dates, for example `Último mês = 18/11 a 17/12`.                                                                      |
| A11 | Ranking key           | Total voice time by default. The guild-scoped `rankBy` field can choose any of the four numbers. Ties break on the remaining numbers in the fixed order (total voice, total messages, month voice, month messages), then on user id ascending. |
| A12 | `/btq-profile` target | An optional `membro` user option; without it, the caller.                                                                                                                                                                                      |
| A13 | Visibility            | `/btq-leaderboard` and `/btq-profile` reply publicly. `/btq-help` replies privately (ephemeral).                                                                                                                                               |
| A14 | Control Center URL    | There is no domain (D-41): production is `https://<VM IP>`. The global config field `controlCenterUrl` holds it. While it is empty, `/btq-help` leaves the link out.                                                                           |
| A15 | Restarts              | At most one checkpoint interval (60 s) of voice time can be lost per open session on a crash. Downtime is never counted. A graceful stop loses nothing.                                                                                        |

## Architecture

```
Discord gateway ──► SDK DiscordRuntime ──► bebu event listeners (D-55)
   voiceStateUpdate, messageCreate,          │ tracker.ts: pure decisions
   clientReady, shardReady, shardResume      ▼
                                          store.ts ──► Postgres bot_bebu
                                             ▲            activity_days, voice_sessions
SDK scheduler: checkpoint every 60 s ────────┤
SDK onShutdown: final checkpoint ────────────┘

/btq-leaderboard, /btq-profile ──► model.ts (ranking maths) ──► images.ts
   └─ deferReply ─► RenderQueue ─► @platform/render (Satori ─► resvg, 2×) ─► editReply(files)
                                    └─ on any failure: text fallback (embed)
/btq-help ──► ephemeral embed (no render)
```

### Gateway intents and events

The manifest declares `["Guilds", "GuildVoiceStates", "GuildMessages"]`. None of them is privileged, so the developer portal needs no switch and the contract test gives no warning.

| Event                                        | Use                                                                                                                   |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `clientReady` (once per login)               | Keep the `Client`; run the startup reconcile (close stale sessions, open sessions for members already in voice).      |
| `voiceStateUpdate(old, new)`                 | Open, keep or close the member's session ([tracking rules](#voice-tracking)).                                         |
| `messageCreate(message)`                     | Count one message for the author on today's row, after the filters in A6.                                             |
| `shardReady`, `shardResume`                  | Run a live reconcile, because events can be missed while the gateway is away.                                         |
| Scheduler job `voice-checkpoint`, every 60 s | Fold elapsed time of open sessions into `activity_days`, then run a live reconcile against `guild.voiceStates.cache`. |
| `onShutdown`                                 | Fold elapsed time of every open session up to now, so a restart loses nothing.                                        |

### SDK change (D-55)

The TypeScript SDK gains, with tests and no protocol change (`contractVersion` stays `1`):

- `DefineBotOptions.events?: GatewayEvents<C>`, where `GatewayEvents<C> = { [E in keyof ClientEvents]?: (ctx: BotContext<C>, ...args: ClientEvents[E]) => Promise<void> | void }`. `defineBot` attaches every listener through `DiscordRuntime.on()` before `discord.connect()`, so `clientReady` and early events are not missed.
- `DiscordRuntime.on(event, listener)`: a no-op when offline (contract-test mode). Once `closing` is set, events are ignored. A listener that throws or rejects is caught and logged as `gateway event handler failed` with `{ event }`; it never crashes the bot. Each running listener is tracked like an interaction, and `destroy()` waits for both sets.
- `DefineBotOptions.onShutdown?: (ctx: BotContext<C>) => Promise<void> | void`. `stop()` calls it after `discord.destroy()` (no more events) and before `database.close()`. Errors are caught and logged as `onShutdown failed`. It is not awaited longer than 5 s, so the 8 s hard deadline still holds.
- `scheduler.stop()` becomes awaitable: it clears the timers and waits for any job already running, so a checkpoint cannot race `database.close()`.
- The default client caches no messages: `makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 0 })`. No bot reads the message cache; interactions carry their own data.
- Re-exports from `@platform/sdk`: `Events`, and the types `Client`, `ClientEvents`, `VoiceState`, `Message`, `Guild`, `GuildMember`, `User`, `Snowflake`. Bots keep importing discord.js only through the SDK.
- The Python SDK gap is recorded as OD-25 (rule 7).

### Shared render package (D-54)

`sdks/render` is the workspace package `@platform/render`, TypeScript, ESM, `"files": ["dist"]`. It depends on exactly `satori@0.64.3` and `@resvg/resvg-js@2.6.2`, which move out of pago's `package.json`. It holds what is generic in `bots/pago/src/render/` today, with fonts passed in rather than hardcoded:

| Export                                                                                                                                                                          | From pago today              | Change                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `h`, `Node`, `Style`, `Child`                                                                                                                                                   | `render/h.ts`                | Unchanged.                                                                                                                                                         |
| `renderSvg(tree, size, fonts)`, `rasterise(svg, { keepPixels?, scale? })`, `renderPng(tree, size, fonts, { scale? })`, `setStyleErrorHandler`, `Size`, `Raster`, `RenderResult` | `render/render.ts`           | Fonts become an argument. `scale` (default 1) maps to resvg `fitTo: { mode: 'zoom', value: scale }`; 1 keeps `mode: 'original'`, so pago's output does not change. |
| `RenderQueue`, `QueueFullError`                                                                                                                                                 | `render/queue.ts`            | Unchanged.                                                                                                                                                         |
| `readFont`, `coveredRanges`, `advanceFractions`, `FontMap`                                                                                                                      | `render/cmap.ts`             | Unchanged.                                                                                                                                                         |
| `graphemes`, `createGlyphFilter(covered)` returning `{ isCovered, stripUncovered }`                                                                                             | `render/text.ts`             | The filter is built from the bot's generated `COVERED` table. `displayName` stays in each bot, because its fallback words are bot copy.                            |
| `loadFonts(specs)` with `FontSpec = { name, weight, url: URL }`                                                                                                                 | `render/fonts.ts`            | Reads each file once, on first call, and returns the same frozen array every time (Satori caches fonts by Buffer identity).                                        |
| `warmRenderer(logger, fonts, tree?)`                                                                                                                                            | `render/warm.ts`             | Generic self-render with a PNG-signature check and a `renderer ready` log. pago's figure check stays in pago and runs after it.                                    |
| `generateGlyphTable(fonts: { id, path }[])` returning the module text                                                                                                           | `scripts/glyph-coverage.mjs` | Each bot keeps a two-line script that calls it and writes its own `glyphs.generated.ts`.                                                                           |

What stays in pago: tokens, primitives, components, `format.ts`, `figures.ts`, `figure-pick.ts`, `avatars.ts`, `identities.ts`, `glyphs.generated.ts`, `labelMetrics.ts` and its fonts. pago's outline snapshots must not change. pago's version is unchanged, because its behaviour is unchanged.

The Python SDK has no equivalent; OD-25 records it.

## Data Model

> Amended by D-61 (bebu 0.3.0): `0003_muted_time.sql` adds `member_days`, which replaces `activity_days` with a `muted_seconds` column beside `voice_seconds`, and `voice_sessions.muted`. `activity_days` stays as an archive. The SQL and the tracking rules below are those of 0.1.0; the current ones are in `bots/bebu/AGENTS.md`.

Migration `bots/bebu/migrations/0001_activity.sql`:

```sql
-- One row per member per day, in the guild's timezone. Counts only, never content.
create table activity_days (
  guild_id      text    not null,
  user_id       text    not null,
  day           date    not null,
  voice_seconds integer not null default 0 check (voice_seconds >= 0),
  messages      integer not null default 0 check (messages >= 0),
  primary key (guild_id, user_id, day)
);
create index activity_days_guild_day_idx on activity_days (guild_id, day);

-- One row per member currently in a counting voice channel.
-- counted_until: time up to which this session is already folded into activity_days.
create table voice_sessions (
  guild_id      text        not null,
  user_id       text        not null,
  started_at    timestamptz not null,
  counted_until timestamptz not null,
  primary key (guild_id, user_id)
);
```

- Days are stored as `date` and read back with `to_char(day, 'YYYY-MM-DD')`, as pago does, to avoid JavaScript `Date` timezone bugs.
- Voice time is split across days at midnight in the guild's timezone when it is folded.
- Writes are atomic upserts (`insert ... on conflict do update set x = x + excluded.x`), so no row is read, modified and written back, and no `updated_at` lock is needed (02 section 3).
- Message counts are written per message (one upsert). Folding voice time and deleting or updating a session happen in one transaction.

### Voice tracking

`counting(state)` is true when `state.channelId` is set, differs from `state.guild.afkChannelId`, and `state.member?.user.bot` is not true.

| Before | After | Action                                                                                               |
| ------ | ----- | ---------------------------------------------------------------------------------------------------- |
| no     | yes   | Open: insert `voice_sessions(started_at = now, counted_until = now)`, doing nothing if a row exists. |
| yes    | no    | Close: fold `counted_until → now` into `activity_days`, delete the session.                          |
| yes    | yes   | Nothing (a move between counting channels, mute or deafen keeps the session).                        |
| no     | no    | Nothing.                                                                                             |

Reconcile has two modes:

- **Startup** (`clientReady`): for every session in the database, delete it without folding anything after `counted_until`, because the process was down and the time is unknown. Then open a session at now for every member counting in `guild.voiceStates.cache`.
- **Live** (`shardReady`, `shardResume`, each checkpoint): only when the client is ready. For each guild: fold every open session up to now; close sessions whose member is no longer counting; open sessions for counting members without one.

Nothing before the process started is ever folded. The service keeps its start time (`bootAt`) and passes it as `notBefore` to every fold and close, so a session left over from the last run cannot count the downtime, even if the startup cleanup fails and a leave event, a checkpoint or a shutdown reaches the row first. A leftover session whose member is no longer in voice is closed at `bootAt`, counting nothing. While the gateway is down (`shardDisconnect`, `shardReconnecting`), the checkpoint folds nothing; the reconcile on `shardReady` or `shardResume` catches up.

`tracker.ts` holds these decisions as pure functions over plain data (`{ guildId, userId, channelId, afkChannelId, isBot }`), so they are unit-tested without discord.js. `store.ts` executes them. A memory store with the same semantics backs the unit tests; `test/store.integration.test.ts` runs the SQL against a real Postgres when `TEST_DATABASE_URL` is set, as pago's does.

### Reading

> Amended by D-61: also `mutedTotal`, `mutedMonth` and `firstDay`, from `member_days`.

`loadGuildActivity(guildId, { today, monthFrom, monthTo })` returns, for every user with a row in the guild, `{ userId, voiceTotal, messagesTotal, voiceMonth, messagesMonth }` in seconds and counts, from one aggregate query. Sessions still open contribute only what is already folded (at most 60 s behind).

## Commands

> Amended by D-61: the leaderboard image, its alt text and its fallback add the "Tempo mutado" list, so up to 14 names are looked up, 5 at a time. The profile adds the muted time, and has no position for a member with nothing else.

All three register per guild (D-22), with pt-BR descriptions up to 100 characters, no `default_member_permissions` and no operator behaviour (rule 12).

| Command            | Options                   | Reply                                                                                                                |
| ------------------ | ------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `/btq-leaderboard` | none                      | Public. A Leaderboard image, or a text fallback.                                                                     |
| `/btq-profile`     | `membro` (user, optional) | Public. A RankBadge card for the member, or a text fallback.                                                         |
| `/btq-help`        | none                      | Ephemeral embed: what bebu counts, the three commands, the privacy line and the Control Center link when one is set. |

Image command flow, the pattern of pago's `images.ts`:

1. Guards, answered ephemerally before any defer: not in a guild; `ctx.sql` is null or config is not loaded (`Não consigo ler o movimento agora. Tente de novo em instantes.`); the per-user cooldown (`Você pode usar /btq-leaderboard de novo <t:UNIX:R>.`).
2. `deferReply()`, public. Discord's 3-second window is met because nothing slow runs before it.
3. Read the activity and build the model. An empty guild, or a `/btq-profile` member with no activity, gets a plain text reply and no image: `Ainda não há movimento registrado neste servidor.` and `**{name}** ainda não tem movimento registrado.`
4. Resolve display names for the rows drawn (at most 9: 8 rows plus the podium) with `guild.members.fetch(id)`. This is REST and needs no `GuildMembers` intent. Use a 1.5 s timeout per member and a 5 s total budget. Fallbacks are the username, then `EX-MEMBRO` for a user who has left, then `MEMBRO`.
5. Render in the `RenderQueue` (one job at a time, 8 waiting).
6. Before attaching, check the Attach Files permission and the attachment size limit.
7. Send `editReply({ files: [{ attachment, name, description: alt }], allowedMentions: { parse: [] } })`. The alt text is pt-BR, one line, at most 1024 characters.
8. On any failure (render error, full queue, no Attach Files, too large, send failure), `editReply` with a text embed holding the same data, and log the reason. Never rethrow.

### Configuration fields

| Key                | Scope  | Type and default                                                                | Group       |
| ------------------ | ------ | ------------------------------------------------------------------------------- | ----------- |
| `rankBy`           | guild  | enum `voiceTotal`, `messagesTotal`, `voiceMonth`, `messagesMonth`; `voiceTotal` | Leaderboard |
| `cooldownSeconds`  | guild  | integer 0 to 300; 10. Help: "0 turns the wait off."                             | Leaderboard |
| `timezone`         | guild  | the same enum as pago; `America/Sao_Paulo`                                      | Leaderboard |
| `controlCenterUrl` | global | string, at most 200, pattern `^(https://\S+)?$`; `""`                           | /btq-help   |

`capabilities` is `{ "scheduler": true, "guildOverrides": true }`.

## Design Handoff

> Amended by D-61: the Leaderboard has a "Tempo mutado" section under the table, the RankBadge a "Mutado" line (257 px high), and the captions say "Contando desde dd/mm" until a server has a whole month window.

The source is the Botequeiros design system artifact. Before any visual change, re-read it and record its `lastChange.at` and the file hashes in `bots/bebu/src/render/tokens.ts`, as pago does for its design system.

| Command            | Output                                               | Botequeiros components                                                                                                                                                           |
| ------------------ | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/btq-leaderboard` | `ranking.png`, 720 × about 700 at 1×, exported at 2× | Leaderboard: Podium (three TrophyMarks, order 2·1·3), the grouped header (Total, Último mês), up to 8 LeaderboardRows with the VOCÊ row, the footer caption, the bolhas texture. |
| `/btq-profile`     | `perfil.png`, 400 × about 230 at 1×, exported at 2×  | RankBadge card: position block (medal colours for 1–3), name, key stat in `stat-lg`, second stat, "Último mês" band, and a `caption` note with the dates.                        |
| `/btq-help`        | Discord embed, no image                              | None. The embed colour is `brand` `#e09a2b`.                                                                                                                                     |

Not used by these commands: StatPill, TitleBanner, Cover, the Boteco and Pub illustrations. The design keeps them for later banners.

### Two adaptations, decided by the operator

1. **Dark host.** Botequeiros draws `ink` text straight on a transparent background for a white host. Discord's default theme is dark, where that text is unreadable. The Leaderboard therefore sits on a filled plate in `on-row` `#fbf1df` (foam) with `radius-md`. Every text pair on it keeps 4.5:1 or more: `ink` about 15:1, `ink-muted` about 6:1, `brand-strong` about 5.5:1. The RankBadge is already a filled wood card and is drawn alone on a transparent canvas. The Botequeiros README gets a matching note through the design-system flow.
2. **No blur.** `shadow-plate` (an 18 px blur) is dropped, because blurs broke the 256 MB budget for pago (docs/14). `shadow-row` (an inset 1 px line) stays, drawn as a 1 px top border in `rgba(251, 241, 223, 0.08)`.

### Rules carried over from Botequeiros

- **Numbers.** Dot for thousands, no decimals: `18.432`.
- **Durations.** In the table: whole hours, truncated (`1.284h`); under one hour, minutes (`45min`); zero is `0min`. On the card: `1.284h 32min`, minutes always two digits (`512h 05min`).
- **Dates and ordinals.** Dates are `dd/mm`, ordinals `1º`. Positions are two digits in the table (`01`) and a plain numeral on the mug (`1`). From 100, a position prints in full (`100`).
- **Case.** Names, column heads and titles in uppercase (done in code with pt-BR uppercasing, not CSS). Supporting lines in normal case. Names drop glyphs the fonts lack (emoji, CJK), as pago's do.
- **Footer.** Three parts: `Ranking por {critério} · Último mês = {dd/mm} a {dd/mm} · Atualizado em {dd/mm}`. The criteria are `tempo total de voz`, `total de mensagens`, `tempo de voz no último mês` and `mensagens no último mês`.
- **Podium sublines** name the unit: `1.284h no canal de voz`, `18.432 mensagens`, `96h de voz no último mês`, `1.204 mensagens no último mês`. With fewer than three members, the empty slot stays empty and the others do not move.
- **VOCÊ row.** If the caller is outside the top 8, the 8th row is replaced by theirs with the real position. The row keeps the real name and adds the VOCÊ tag. At most one per image.
- **Key column.** Only the key column is `on-row-accent`. On the card, the key number is the large one. When the key is a message count, messages come first and voice second.
- **Alt text.** The data on one line: `Ranking de voz: 1º Ana Ribeiro 1.284h, 2º Kenji Mori 1.102h, 3º Lucas Prado 967h, …`, and for the card `Perfil de Ana Ribeiro: 1º lugar, 1.284h 32min de voz, 18.432 mensagens; último mês 96h 10min e 1.204 mensagens`.

### Satori details

- Layout is flex only, with widths from the design: rank 52, name flex 1, four stats of 84, column gap 8, row padding 0 16, row height 40, 8 between rows.
- `lineHeight` is a px string, and letter spacing is converted from em to px.
- The mug, its numeral and the bolhas texture are drawn as inline elements. The mug is an SVG with inline `fill` and `stroke` attributes, and its numeral is an HTML overlay at x 26.5/64 and baseline 48/64, because resvg loads no fonts. The bolhas texture is redrawn as inline SVG circles from `bolhas.svg`, behind the content.
- Fonts are TTFs from google/fonts commit `1179807583d55291a13604e30b6affd988d08bb4`: Barlow 500, 600 and 700; Barlow Condensed 600, 700 and 800, in `bots/bebu/assets/fonts/` with OFL.txt and SHA-256 hashes.
- Output is 2×: Satori lays out at 1× and resvg zooms by 2.

## Code

```
bots/bebu/
  AGENTS.md  CLAUDE.md (@AGENTS.md)  README.md  Dockerfile  bot.manifest.json  package.json
  assets/fonts/{Barlow,BarlowCondensed}/*.ttf, OFL.txt, README.md
  migrations/0001_activity.sql, README.md
  scripts/glyph-coverage.mjs, render-samples.mjs
  src/
    index.ts            defineBot wiring only (no logic, no tests)
    config.generated.ts pnpm generate
    commands.ts         buildCommands(): the three SlashCommandBuilders
    tracker.ts          pure voice/message decisions and reconcile plans
    store.ts            ActivityStore interface + Postgres implementation
    activity.ts         ActivityService: events, checkpoint and shutdown, using tracker + store
    period.ts           dayKey(now, tz), month window, dd/mm formatting
    model.ts            ranking order, positions, leaderboard and profile view models, alt text
    names.ts            display-name resolution with timeouts and fallbacks
    images.ts           the two image commands: guards, defer, queue, render, send, fallback
    help.ts             the /btq-help embed
    replies.ts          fixed pt-BR texts
    render/
      tokens.ts         Botequeiros tokens (one theme), sizes, type styles, source hashes
      fonts.ts          FontSpec list for loadFonts
      glyphs.generated.ts
      format.ts         number, duration (table and card), position, ordinal, uppercase
      components/Leaderboard.ts, RankBadge.ts, TrophyMark.ts, Bubbles.ts
  test/ one file per src module; store.integration.test.ts; render outline snapshots
```

Core of `index.ts`:

```ts
const activity = createActivityService();
export default defineBot<BotConfig>({
  rootDir: new URL('..', import.meta.url),
  onReady: (ctx) => warmBebuRenderer(ctx.logger),
  commands: () => buildCommands(),
  handlers: {
    'btq-leaderboard': (i, ctx) => leaderboard(i, ctx, imageDeps),
    'btq-profile': (i, ctx) => profile(i, ctx, imageDeps),
    'btq-help': (i, ctx) => help(i, ctx),
  },
  events: {
    clientReady: (ctx, client) => activity.onReady(ctx, client),
    voiceStateUpdate: (ctx, before, after) => activity.onVoiceState(ctx, before, after),
    messageCreate: (ctx, message) => activity.onMessage(ctx, message),
    shardReady: (ctx) => activity.reconcileLive(ctx),
    shardResume: (ctx) => activity.reconcileLive(ctx),
  },
  jobs: [{ name: 'voice-checkpoint', everyMs: 60_000, run: (ctx) => activity.checkpoint(ctx) }],
  onShutdown: (ctx) => activity.flushAll(ctx),
});
```

Message filter, the whole of `activity.onMessage`:

```ts
if (!message.inGuild() || message.author.bot || message.webhookId || message.system) return;
await store.addMessage(
  message.guildId,
  message.author.id,
  dayKey(new Date(), tzFor(ctx, message.guildId)),
);
```

No log line ever contains message content, display names or alt text. Logs carry ids and timings only.

## Implementation plan

The orchestrator writes the docs and the cross-package seams. Haiku agents write the code on disjoint file sets, with no installs and no commits. Opus agents verify read-only and report findings with file:line and a failure scenario. Each milestone is one commit on `feat/bebu`; nothing is pushed until the operator says so.

| Milestone | Content                                                                                                                                                      | Done when                                                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1        | This plan; D-54, D-55 and D-56; OD-25; document map rows.                                                                                                    | Docs committed.                                                                                                                                               |
| P2        | `sdks/render` package; pago moved onto it.                                                                                                                   | `pnpm check` green; pago's outline snapshots unchanged; `pnpm contract-test bots/pago --local` passes.                                                        |
| P3        | SDK `events`, `onShutdown`, awaitable scheduler stop, message cache off, re-exports.                                                                         | SDK tests cover each; `pnpm check` green.                                                                                                                     |
| P4        | `bots/bebu` from `pnpm new-bot bebu`, then tracker, store, activity, model, render, commands, docs.                                                          | Unit tests and the store integration test pass. `pnpm contract-test bots/bebu` passes (Docker or podman with Postgres). Sample PNGs reviewed by the operator. |
| P5        | Deploy wiring: `MANAGED_BOTS`, `managed_bots`, `discord_env_test.py`, the ci.yml preflight step and deploy env, docs/06, docs/07, docs/13, `bots/README.md`. | `python3 -m unittest deploy/test/discord_env_test.py` and `pnpm check` green.                                                                                 |

## Open Questions

None block the build. These are for later:

1. **Server reset.** A "season" number to restart the leaderboard (the D-42 pattern) has not been asked for. Add it as a config field when it is.
2. **Excluded channels or roles.** Ignoring a channel would be a plain id field until pickers exist (OD-14).
3. **Banner and social card.** TitleBanner and the illustrations are ready in Botequeiros, but no command uses them.
4. **Backups.** Activity history lives only on the VM disk until OD-10 is done.
5. **Memory and VM headroom.** Measured 2026-12-18 in the Alpine image under `--memory 256m`: the renderer alone settles at about 165 MB RSS after 40 mixed 2× renders (the JS heap stays near 15 MB; the rest is resvg native memory that musl keeps), with no growth. With the gateway client and the database pool the bot should sit near 200 to 215 MB, inside the 256m limit but with little headroom. Check `docker stats` after the first deploy. If it runs close, set bebu's `mem_limit` to 320m or drop `SCALE` to 1 (1× settles about 25 MB lower). bebu is also the fourth bot on the e2-small (D-46): measure before adding a fifth.
6. **Python SDK.** OD-25.
