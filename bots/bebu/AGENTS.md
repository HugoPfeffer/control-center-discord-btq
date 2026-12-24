# AGENTS.md: bebu

Bot-specific guidance for coding assistants. The platform-wide rules are in the root `AGENTS.md` and `docs/02-bot-contract.md`; this file covers only what is particular to `bebu`. The plans and their decisions are in `docs/17-bebu-plan.md` (D-54, D-55, D-56) and `docs/18-bebu-fechando-bar-plan.md` (Part 3, D-57 to D-59, the Fechando Bar drop).

## What it does

bebu watches each server it is in. For every member it counts three things: the time spent in voice channels unmuted, the time spent there muted or deafened, and the number of messages sent. Only the first and the last rank; muted time has its own list (D-61). It keeps per member and per day in the guild's timezone, and nothing else. Two commands draw the numbers with the Botequeiros design: `/btq-leaderboard` (the ranking of the server as `ranking.png`) and `/btq-profile` (one member's card as `perfil.png`, the caller's or the one named in `membro`). `/btq-help` explains what is counted, in an ephemeral embed. All member-facing text is Brazilian Portuguese.

Since 0.2.0 bebu also plays the Fechando Bar: once a day, at a configured local time, it joins the voice channel of the server with the most members from a watched list, plays one clip from the Control Center's library, and leaves. Nothing about it is a command. Its settings and its test run are configuration fields, edited in the Control Center (D-59).

## Invariants

1. **Counts only, never content.** The bot never reads, stores or logs message content. A message is one row increment for its author on today's row. The `messageCreate` listener filters first (`isCountedMessage` in `src/tracker.ts`); the content is never read.
2. **Bots and bebu's own messages never count.** Messages from bots, webhooks and system messages, and messages sent by bebu itself, are dropped by `isCountedMessage`. Voice time of a bot account is not counted either (`classify` in `src/tracker.ts`), and neither is time in the guild's AFK channel.
3. **No log line carries a message, a display name or alt text.** Logs carry ids, counts, reasons and timings. Errors are logged by name (`errorName`), never with the message text. The tests check this for the image commands (`expectNoNamesInLogs` in `test/images.test.ts`).
4. **Members' commands only.** Commands are for the people who use the bot: no `default_member_permissions`, no operator command, and no command that shows or changes a setting (root rule 12). Settings are the config fields below, edited in the Control Center. `/btq-help` shows no setting. `test/manifest.test.ts` and `test/commands.test.ts` fail if a command gains a permission gate or a settings option. The command list stays at three.
5. **Render rules (D-49, D-54).** The images are built from the Botequeiros tokens in `src/render/tokens.ts` and drawn by `@platform/render` at 2x (`SCALE`). The Leaderboard sits on a filled plate (`PLATE`, adaptation 1 of the plan), and the `shadow-plate` blur is dropped (adaptation 2). Names are uppercased in pt-BR and filtered through the generated glyph table (`src/render/text.ts`), so emoji and CJK never reach Satori as boxes. Numbers use a dot for thousands; durations are whole hours in the table and `1.284h 32min` on the card.
6. **The images fall back to text, never to silence.** Every failure after the defer (no Attach Files, too large, render error, full queue, send failure) becomes an embed with the same numbers, the reason is logged by name, and nothing rethrows (`sendFallback` in `src/images.ts`).
7. **Gateway events, no privileged intent.** The manifest asks for `Guilds`, `GuildVoiceStates` and `GuildMessages` only. Names come from REST (`members.fetch` with `force`), so `GuildMembers` is not needed. The manifest test fails if `MessageContent` or `GuildMembers` appears.
8. **Time is folded, not guessed.** Open voice sessions are folded into `member_days` every 60 s (the `voice-checkpoint` job), on shard resume, and on shutdown (`onShutdown` flushes every session). Nothing before the process started is ever folded: every fold and close passes the service's `bootAt` as `notBefore`, so a session row left over from the last run cannot count the downtime on any path (a leave event, a checkpoint, a shutdown), even when the startup cleanup (`dropStaleSessions`) fails. While the gateway is down (`shardDisconnect`, `shardReconnecting`) the checkpoint folds nothing; the resume reconcile catches up.
9. **Days are in the guild's timezone.** `dayKey` and `periodWindow` in `src/period.ts` decide the day. "Último mês" is the 30 days ending yesterday, in that timezone (D-56). Changing the timezone moves the boundary from then on; stored days stay as they are. The same timezone sets the Fechando Bar's local date and time.
10. **The drop has no command, and its test run is a config field (D-59, R1).** A Fechando Bar run is due for 5 minutes from the first instant at or after `fechandoBarTime` on a local date (`dueDates` in `src/fechando/schedule.ts`), and it is claimed in `fechando_bar_runs` before it starts, so a restart or a DST change never plays a date twice and nothing catches up after the window. `fechandoBarTestRun` plays when a live config push changes its resolved value for a guild (`testRunChanges`). Startup never fires it, because the SDK applies the startup document before it registers `onConfigChange`. A first push after a failed startup fetch (the previous document is schema defaults, version null) never fires either: it is the control plane catching up, not a change. An unchanged value never fires. A test run ignores `fechandoBarEnabled` and the claim.
11. **No channel is stored, and playback is detached.** The routine never writes a channel id or a channel name (R12): the channel id appears only in the `fechando bar run` log line. The routine runs detached and tracked (`createRunSet`), one at a time per guild (`skipped_busy`). Shutdown aborts the running clips in `onStopping`, while the gateway can still carry the leave, and waits at most 1.5 s (D-60); `onShutdown` then flushes the activity sessions. While the gateway is down the 30 s job claims nothing. A voice presence of bebu that no run holds is a leftover: the next run moves bebu and leaves. A clip always leaves its channel in a `finally` (`src/fechando/voice.ts`).
12. **Voice is a direct dependency (D-59).** Only bebu plays audio, so bebu imports `@discordjs/voice` itself. That is the recorded exception to "bots import discord.js only through the SDK" (D-55). `src/fechando/voice.ts` and `src/fechando/snapshot.ts` are the only modules that touch discord.js objects for the drop; everything else is pure and takes plain data. The clip bytes are Ogg Opus, played as they are (`StreamType.OggOpus`, no encoder, no inline volume). A second bot that plays audio moves voice into a shared package (OD-26 for Python).
13. **Muted time is apart and never ranks (D-61).** `classify` in `src/tracker.ts` says where a member's time goes: `none`, `active` or `muted`. Muted is any of the four mute and deafen flags, whoever set it; camera, screen share and stage `suppress` do not matter. A session carries what it is counting (`voice_sessions.muted`), and every change goes through one store operation, `setVoice`: fold up to now into what the session was counting, then record what the member is. Do not split it into a close and an open: two clock reads would lose or repeat time. The muted numbers are not in `RankKey` or `STAT_ORDER`, and `rankMembers` drops members who have nothing else.
14. **The reconcile reads each member under their lock.** The lists it starts from only say whom to visit; an event may have changed the member since (`reconcileGuild` in `src/activity.ts`).
15. **`activity_days` is an archive.** It holds the counts from before 0.3.0, with muted time mixed in. Nothing reads or writes it, and it must keep its primary key: the previous release upserts on it after a rollback (`test/store.integration.test.ts` runs those statements).

## Configuration

Edit these in the Control Center. They are not commands.

| Key                    | Scope  | Default             | What                                                                                                                                                             |
| ---------------------- | ------ | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rankBy`               | guild  | `voiceTotal`        | The number that orders the leaderboard and the position on the profile. `messagesMonth` and friends.                                                             |
| `cooldownSeconds`      | guild  | `10`                | Wait between two `/btq-leaderboard`, or two `/btq-profile`, per member. `0` turns it off.                                                                        |
| `timezone`             | guild  | `America/Sao_Paulo` | The timezone days are counted in. Also the timezone of the Fechando Bar time.                                                                                    |
| `controlCenterUrl`     | global | `""`                | The address `/btq-help` shows. Empty means no link.                                                                                                              |
| `fechandoBarEnabled`   | guild  | `false`             | Play a clip every day at the time below.                                                                                                                         |
| `fechandoBarTime`      | guild  | `02:00`             | Local time (`HH:MM`, the server's timezone) of the daily clip.                                                                                                   |
| `fechandoBarWatched`   | guild  | `[]`                | Up to 50 Discord user ids. An empty list never plays.                                                                                                            |
| `fechandoBarTestRun`   | guild  | `0`                 | Change the number and save to play now in that server, ignoring the switch and the daily limit. A restored revision with another number also plays.              |
| `fechandoBarSelection` | global | `random`            | `random`, or `scheduled`: scheduled picks among the clips whose rules match the day, else any enabled clip.                                                      |
| `fechandoBarClips`     | global | `[]`                | Up to 30 clips: `name`, `enabled`, `audio` (uploaded in the Control Center, mp3, ogg or wav up to 10 MiB, converted to Ogg Opus), `weekdays` and `weeksOfMonth`. |

A clip with no weekday and no week rule may play any day. Weekdays and weeks both have to match when both are set. Duplicated rule entries change nothing.

The Discord token and the application id come from the environment (`DISCORD_TOKEN`, `DISCORD_APPLICATION_ID`); nothing else is read from env.

## Data

`migrations/0003_muted_time.sql` creates `member_days` in `bot_bebu` (one row per member per guild per day: voice seconds, muted seconds and messages). `voice_sessions` (from `0001`) has one row per member in a counting channel, with `counted_until` and `muted`. `activity_days` (from `0001`) is the archive of the counts before 0.3.0 (invariant 15). Writes are atomic upserts or one transaction (`src/store.ts`). Reads are one aggregate query per command (`loadGuildActivity`). The platform never deletes this data; removing the bot is a manual operation (root rule 5).

`migrations/0002_fechando_bar.sql` creates `fechando_bar_runs`: one row per guild with the last scheduled date claimed (`claimScheduledRun`), and the last run's time, outcome and clip name (`recordOutcome`, `readFechandoRun`). It holds no channel id and no member name (R12). The outcome is the last thing that happened, so a test run overwrites it too but never touches the claimed date. The Postgres suite covers both methods against the shared contract in `test/helpers.ts`.

## Files

| Path                             | What                                                                                                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`                   | Wiring only: `defineBot`, the events, the job, the shutdown hook. Module-level state.                                                                     |
| `src/activity.ts`                | The activity service: the gateway events, the checkpoint and the flush, through the tracker and store.                                                    |
| `src/tracker.ts`                 | Pure decisions: `isMuted`, `classify`, `classChanged`, `isCountedMessage`.                                                                                |
| `src/store.ts`                   | `ActivityStore` and the Postgres implementation (`createPgStore`), `foldSeconds`.                                                                         |
| `src/period.ts`                  | Day keys, the 30-day window, splitting voice time at midnight in a timezone.                                                                              |
| `src/types.ts`                   | The shared shapes: totals, ranked members, the leaderboard and profile view models.                                                                       |
| `src/model.ts`                   | Ranking order, positions, the muted list, the view models, the alt texts and the text fallbacks. Pure.                                                    |
| `src/names.ts`                   | Display names with per-member and total time limits. Never rejects.                                                                                       |
| `src/images.ts`                  | The two image commands: guards, cooldown, defer, read, names, render in the queue, send, fallback.                                                        |
| `src/cooldown.ts`                | The per-member, per-command cooldown (in memory).                                                                                                         |
| `src/help.ts`                    | `/btq-help`, the ephemeral embed.                                                                                                                         |
| `src/commands.ts`                | `buildCommands()`: the three slash commands.                                                                                                              |
| `src/fechando/schedule.ts`       | Pure: `parseTime`, `localDate`, `triggerInstant` (DST-aware), `dueDates` (the 5-minute window).                                                           |
| `src/fechando/choose.ts`         | Pure: `chooseChannel` (eligibility R10, order R11) over a plain `GuildSnapshot`, and `humansIn`.                                                          |
| `src/fechando/clips.ts`          | Pure: `weekOfMonth`, `weekdayKey`, `clipMatches`, `orderCandidates` (the order to try, shuffled).                                                         |
| `src/fechando/ogg.ts`            | Pure: `oggOpusDuration`, the playback cap's input (a copy of the control plane's rule).                                                                   |
| `src/fechando/snapshot.ts`       | Reads one guild from the gateway cache into a `GuildSnapshot`. Reads only: no REST, no names.                                                             |
| `src/fechando/voice.ts`          | The real `VoicePort` on `@discordjs/voice`, loaded on first use (a missing DAVE binding is `failed_voice`): join, play, poll, cap, abort, always destroy. |
| `src/fechando/routine.ts`        | `runFechandoBar` (the steps, the lock, the record), `startDueRuns`, `startTestRuns` (over `testRunChanges`), `createRunSet`.                              |
| `src/replies.ts`                 | Every fixed pt-BR text, the alt and embed limits, the brand colour.                                                                                       |
| `src/render/`                    | Tokens, fonts, text filter, format helpers, components, `warmBebuRenderer`. `index.ts` is the entry.                                                      |
| `src/render/glyphs.generated.ts` | The glyph coverage table. Regenerate with `pnpm glyphs`.                                                                                                  |
| `assets/fonts/`                  | Six Barlow faces with SHA-256 hashes and the OFL note.                                                                                                    |
| `assets/design/bolhas.json`      | The bubble texture, read by `src/render/components/Bubbles.ts` (its data is inlined there).                                                               |
| `scripts/glyph-coverage.mjs`     | Builds `glyphs.generated.ts` from the font files.                                                                                                         |
| `scripts/render-samples.mjs`     | Writes sample PNGs of both images for review, with invented members. Needs `dist/`.                                                                       |
| `bot.manifest.json`              | The manifest: intents, the config fields (activity and Fechando Bar), the capabilities (`scheduler`, `guildOverrides`).                                   |
| `src/config.generated.ts`        | Generated from the manifest by `pnpm generate`. Do not edit.                                                                                              |

## Design source

The look is the Botequeiros design system, artifact `https://claude.ai/artifact/1pZAZ6YBc5V8d6Twg7azhA`. Before any visual change, re-read it (`read` action), compare its `lastChange.at` and file hashes with `SOURCE` in `src/render/tokens.ts`, and update `SOURCE` and the tokens together. The hashes are of `tokens.json`, the design README and the bundle CSS. A changed source changes every rendered size, so run the render tests and the samples after any update. The two adaptations (the dark host plate and no blur) are recorded in `docs/17-bebu-plan.md`, Design Handoff; keep them.

## Commands to run

```sh
pnpm --filter @platform/bot-bebu build            # tsc into dist/, needed by render-samples
pnpm --filter @platform/bot-bebu test             # Vitest, the unit suites; the Postgres suite skips without TEST_DATABASE_URL
pnpm --filter @platform/bot-bebu typecheck
pnpm exec eslint bots/bebu --max-warnings 0
pnpm exec prettier --check bots/bebu
pnpm --filter @platform/bot-bebu generate         # after changing bot.manifest.json
pnpm --filter @platform/bot-bebu glyphs           # after changing the fonts (regenerates glyphs.generated.ts)
node bots/bebu/scripts/render-samples.mjs <out-dir>   # after build; the 2x PNGs to look at
pnpm contract-test bots/bebu                      # the contract checks (needs Docker); --local runs without it
```

The Postgres integration suite (`test/store.integration.test.ts`) runs the SQL against a real database when `TEST_DATABASE_URL` is set. Run it before a change to `src/store.ts`; without a database the SQL is not exercised.

## When extending this bot

- A new command: add it to `src/commands.ts` with a pt-BR description of at most 100 characters, no permission gate, no operator behaviour. Add its handler in `src/index.ts` and its image or text path in `src/images.ts` (or `src/help.ts`). Update `test/commands.test.ts`, the README and this file.
- A new config field: edit `bot.manifest.json`, run `pnpm generate`, and read it through `ctx.config.forGuild` (or `global`), never from env (root rule 2).
- A new number on the images: change the model (`src/model.ts`), the component and its size, the alt text and the text fallback together, then update the outline tests.
- A shared render change: it belongs in `@platform/render` (`sdks/render`), not here. pago uses the same package; its outline snapshots must not change.
