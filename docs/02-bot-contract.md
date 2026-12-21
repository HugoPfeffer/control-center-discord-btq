# Bot contract

Last updated 2026-12-09. This is the most important document in the repository. Anything that can be checked here is checked by `platform/contract-tests`.

The dashboard uses the VM’s public HTTPS IP origin (D-41). The bot-facing URLs below use Compose service names on the internal network.

The contract has four layers:

1. **Manifest.** A file the bot ships describing itself.
2. **Protocol.** HTTP endpoints the bot serves to the control plane, and one endpoint the control plane serves to bots.
3. **Behaviour.** Rules about logging, shutdown, data, commands and config that the protocol cannot express.
4. **Repository shape.** What a bot folder must contain, including the coding-assistant files.

The SDK implements layers 1 to 3 on the bot's behalf. Bot authors write feature code against the SDK and fill in the manifest. The contract tests run against a built bot image, so they test the SDK and the bot together and do not care which language either is written in.

## 1. Manifest

File: `bots/<id>/bot.manifest.json`. Also served at `GET /v1/manifest`. The served copy must be byte-equal in content to the file; the SDK reads the file and serves it.

```jsonc
{
  "contractVersion": "1",
  "id": "cs2-tracker", // [a-z0-9-]{2,32}, unique, matches folder, compose service and label
  "name": "CS2 Map Tracker",
  "description": "Tracks Active Duty map rotation per server.",
  "version": "0.1.0", // bot's own semver, shown in dashboard
  "runtime": { "language": "typescript", "sdkVersion": "0.1.0" },
  "discord": {
    "intents": ["Guilds"], // discord gateway intents, declared so the dashboard can show them and the test can flag privileged ones
    "installScope": "private", // the only allowed value in stage 1
  },
  "configSchema": {/* JSON Schema 2020-12, see 03-config-model.md */},
  "capabilities": {
    "scheduler": true, // bot runs in-process scheduled jobs
    "guildOverrides": true, // bot has at least one guild-scoped config field
  },
}
```

Rules:

- `id` is the single identifier. Folder name, compose service name, container label `platform.bot.id`, Postgres schema `bot_<id with - replaced by _>`, and Postgres role must all derive from it.
- `configSchema` must be a valid JSON Schema 2020-12 object schema with `additionalProperties: false` at the top level, and every top-level property must carry `x-scope`. See [03-config-model.md](03-config-model.md).
- A string property with `x-ui.widget: "audio"` (`widgets.audio` in `config-schema.rules.json`, D-58) holds a `/media/<sha256>.ogg` URL from the Control Center: an uploaded clip, converted to Ogg Opus (D-57). A bot reads it with its SDK's `media.fetch`, which takes only the path, fetches it from `PLATFORM_URL`, checks the SHA-256 against the name and caches by hash; never from the stored host. `/media` is outside this protocol, which lists only what the control plane sees. The Python SDK gap is OD-26.
- No secrets in the schema. A property named like a secret, or carrying `format: password`, fails the contract test. Secrets come from the env file, never from config.
- Privileged intents (`GuildMembers`, `GuildPresences`, `MessageContent`) are allowed but the contract test prints a warning, and the dashboard shows a badge, because they must also be enabled in the Discord developer portal.

## 2. Protocol

### 2.1 Bot side

The bot serves HTTP on port `8080` on the internal network. Every request from the control plane carries `Authorization: Bearer <PLATFORM_BOT_TOKEN>`. Requests without it get `401`. The token is per bot and comes from the bot's env file.

| Method and path     | Purpose                                                                                                                                                                           | Response                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `GET /v1/manifest`  | Identity and schema.                                                                                                                                                              | The manifest.                                                                          |
| `GET /v1/health`    | Liveness and status. Must answer within 1 s even while the bot is busy.                                                                                                           | See below.                                                                             |
| `GET /v1/guilds`    | Guilds the bot is currently in, from the gateway cache. The dashboard needs this to offer per-guild overrides. Open decision OD-17: what it returns while the gateway reconnects. | `{ "guilds": [{ "id", "name", "iconUrl" }] }`                                          |
| `POST /v1/config`   | New effective config. Body is `{ "version": n, "global": {...}, "guilds": { "<guildId>": {...} } }`.                                                                              | `200 { "appliedVersion": n }` once applied. `422` with a reason if the bot rejects it. |
| `POST /v1/shutdown` | Begin graceful shutdown. The control plane calls this before `docker stop`.                                                                                                       | `202`. Bot exits 0 within 10 s.                                                        |

Health response:

```json
{
  "status": "ok", // ok | degraded | starting | stopping
  "uptimeSeconds": 1234,
  "configVersion": 7, // the version currently applied, or null before first config
  "discord": { "connected": true, "latencyMs": 42, "guildCount": 2 },
  "checks": { "database": "ok" } // bot may add its own named checks, values ok | fail
}
```

`degraded` means the process is alive but a check failed, for example the gateway is reconnecting. The control plane shows it, does not restart on it, and alerts if it lasts longer than 5 minutes.

### 2.2 Control plane side

| Method and path           | Purpose                                                                                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/bots/:id/config` | Current effective config for the bot. Called by the bot on startup. Same shape as the `POST /v1/config` body. Requires the bot's bearer token. |

That is the whole protocol. If a new need appears, bump `contractVersion`, add the endpoint to both SDKs and the contract tests in one change, and record it in the decision log.

### 2.3 Environment the platform guarantees

| Variable                 | Set by                               | Meaning                                                             |
| ------------------------ | ------------------------------------ | ------------------------------------------------------------------- |
| `BOT_ID`                 | compose                              | Must match the manifest.                                            |
| `DISCORD_TOKEN`          | bot env file                         | The bot's token.                                                    |
| `DISCORD_APPLICATION_ID` | bot env file                         | Needed for command registration.                                    |
| `DATABASE_URL`           | bot env file, written by `provision` | Postgres URL for the bot's role. `search_path` is the bot's schema. |
| `PLATFORM_URL`           | compose                              | `http://control-plane:8080`.                                        |
| `PLATFORM_BOT_TOKEN`     | bot env file, written by `provision` | Shared secret for the bot protocol, used in both directions.        |
| `LOG_LEVEL`              | compose, default `info`              |                                                                     |

Nothing else is guaranteed. Bot-specific secrets go in the same env file and are documented in the bot's `README.md`.

## 3. Behaviour

### Lifecycle

- Startup order: migrations, fetch config, connect to Discord, register commands, become `ok`. If config fetch fails, retry with backoff for up to 60 s, then start with schema defaults and report `degraded`. A bot must not refuse to start because the control plane is down.
- `SIGTERM` or `POST /v1/shutdown`: stop accepting new work, finish in-flight interactions, disconnect from the gateway cleanly, exit 0 within 10 s.
- Crash on unrecoverable errors. Do not swallow fatal errors and keep running half-alive. The platform restarts and alerts; a silent zombie never gets noticed. A gateway close that will not reconnect (a reset token, disallowed intents) is such an error: the bot exits 1. A gateway that is reconnecting is not: health reports `discord.connected: false` and `degraded` until it is back.

### Configuration

- Bot code reads config only through the SDK accessor, never from env, files or its own tables.
- Applying a config change must be non-disruptive: no gateway reconnect, no dropped interactions. If a field cannot be applied live, the bot declares it with `x-restartRequired: true` and the dashboard says so.
- If a change alters slash command definitions, for example choice lists derived from config, the SDK re-registers commands as part of applying the change. The reference case is the CS2 tracker's map pool.
- Everything an operator does to a bot is configuration, edited in the Control Center (D-42). That covers settings and texts, and it covers operator actions: a reset is a season number the operator raises, a correction is an entry in a list. The bot declares each as a field in `configSchema` and reads it like any other. Commands read configuration to do their work, as every handler does through the accessor. What a bot never offers is a slash command for the operator: one that shows its settings, changes them, or stands in for a field.

### Discord

- Slash commands and components only by default. Message content handling is a per-bot decision recorded in the manifest's intents.
- Commands are registered per guild for every guild the bot is in, not globally. Guild registration is instant; global takes up to an hour and does not fit a live-config platform. The SDK registers on startup, on guild join, and on config change.
- Slash commands are for the members who use the bot. A bot registers no operator commands: none gated on a Discord permission (`default_member_permissions`), none that checks for an administrator in handler code, none that sets up, tunes, resets or manages the bot or its data. What an operator needs is a config field (D-42).

### Data

- A bot writes only to its own schema. The role makes anything else fail.
- The bot owns its migrations and runs them at startup. The platform guarantees a single instance per bot, so there is no concurrent-migration problem.
- Key per-guild data by `guild_id` from day one, even if the bot runs in one guild today.
- Expect concurrent interactions from different users. Rows that are read, modified and written back carry `updated_at timestamptz not null default now()`. The write is `update ... set ..., updated_at = now() where <key> and updated_at = $read`, and zero affected rows is a conflict: re-read, then retry or tell the member. See [add-migration](playbooks/add-migration.md). No bot in this repository uses the pattern yet.

### Scheduling

- Scheduled work runs in-process via the SDK scheduler. There is no platform-level cron. The bot declares `capabilities.scheduler: true` so the dashboard can show it.
- Jobs must be idempotent and must tolerate having been skipped while the bot was down. Nothing catches up missed runs.

### Logging

- JSON lines to stdout, one object per line, with at least `ts`, `level`, `msg`, `botId`. Add `guildId`, `userId`, `interactionId` when available.
- Never log tokens, the full interaction payload, or message content.
- Nothing is written to disk inside the container.

## 4. Repository shape

A bot folder must contain:

```
bots/<id>/
  bot.manifest.json
  Dockerfile              # multi-stage, final image non-root, exposes 8080
  README.md               # what it does, commands, extra env vars
  AGENTS.md               # bot-specific guidance for coding assistants, see 11-coding-assistants.md
  CLAUDE.md               # one line: @AGENTS.md
  src/                    # feature code
  migrations/             # owned by the bot, applied at startup
  test/                   # unit tests
```

The template provides all of it. The contract test fails if any file is missing or if `CLAUDE.md` contains anything but the import.

## 5. Contract test suite

Location: `platform/contract-tests`. Input: a built image and a throwaway Postgres. It does not need Discord credentials; the SDK must support `DISCORD_TOKEN=contract-test` which skips the gateway connection and reports `discord.connected: false` with `status: degraded`.

What it checks:

1. Manifest file is valid, `id` matches folder and label, schema is valid and has no secret-like fields.
2. Served manifest equals the file.
3. All protocol endpoints exist, reject missing bearer tokens, and return the documented shapes.
4. Health answers within 1 s under a config push.
5. A config push with a valid body is acknowledged and `configVersion` in health reflects it. An invalid body returns 422 and health is unchanged.
6. Startup with the control plane unreachable still reaches `degraded` within 60 s.
7. `POST /v1/shutdown` leads to exit code 0 within 10 s. A `SIGTERM` sent to a fresh target during startup, before the config fetch completes, also exits 0 within 10 s.
8. Log lines on stdout are valid JSON with the required fields. No line contains the bot token.
9. The container does not run as root, and the repository shape in section 4 is complete.
10. Given a database, the bot stays inside its schema. The runner creates a throwaway role and schema with the same grants `control-plane provision` gives (role with `USAGE` and `CREATE` on its own schema, `search_path` set to it, nothing on `public`) under a name that is never a production name (`ct_<id>_<random>`), hands the bot that `DATABASE_URL`, and after the run asserts: health reported `checks.database: ok`; the `_migrations` table exists in the bot's schema; every `migrations/NNNN_*.sql` file is recorded in it exactly once; the role owns no table outside its schema. Then it drops both, and only what it created in that run. It refuses to run against a database that holds the real `platform` schema. Skipped, and reported as skipped, when the runner has no Postgres to provision in.

CI runs the suite against every bot on every push. A bot that fails the contract does not merge.

Runner: `pnpm contract-test bots/<id>` builds the image from the repository root and runs the container with host networking. `--local` runs the built TypeScript bot as a child process instead and skips the non-root check; use it where Docker is absent. `--postgres-admin-url` points at a Postgres where the runner may create and drop the throwaway role and schema for check 10; CI passes its service container; the URL must be a superuser's, since dropping the throwaway role's objects needs more than `CREATEROLE` on Postgres 16. `--database-url` hands the bot a ready-made URL instead and skips the provisioning and the schema assertions. In contract-test mode the SDK shortens the config-fetch window to 3 s, and it accepts `PROTOCOL_PORT` so several bots can run on one machine; the platform itself never sets that variable (D-36).

## Checking the contract against a real bot

The CS2 tracker and training tracker from `HugoPfeffer/discord-bot-lambda` map onto the contract like this:

| Lambda bot feature                                             | Platform equivalent                                                                                                                                              |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interactions endpoint behind a Lambda URL                      | Gateway connection via the SDK. No inbound HTTP needed.                                                                                                          |
| `maps.yaml` map pool, duplicated into the command choices YAML | One `mapPool` array in the config schema, scope `global`. SDK re-registers `/played` and `/unmark` choices when it changes. One source, edited in the dashboard. |
| DynamoDB tables keyed by `guild_id`                            | Tables in `bot_cs2_tracker` keyed by `guild_id`. Same optimistic concurrency pattern on `updated_at`.                                                            |
| Persistent dashboard message per guild                         | Row per guild holding `dashboard_message_id` and `dashboard_channel_id`. Unchanged.                                                                              |
| EventBridge watcher every minute                               | SDK scheduler, `capabilities.scheduler: true`.                                                                                                                   |
| `/pago-remove` admin-only                                      | No command. A correction is an entry in a guild-scoped config list the operator edits in the Control Center (D-42); `bots/pago` has one as `adjustments`.        |
| Day boundary fixed at UTC                                      | `timezone` config field, scope `guild`, default `UTC`. Per-server override from the dashboard.                                                                   |
| Secrets in `.env` loaded by CDK                                | Bot env file on the VM. Same variables, no CDK.                                                                                                                  |

Nothing in that bot needs a contract feature that is not already here.
