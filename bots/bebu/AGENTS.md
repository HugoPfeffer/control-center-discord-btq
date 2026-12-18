# AGENTS.md: bebu

Bot-specific guidance for coding assistants. The platform-wide rules are in the root `AGENTS.md` and `docs/02-bot-contract.md`; this file covers only what is particular to `bebu`. The plan and its decisions are in `docs/17-bebu-plan.md` (D-54, D-55, D-56).

## What it does

bebu watches each server it is in. For every member it counts two things: the time spent in voice channels, and the number of messages sent. It keeps per member and per day in the guild's timezone, and nothing else. Two commands draw the numbers with the Botequeiros design: `/btq-leaderboard` (the ranking of the server as `ranking.png`) and `/btq-profile` (one member's card as `perfil.png`, the caller's or the one named in `membro`). `/btq-help` explains what is counted, in an ephemeral embed. All member-facing text is Brazilian Portuguese.

## Invariants

1. **Counts only, never content.** The bot never reads, stores or logs message content. A message is one row increment for its author on today's row. The `messageCreate` listener filters first (`isCountedMessage` in `src/tracker.ts`); the content is never read.
2. **Bots and bebu's own messages never count.** Messages from bots, webhooks and system messages, and messages sent by bebu itself, are dropped by `isCountedMessage`. Voice time of a bot account is not counted either (`counting` in `src/tracker.ts`), and neither is time in the guild's AFK channel.
3. **No log line carries a message, a display name or alt text.** Logs carry ids, counts, reasons and timings. Errors are logged by name (`errorName`), never with the message text. The tests check this for the image commands (`expectNoNamesInLogs` in `test/images.test.ts`).
4. **Members' commands only.** Commands are for the people who use the bot: no `default_member_permissions`, no operator command, and no command that shows or changes a setting (root rule 12). Settings are the four config fields below, edited in the Control Center. `/btq-help` shows no setting. `test/manifest.test.ts` and `test/commands.test.ts` fail if a command gains a permission gate or a settings option.
5. **Render rules (D-49, D-54).** The images are built from the Botequeiros tokens in `src/render/tokens.ts` and drawn by `@platform/render` at 2x (`SCALE`). The Leaderboard sits on a filled plate (`PLATE`, adaptation 1 of the plan), and the `shadow-plate` blur is dropped (adaptation 2). Names are uppercased in pt-BR and filtered through the generated glyph table (`src/render/text.ts`), so emoji and CJK never reach Satori as boxes. Numbers use a dot for thousands; durations are whole hours in the table and `1.284h 32min` on the card.
6. **The images fall back to text, never to silence.** Every failure after the defer (no Attach Files, too large, render error, full queue, send failure) becomes an embed with the same numbers, the reason is logged by name, and nothing rethrows (`sendFallback` in `src/images.ts`).
7. **Gateway events, no privileged intent.** The manifest asks for `Guilds`, `GuildVoiceStates` and `GuildMessages` only. Names come from REST (`members.fetch` with `force`), so `GuildMembers` is not needed. The manifest test fails if `MessageContent` or `GuildMembers` appears.
8. **Time is folded, not guessed.** Open voice sessions are folded into `activity_days` every 60 s (the `voice-checkpoint` job), on shard resume, and on shutdown (`onShutdown` flushes every session). Nothing before the process started is ever folded: every fold and close passes the service's `bootAt` as `notBefore`, so a session row left over from the last run cannot count the downtime on any path (a leave event, a checkpoint, a shutdown), even when the startup cleanup (`dropStaleSessions`) fails. While the gateway is down (`shardDisconnect`, `shardReconnecting`) the checkpoint folds nothing; the resume reconcile catches up.
9. **Days are in the guild's timezone.** `dayKey` and `periodWindow` in `src/period.ts` decide the day. "Último mês" is the 30 days ending yesterday, in that timezone (D-56). Changing the timezone moves the boundary from then on; stored days stay as they are.

## Configuration

| Key                | Scope  | Default             | What                                                                                                 |
| ------------------ | ------ | ------------------- | ---------------------------------------------------------------------------------------------------- |
| `rankBy`           | guild  | `voiceTotal`        | The number that orders the leaderboard and the position on the profile. `messagesMonth` and friends. |
| `cooldownSeconds`  | guild  | `10`                | Wait between two `/btq-leaderboard`, or two `/btq-profile`, per member. `0` turns it off.            |
| `timezone`         | guild  | `America/Sao_Paulo` | The timezone days are counted in.                                                                    |
| `controlCenterUrl` | global | `""`                | The address `/btq-help` shows. Empty means no link.                                                  |

The Discord token and the application id come from the environment (`DISCORD_TOKEN`, `DISCORD_APPLICATION_ID`); nothing else is read from env.

## Data

`migrations/0001_activity.sql` creates two tables in `bot_bebu`: `activity_days` (one row per member per guild per day: voice seconds and messages) and `voice_sessions` (one row per member in a counting channel, with `counted_until`). Writes are atomic upserts or one transaction (`src/store.ts`). Reads are one aggregate query per command (`loadGuildActivity`). The platform never deletes this data; removing the bot is a manual operation (root rule 5).

## Files

| Path                             | What                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `src/index.ts`                   | Wiring only: `defineBot`, the events, the job, the shutdown hook. Module-level state.                  |
| `src/activity.ts`                | The activity service: the gateway events, the checkpoint and the flush, through the tracker and store. |
| `src/tracker.ts`                 | Pure decisions: `counting`, `voiceTransition`, `reconcilePlan`, `isCountedMessage`.                    |
| `src/store.ts`                   | `ActivityStore` and the Postgres implementation (`createPgStore`), `foldSeconds`.                      |
| `src/period.ts`                  | Day keys, the 30-day window, splitting voice time at midnight in a timezone.                           |
| `src/types.ts`                   | The shared shapes: totals, ranked members, the leaderboard and profile view models.                    |
| `src/model.ts`                   | Ranking order, positions, the view models, the alt texts and the text fallbacks. Pure.                 |
| `src/names.ts`                   | Display names with per-member and total time limits. Never rejects.                                    |
| `src/images.ts`                  | The two image commands: guards, cooldown, defer, read, names, render in the queue, send, fallback.     |
| `src/cooldown.ts`                | The per-member, per-command cooldown (in memory).                                                      |
| `src/help.ts`                    | `/btq-help`, the ephemeral embed.                                                                      |
| `src/commands.ts`                | `buildCommands()`: the three slash commands.                                                           |
| `src/replies.ts`                 | Every fixed pt-BR text, the alt and embed limits, the brand colour.                                    |
| `src/render/`                    | Tokens, fonts, text filter, format helpers, components, `warmBebuRenderer`. `index.ts` is the entry.   |
| `src/render/glyphs.generated.ts` | The glyph coverage table. Regenerate with `pnpm glyphs`.                                               |
| `assets/fonts/`                  | Six Barlow faces with SHA-256 hashes and the OFL note.                                                 |
| `assets/design/bolhas.json`      | The bubble texture, read by `src/render/components/Bubbles.ts` (its data is inlined there).            |
| `scripts/glyph-coverage.mjs`     | Builds `glyphs.generated.ts` from the font files.                                                      |
| `scripts/render-samples.mjs`     | Writes sample PNGs of both images for review, with invented members. Needs `dist/`.                    |
| `bot.manifest.json`              | The manifest: intents, the four fields, the capabilities (`scheduler`, `guildOverrides`).              |
| `src/config.generated.ts`        | Generated from the manifest by `pnpm generate`. Do not edit.                                           |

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
