# 18. bebu Fechando Bar: a scheduled voice drop, audio uploads and the transcoder

Last updated 2026-12-21. Status: approved by the operator 2026-12-21 (every recommended default, plus the operator's own transcoder design), decisions D-57, D-58, D-59 and D-60 (from the final review). Owner: Hugo. This file is the shared contract for every agent working on the feature. Read it whole before touching code.

## What it does

Every day at a configured local time (default 02:00), bebu looks at each server's voice channels for members on a watched list. If it finds one, it joins the channel with the most watched members, plays one audio clip, and leaves. The operator manages the time, the watched members and a library of clips in the Control Center. Clips are uploaded there as mp3, ogg or wav. The control plane converts each upload once, in a short-lived `transcoder` container, to Ogg Opus at 48 kHz with even loudness, and stores only the result. bebu plays that file as it is, with no ffmpeg and no encoder.

## Rulings (2026-12-21)

The operator's brief, minus what the repository rules forbid, with the answers to the 18 questions. Each line is a rule now.

| #   | Topic                     | Rule                                                                                                                                                                                                                                                                                                                                                                                        |
| --- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Manual run                | No slash command (root rule 12, D-42, contract section 3). A guild config field `fechandoBarTestRun` (integer): changing it and saving plays now in that server. It ignores `fechandoBarEnabled` and the once-per-day guard, and still follows the watched list. It fires only on a live config push whose resolved value for that guild differs from the previous push. Never at startup.  |
| R2  | Last run in the dashboard | Not in v1. Each run writes one JSON log line (`fechando bar run`) and one row in `bot_bebu.fechando_bar_runs`. A generic bot status surface is OD-27.                                                                                                                                                                                                                                       |
| R3  | Clip library              | Uploaded in the Control Center through a generic `audio` widget (D-58). Platform media widened to audio (D-57).                                                                                                                                                                                                                                                                             |
| R4  | Formats and conversion    | Uploads are mp3, ogg or wav up to 10 MiB. The control plane runs a one-shot `transcoder` container per upload (D-57). It stores only Ogg Opus, 48 kHz stereo, loudness normalised to -16 LUFS, and rejects anything over 5 minutes. bebu keeps `mem_limit: 256m`.                                                                                                                           |
| R5  | The attached clip         | Nothing audio is committed: the repository and images are public. The operator uploads `fechando-porta` once after deploy. Until then runs end as `skipped_no_audio`.                                                                                                                                                                                                                       |
| R6  | Voice library             | `@discordjs/voice@0.19.2` as a direct bebu dependency (it brings `prism-media` and `@snazzah/davey` for DAVE). This is a recorded exception to "bots import discord.js only through the SDK" (D-55, D-59). Python gap: OD-26.                                                                                                                                                               |
| R7  | Timezone                  | The existing guild field `timezone`. It drives both the activity day boundary and the drop; its help text says so.                                                                                                                                                                                                                                                                          |
| R8  | Trigger window            | A job every 30 s. A guild's run for local date `d` is due when now is in `[T(d), T(d) + 5 min)`, where `T(d)` is the first instant whose local wall time in the guild's timezone is at or after `HH:MM` on `d`. Both today and yesterday (local) are checked, so 23:58 still fires at 00:01. A trigger in a skipped DST hour fires at the transition instant. No catch-up after the window. |
| R9  | Scope                     | `fechandoBarClips` and `fechandoBarSelection` are global (one library for every server). `fechandoBarEnabled`, `fechandoBarTime`, `fechandoBarWatched` and `fechandoBarTestRun` are guild-scoped.                                                                                                                                                                                           |
| R10 | Eligible channels         | Voice channels only (no stage channels, no AFK channel), where bebu has View Channel, Connect and Speak, and that are not full (`userLimit > 0` and every connected user, bots included, at or over it, as Discord counts) unless bebu has Move Members.                                                                                                                                    |
| R11 | Channel choice            | Qualifies with at least one watched non-bot member (muted and deafened count). Pick most watched members, then most humans, then the channel list order (category position, then channel position, channels without a category first), then lowest id.                                                                                                                                      |
| R12 | Stored data               | No channel ids or names are stored (D-56 holds). The row keeps dates, the outcome code and the clip name. The channel id appears only in the log line.                                                                                                                                                                                                                                      |
| R13 | Missing clip              | If a chosen clip's file is gone (404) or unreadable, try another enabled clip of the same candidate set, then of all enabled clips; if none can be read, the outcome is `failed_clip_missing`.                                                                                                                                                                                              |
| R14 | Dashboard inputs          | Time is a pattern-checked text input (`HH:MM`). Weekdays and weeks are lists of dropdowns; bebu ignores duplicates.                                                                                                                                                                                                                                                                         |
| R15 | Defaults kept from brief  | One channel per run. Scheduled mode falls back to a random enabled clip when nothing matches. An empty watched list never triggers. Only humans count. Clip rules match the local date the run is for (a 02:00 Saturday run is Saturday). A deleted clip takes its rules with it (rules live on the clip).                                                                                  |
| R16 | Image                     | `platform/transcoder` is our own image (Alpine plus ffmpeg), built and published by `ci.yml` like the others and pulled by the deploy. Compose declares it under a profile that never starts.                                                                                                                                                                                               |
| R17 | Loudness                  | `loudnorm` to -16 LUFS integrated, -1.5 dBTP, LRA 11, single pass.                                                                                                                                                                                                                                                                                                                          |
| R18 | Originals                 | Not kept. Only the Opus file is stored.                                                                                                                                                                                                                                                                                                                                                     |

## Architecture

```
Control Center (dashboard)                      control plane                               transcoder (one-shot)
  audio widget ── POST /api/v1/media ──────────► sniff mp3|ogg|wav, ≤10 MiB
   (raw body)                                     queue (one at a time)
                                                  Docker API: create ─ attach stdin/stdout ─ start ──► ffmpeg pipe:0 → pipe:1
                                                  ◄──────────────── Ogg Opus bytes ──────────── exit; wait; remove
                                                  parse Ogg: OpusHead, duration ≤ 300 s
                                                  platform.media (sha256 of the Opus bytes)
  ◄── 201 { id, url: PUBLIC_URL/media/<sha>.ogg, contentType: audio/ogg, size, durationSeconds }
  config save: fechandoBarClips[i].audio = url ── push ──► bebu

bebu
  job fechando-bar (30 s) ─► schedule.ts (pure: due dates) ─► store.claimScheduledRun(guild, date)
  onConfigChange ─► fechandoBarTestRun changed? ─► test run (no claim)
  routine (detached, one per guild, AbortSignal)
    ├─ snapshot.ts: channels → choose.ts (pure) → channel or skip reason
    ├─ clips.ts (pure): mode, rules, random → ordered candidates
    ├─ ctx.media.fetch(url) → bytes, sha256 checked (SDK, D-58)
    ├─ voice.ts: @discordjs/voice join → play OggOpus → Idle | humans gone | cap → destroy
    └─ store.recordOutcome + log line
  onStopping (D-60): abort running routines, wait ≤ 1.5 s, while the gateway is still up
```

## Part 1: platform media and the transcoder (D-57)

### Upload endpoint changes (`platform/control-plane/src/media/media.ts`, `src/http/app.ts`)

- `sniffMedia` learns three input audio types, keeping the four image types:
  - `audio/mpeg`: `ID3` at offset 0, or an MPEG audio frame sync (`bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0`). Check it after JPEG (`ff d8 ff` cannot match frame sync, since `0xd8 & 0xe0 === 0xc0`).
  - `audio/ogg`: `OggS` at 0.
  - `audio/wav`: `RIFF` at 0 and `WAVE` at 8 (`RIFF` plus `WEBP` stays `image/webp`).
- Body limit rises to 10 MiB (`MEDIA_MAX_BYTES_AUDIO = 10_485_760`) for the route. Images keep 5 MiB, enforced in the handler after sniffing (413 with the existing image message). Audio over 10 MiB answers 413 with an audio message.
- `MEDIA_UPLOAD_CONTENT_TYPES` adds `audio/mpeg`, `audio/mp3`, `audio/ogg`, `audio/wav`, `audio/x-wav`, `audio/wave`, `video/mpeg` (browsers label `.mpeg` that way). The type is still read from the bytes.
- An audio upload goes through the `Transcoder` (below). Its output must be a valid Ogg Opus stream (`OggS` with an `OpusHead` packet). Its duration is read from the last page's granule position minus the pre-skip, over 48 000. Over 300 s answers 422 `{ error: "Clip is longer than 5 minutes." }`. A conversion failure answers 422 `{ error: "Could not convert this audio file." }`; a timeout or a missing image answers 503 `{ error: "Audio conversion is unavailable." }`. Every failure is logged by name and code, never with file bytes.
- The stored media row holds the Opus bytes; the id is the SHA-256 of those bytes; the content type is `audio/ogg`; the extension is `ogg`. The original is discarded.
- The 201 body gains an optional `durationSeconds` (number, audio only). The OpenAPI (`platform/control-plane/openapi/`) gains the audio types, the `ogg` extension in the file pattern, `durationSeconds`, and the 422 and 503 answers. Regenerate the dashboard's types.
- `MEDIA_FILE` and `MEDIA_PATH` accept `ogg`, so the D-48 sweep keeps referenced clips and deletes unreferenced ones exactly as it does images. `GET /media/<sha>.ogg` serves `audio/ogg` with the D-48 headers.
- Event `media.uploaded` gains `durationSeconds` for audio.

### The transcoder (`platform/control-plane/src/media/transcoder.ts`)

```ts
export interface TranscodeResult {
  bytes: Buffer; // Ogg Opus
  durationSeconds: number;
}
export interface Transcoder {
  /** Converts one audio file. Rejects with TranscodeError { code: 'invalid' | 'too_long' | 'unavailable' | 'timeout' }. */
  transcode(input: Buffer, signal?: AbortSignal): Promise<TranscodeResult>;
}
```

Three implementations, chosen in `src/index.ts` from env:

1. `DockerTranscoder` (production, compose e2e): uses the Docker Engine API over the socket the control plane already mounts. New calls on `DockerClient` (keep the "no dependency" style of `src/docker/client.ts`):
   - `POST /containers/create` with `Image: TRANSCODER_IMAGE`, `Cmd` fixed (below), `User: "65534:65534"`, `AttachStdin/AttachStdout/AttachStderr: true`, `OpenStdin: true`, `StdinOnce: true`, `Tty: false`, `NetworkDisabled: true`, `Labels: { "platform.transcoder": "1" }`, and `HostConfig: { NetworkMode: "none", ReadonlyRootfs: true, Memory: 268435456, MemorySwap: 268435456, NanoCpus: 1000000000, PidsLimit: 64, CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges"], AutoRemove: false, Tmpfs: { "/tmp": "size=16m" } }`.
   - `POST /containers/{id}/attach?stream=1&stdin=1&stdout=1&stderr=1` as a hijacked connection (`Connection: Upgrade`, `Upgrade: tcp`, Node's `upgrade` event), then `POST /containers/{id}/start`, then write the input and half-close the socket (`socket.end()`), so ffmpeg sees EOF. Read the multiplexed stdout/stderr frames with the existing demultiplexer. Cap stdout at 16 MiB and stderr at 64 KiB.
   - `POST /containers/{id}/wait`, then `DELETE /containers/{id}?force=1` in a `finally`. A 30 s timeout kills (`POST /kill`) and removes it, and answers `timeout`.
   - Exit code non-zero means `invalid`. The image missing (404 on create) means `unavailable`.
   - At startup the control plane removes leftover containers labelled `platform.transcoder` (a crash mid-upload).
   - Uploads are serialised: one conversion at a time, a queue of at most 4; a fifth answers 503.
2. `LocalFfmpegTranscoder` (dev stack, tests when ffmpeg is on PATH): spawns `ffmpeg` with the same arguments, same limits and timeout.
3. `OpusPassthroughTranscoder` (dev stack without ffmpeg): accepts input that is already Ogg Opus, returns it unchanged with its duration, and answers `unavailable` for anything else.

The ffmpeg arguments, identical in every implementation (exported as `FFMPEG_ARGS`):

```
-hide_banner -loglevel error -i pipe:0 -map 0:a:0 -vn -sn -dn -map_metadata -1
-t 301 -af loudnorm=I=-16:TP=-1.5:LRA=11 -ar 48000 -ac 2
-c:a libopus -b:a 96k -application audio -fflags +bitexact -flags:a +bitexact -f ogg pipe:1
```

`-t 301` bounds the work; the parsed duration decides the 5-minute rule.

Env, control plane: `TRANSCODER_IMAGE` (for example `ghcr.io/hugopfeffer/control-center-discord-btq/transcoder:<tag>`). Set means `DockerTranscoder`. Unset means `LocalFfmpegTranscoder` when `ffmpeg` is on PATH, else `OpusPassthroughTranscoder`. Log which one at startup.

### The image (`platform/transcoder/Dockerfile`)

```dockerfile
FROM alpine:3.23
RUN apk add --no-cache ffmpeg
USER 65534:65534
ENTRYPOINT ["ffmpeg"]
```

The control plane passes only the arguments above. Pin the Alpine tag the repository already uses elsewhere if any; otherwise the current 3.x. `ci.yml` discovers `platform/*/Dockerfile` already, so the image builds and publishes with the others. A `transcoder` service in `deploy/compose.yaml` with `profiles: ["tools"]` and no command makes the deploy pull it (`deploy.sh` must include it in the pull list) and never start it. The control plane's environment gets `TRANSCODER_IMAGE: ${IMAGE_PREFIX:-…}/transcoder:${TAG:-main}`, so a rollback also rolls the transcoder back.

## Part 2: the `audio` widget and media fetch (D-58)

### Rules file and contract tests

`platform/protocol/config-schema.rules.json`: `x-ui.widget` enum gains `audio`, and `widgets.audio`:

```json
"audio": {
  "rule": "x-ui.widget \"audio\" goes on a string property whose pattern is exactly audioPattern, or exactly the optional form ^$|<audioPattern body>. The value is a URL the Control Center's upload returned (D-57). Bots fetch it with the SDK's media.fetch.",
  "audioPattern": "^(https?://[^/\\s]+)?/media/[0-9a-f]{64}\\.ogg$",
  "optionalAudioPattern": "^$|^(https?://[^/\\s]+)?/media/[0-9a-f]{64}\\.ogg$",
  "maxDurationSeconds": 300
}
```

`platform/contract-tests/src/static-checks.ts`: a property with widget `audio` must be `type: "string"` with one of the two patterns; otherwise fail with the property path. Add cases to its tests. The contract version stays `1` (the D-43 precedent: optional, additive).

### Dashboard (`platform/dashboard`)

- `x-ui.widget: "audio"` renders, at any depth (top level and inside array items): a read-only URL text, an "Upload audio" button (file input `accept=".mp3,.mpeg,.ogg,.oga,.opus,.wav,audio/*"`), a preview player, and the duration once known. Factor the existing image upload in the embed controls into a shared upload helper; do not copy it.
- The client checks extension or type loosely (never `file.type` alone: `.mpeg` arrives as `video/mpeg`) and size ≤ 10 MiB, then sends the raw body to `POST /api/v1/media` like images. It shows the server's error text on 413, 415, 422 and 503, and a "Converting…" state while waiting.
- The preview fetches the URL into a Blob and plays it through an object URL (the `/media` route has no Range support), revoking the object URL on change and unmount.
- `platform/dashboard/README.md` (the UI spec) lists the widget. Add unit tests and extend the Playwright flow only if the dev stack can serve an Opus upload (it can with `OpusPassthroughTranscoder` and a tiny Ogg Opus fixture).

### SDK (`sdks/typescript`)

- `BotContext.media.fetch(url: string, opts?: { signal?: AbortSignal; maxBytes?: number }): Promise<Buffer>`. It accepts only a URL whose path is `/media/<sha256>.<ext>` (`ogg`, `png`, `jpg`, `gif`, `webp`), fetches `${PLATFORM_URL}/media/<sha256>.<ext>` (the internal address, never the stored host), refuses more than `maxBytes` (default 16 MiB), checks the SHA-256 of the body against the name, and caches results in memory by sha256 (an LRU of 32 MiB total). Errors are a `MediaFetchError` with `code: 'bad_url' | 'not_found' | 'too_large' | 'mismatch' | 'network'`.
- `x-ui` typing includes `audio`. Codegen comments mention the widget.
- Python gap: OD-26.

## Part 3: bebu 0.2.0 (D-59)

### Configuration (`bots/bebu/bot.manifest.json`, group `Fechando Bar`)

| Key                    | Scope  | Shape and default                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fechandoBarEnabled`   | guild  | boolean, `false`. "Play a clip every day at the time below."                                                                                                                                                                                                                                                                                                     |
| `fechandoBarTime`      | guild  | string, pattern `^([01][0-9]\|2[0-3]):[0-5][0-9]$`, `"02:00"`. Local time in this server's `timezone`.                                                                                                                                                                                                                                                           |
| `fechandoBarWatched`   | guild  | array of string, each pattern `^[0-9]{17,20}$`, `maxItems: 50`, `[]`. Help: Discord user ids (Developer Mode, right click, Copy User ID); an empty list never plays.                                                                                                                                                                                             |
| `fechandoBarTestRun`   | guild  | integer, `minimum: 0`, `maximum: 1000000`, `0`. Help: change this number and save to play now in this server, ignoring the switch and the daily limit. Restoring a revision with another number also plays.                                                                                                                                                      |
| `fechandoBarSelection` | global | enum `random`, `scheduled`; `random`. Help: scheduled picks among clips whose rules match the day, else any enabled clip.                                                                                                                                                                                                                                        |
| `fechandoBarClips`     | global | array, `maxItems: 30`, `[]`; items `{ name, enabled, audio, weekdays, weeksOfMonth }`, `additionalProperties: false`, all required. `name`: string 1–60. `enabled`: boolean. `audio`: string, widget `audio`, `audioPattern`. `weekdays`: array of enum `seg, ter, qua, qui, sex, sab, dom`, `maxItems: 7`. `weeksOfMonth`: array of integer 1–5, `maxItems: 5`. |

`timezone` help gains: "Also the timezone of the Fechando Bar time." `manifest.test.ts` pins the new list on purpose; the manifest test also fails if any command or permission gate appears (unchanged). Version `0.2.0` in the manifest and `package.json`.

### Data (`bots/bebu/migrations/0002_fechando_bar.sql`)

```sql
create table fechando_bar_runs (
  guild_id            text primary key,
  last_scheduled_date date,
  last_run_at         timestamptz,
  last_outcome        text,
  last_clip           text,
  updated_at          timestamptz not null default now()
);
```

- `claimScheduledRun(guildId, localDate)`: `insert … on conflict (guild_id) do update set last_scheduled_date = excluded.last_scheduled_date, updated_at = now() where fechando_bar_runs.last_scheduled_date is distinct from excluded.last_scheduled_date returning 1`. One row means claimed; none means already ran that date. Claimed before the routine starts, so a crash mid-play does not replay that date.
- `recordOutcome(guildId, { at, outcome, clipName })` upserts the last three columns. Both are in the `ActivityStore`-style interface with the in-memory test store, and the Postgres integration suite covers both.

### Pure modules (each with its own test file)

- `src/fechando/schedule.ts`: `parseTime("HH:MM")`, `localDate(instant, tz)`, `triggerInstant(date, hhmm, tz)` (first instant whose local wall time is at or after `hhmm` on that date; handles gaps and repeats), `dueDates(now, hhmm, tz, graceMs = 300_000)` returning the local dates (yesterday, today) whose window contains `now`. Reuse `src/period.ts` helpers where they fit. Tests with a fake clock: São Paulo (no DST), Europe/Lisbon spring gap (trigger 01:30 on the last Sunday of March fires at 02:00 local, the transition instant) and autumn repeat (01:30 fires once), 23:58 firing at 00:01 for yesterday, a restart at T+30 s still due, T+5 min not due.
- `src/fechando/choose.ts`: `chooseChannel(snapshot, watched)` → `{ channelId, watchedCount, humanCount } | { skip: 'no_watched_in_voice' }` with the eligibility and order rules R10 and R11. Tests cover brief scenarios 1–7 and every tie-break, full channels, missing View Channel, stage and AFK channels.
- `src/fechando/clips.ts`: `weekOfMonth(day) = ceil(day / 7)`, `weekdayKey(date)`, `clipMatches(clip, date)` (no rules = every day; weekdays only; both when both), `orderCandidates(clips, mode, date, random)` → enabled clips, deduplicated rules, in the order to try (matching ones shuffled first in scheduled mode, then the rest; all shuffled in random mode). Inject `random: () => number`. Tests cover scenarios 9 and 10, duplicates, week 5, and a clip removed from the list.
- `src/fechando/ogg.ts`: `oggOpusDuration(bytes)` (same algorithm as the control plane; a copy is fine because bots never import control-plane code) for the playback cap.

### The routine (`src/fechando/routine.ts`)

`runFechandoBar(deps, guildId, { mode: 'scheduled' | 'test', date })`:

1. Per guild lock (an in-memory `Set`); a second run while one is active ends as `skipped_busy` with a log line, no store write for test runs.
2. Read config fresh (`ctx.config.forGuild(guildId)`). Empty watched list: `skipped_no_watched_configured`.
3. Snapshot the guild from the gateway cache (`src/fechando/snapshot.ts`, the only module that touches discord.js objects besides `voice.ts`): voice channels, AFK id, bebu's permissions per channel (`permissionsFor(guild.members.me)`), members from `guild.voiceStates.cache` with `isBot`. If bebu is already in a voice channel in that guild, that presence is a leftover (bebu plays nothing else, and the lock rules out a live run): log `fechando bar stale voice presence` and go on; the join moves bebu and the run leaves at the end.
4. `chooseChannel`; no channel: `skipped_no_watched_in_voice`.
5. Candidates from `orderCandidates`; none: `skipped_no_audio`.
6. Fetch the first candidate that `ctx.media.fetch` returns (R13); none: `failed_clip_missing`.
7. Play through the `VoicePort` (`src/fechando/voice.ts`): join with `selfDeaf: true`, wait for Ready (15 s), play the Ogg Opus as `StreamType.OggOpus` (no inline volume), finish on Idle, or when no human is left in the channel (checked every second), or at the cap `min(duration + 10 s, 6 min)`, or on abort. Always destroy the connection in `finally`. Outcomes `played`, `stopped_empty_channel`, `stopped_cap`, `failed_voice` (error logged by name).
8. Scheduled runs record the outcome; test runs record it too (so the row shows the last thing that happened) but never touch `last_scheduled_date`. Log `fechando bar run` with `{ guildId, mode, date, outcome, channelId?, clip?, durationMs }`. No member ids or names in logs.

Wiring (`src/index.ts`): a second job `{ name: 'fechando-bar', everyMs: 30_000 }` that, for each guild in the client cache with `fechandoBarEnabled` and a non-empty watched list, computes `dueDates`, claims, and starts the routine detached (tracked in a set of promises). While the gateway is down (`shardDisconnect`, `shardReconnecting`, until `shardReady` or `shardResume`) the job claims nothing, so a short reconnect inside the window does not cost the day. `onConfigChange(previous, next)` resolves `fechandoBarTestRun` per cached guild in both documents and starts a test run for each guild where it changed. `onStopping` (D-60) aborts every running routine and waits for them at most 1.5 s, while the gateway can still carry the leave; `onShutdown` runs the existing activity flush. At startup log `generateDependencyReport()` once at debug level, and one info line saying whether the voice dependencies loaded.

Tests: the routine with a fake `VoicePort`, fake media fetch and the in-memory store, covering brief scenarios 1–8, 11 (config read fresh each tick), 12 (claim persists across a new service instance), 13 (DST), and R1 (startup never fires; same value never fires; a changed value fires once and ignores `fechandoBarEnabled`). Scenario 14 of the brief no longer applies (no command); `commands.test.ts` keeps asserting exactly three commands and no permission gate.

### Docs to update with the code

- `bots/bebu/AGENTS.md` (what it does, invariants 4 and 7 unchanged, a new invariant for the drop, the config table, data, files) and `bots/bebu/README.md`.
- `docs/01-architecture.md` (transcoder), `docs/02-bot-contract.md` (the `audio` widget, `media.fetch` is SDK-side), `docs/03-config-model.md` (widget list), `docs/04-data-model.md` (`fechando_bar_runs`), `docs/05-dashboard.md`, `docs/06-operations.md` (the transcoder service row, `TRANSCODER_IMAGE`), `platform/dashboard/README.md`.

## Milestones

| #   | Scope                                                                                                                            | Done when                                                                                                                                             |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0  | This plan, D-57 to D-59, OD-26 and OD-27                                                                                         | Committed.                                                                                                                                            |
| M1  | Control plane: sniffing, limits, `Transcoder` and its three implementations, Docker client calls, OpenAPI; `platform/transcoder` | Control plane tests green, including the Docker transcoder against a fake socket server and, when podman or Docker is available, one real conversion. |
| M2  | Rules file, contract tests, dashboard widget, SDK `media.fetch` and typing                                                       | Contract-tests, dashboard and SDK tests green; dashboard renders the widget inside an array item.                                                     |
| M3  | bebu 0.2.0: manifest, migration, store, pure modules, routine, voice, wiring                                                     | bebu tests green; `pnpm contract-test bots/bebu` passes 10/10.                                                                                        |
| M4  | Compose, deploy pull list, e2e, docs                                                                                             | `pnpm check`, `pnpm generate:check`, the compose e2e upload path, and the docs listed above.                                                          |
| M5  | After deploy, by the operator                                                                                                    | Upload `fechando-porta`, set the watched list, change `fechandoBarTestRun` in Botequeiros with a watched member in voice, hear it, read the log line. |

## Risks

- DAVE and the musl binary of `@snazzah/davey`: if the prebuilt binary does not load on `node:26-alpine`, the routine ends as `failed_voice`, which the startup line makes visible. The fallback is a `node:26-slim` base for bebu.
- bebu's memory: the projected 200–215 MB plus a voice connection (an estimated 5–15 MB). Read `docker stats` during the M5 play. Raise to 320m only if the peak passes about 230 MB.
- Voice cannot be tested in CI or the dev stack. The `VoicePort` is faked in tests, and M5 is the only end-to-end check.
- A restored config revision can point at a swept clip (D-48's accepted cost); R13 covers it.
