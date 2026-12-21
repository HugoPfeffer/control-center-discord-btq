# Data model

Last updated 2026-12-10.

## Layout

One Postgres 16 container, one database `platform`, and these schemas:

| Schema     | Owner role    | Who connects                                                                                                                                                                                                                                                                        |
| ---------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `platform` | `platform_cp` | Control plane only.                                                                                                                                                                                                                                                                 |
| `bot_<id>` | `platform_cp` | That bot only, as role `bot_<id>` with `USAGE` and `CREATE`; it owns the tables it creates. `<id>` has hyphens replaced by underscores. Postgres 16 does not let a `CREATEROLE` user hand schema ownership to a role it cannot `SET ROLE` to, so the control plane keeps ownership. |

Roles:

- `platform_cp` owns `platform` and has `CREATEROLE` plus the ability to create schemas, because it provisions bots.
- `bot_<id>` has `USAGE` and `CREATE` on its own schema and nothing else. `search_path` is set to its schema on the role, so unqualified table names land in the right place and queries cannot accidentally reach another schema.
- The compose Postgres superuser is used once, by an init script, to create `platform_cp`. It is never used by application code.

Provisioning a bot is an explicit operator step, `docker compose run --rm control-plane provision <id>`, run before the bot container is first started. It creates the schema and role, generates the role password and the protocol token, stores the token in `platform.bots`, and writes `DATABASE_URL` and `PLATFORM_BOT_TOKEN` into `<ENV_DIR>/<id>.env` (`/opt/platform/env` on the VM, `deploy/env/` locally). Compose reads env files only at container creation, which is why this cannot happen lazily at discovery time. It is the one place where the control plane writes to the host filesystem, and it is confined to the env directory. Running it twice is a no-op unless `--rotate-token` is passed. If the env file has lost `DATABASE_URL` or `PLATFORM_BOT_TOKEN`, it fails and asks for `--rotate-token`, because the password cannot be recovered from the database.

## Platform schema

```sql
create table platform.bots (
  id              text primary key,                 -- manifest id
  name            text not null,
  description     text,
  version         text,                             -- bot's own version from manifest
  manifest        jsonb,                            -- last fetched manifest, whole; null until first seen
  protocol_token  text not null,                    -- shared secret for the bot protocol, generated at provision time; this schema is readable only by platform_cp
  state           text not null,                    -- unprovisioned | running | stopped | crash_looping | unknown
  desired_state   text not null default 'running',  -- running | stopped
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null
);

create table platform.bot_health (
  bot_id          text references platform.bots on delete cascade,
  checked_at      timestamptz not null,
  status          text not null,                    -- ok | degraded | starting | stopping | unreachable
  config_version  integer,
  payload         jsonb not null,                   -- raw health response
  primary key (bot_id, checked_at)
);
-- retention: rows older than 7 days are deleted by a control plane job

create table platform.config_revisions (
  id              bigserial primary key,
  bot_id          text references platform.bots on delete cascade,
  version         integer not null,                 -- per bot, monotonic
  guild_id        text not null,                    -- '*' means the global document
  document        jsonb not null,                   -- full document after this change
  changed_by      text not null,                    -- discord user id
  changed_at      timestamptz not null default now(),
  unique (bot_id, version)
);

create table platform.config_current (
  bot_id          text references platform.bots on delete cascade,
  guild_id        text not null,                    -- '*' means the global document; a real guild id otherwise
  document        jsonb not null,
  version         integer not null,
  primary key (bot_id, guild_id)
);

create table platform.config_delivery (
  bot_id          text primary key references platform.bots on delete cascade,
  pushed_version  integer,
  applied_version integer,
  last_push_at    timestamptz,
  last_error      text
);

create table platform.events (
  id              bigserial primary key,
  bot_id          text,                             -- null for platform-level events
  kind            text not null,                    -- container.start | container.die | crash_loop | bot.started_externally | config.saved | config.restored | config.resent | config.applied | config.failed | health.degraded | login | media.uploaded | ...
  payload         jsonb,
  occurred_at     timestamptz not null default now()
);
-- retention: 30 days

create table platform.sessions (
  id              text primary key,
  discord_user_id text not null,
  discord_username text not null,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null
);

create table platform.media (                       -- uploaded embed images and converted audio clips, migration 0002_media.sql (D-48, D-57)
  id              text primary key,                 -- SHA-256 of the bytes, lowercase hex; one row per distinct file
  content_type    text not null,                    -- image/png | image/jpeg | image/gif | image/webp, read from the bytes; audio/ogg for a converted clip
  bytes           bytea not null,
  size            integer not null,                 -- bytes; images at most 5,242,880, clips at most 5 minutes of Opus at 96 kb/s
  created_at      timestamptz not null default now(), -- set again when the same bytes are uploaded again
  used            boolean not null default false    -- set by the sweep once a current configuration references the image
);
-- retention: after every configuration write and hourly, images that no current document references are
-- deleted once they were used or are more than 24 hours old (D-48)
```

Guild metadata is not stored. The dashboard asks the bot for its current guilds through the protocol every time it needs them. Stale guild lists in a database are a classic source of confusion and the bot already has the truth in memory.

## Bot schemas

The platform does not know or care what is inside `bot_<id>`. Conventions every bot follows:

- Migrations live in `bots/<id>/migrations` and are applied at startup by the SDK's migration runner. TypeScript bots use plain SQL files named `NNNN_description.sql`, applied in order, tracked in a `_migrations` table inside the bot's schema. A `.sql` file whose name does not match the rule is skipped with a warning, and the contract's static check fails the bot. The Python SDK will use the same file format and the same tracking table so a bot can be ported between languages without touching its data.
- Per-guild tables carry `guild_id text not null` and include it in the primary key.
- Rows that are read, modified and written back carry `updated_at timestamptz not null default now()` and use it as an optimistic lock: the update is conditional on the `updated_at` the handler read, and zero affected rows is a conflict. No bot in this repository uses the pattern yet; see [02-bot-contract.md](02-bot-contract.md#3-behaviour).

## Migrations for the platform schema

Owned by the control plane, same SQL file convention, applied at control plane startup. The platform schema changes only when the platform changes, never when a bot is added.

## Backups

None in stage 1, by decision. The volume is a named Docker volume on the VM disk. A nightly `pg_dump` to a GCS bucket is the planned stage 2 item and will be one cron entry in compose. Until then, the VM disk is the only copy and the operator knows it. Uploaded embed images are rows in `platform.media` (D-48), so they count toward the database size and will be in the dump.
