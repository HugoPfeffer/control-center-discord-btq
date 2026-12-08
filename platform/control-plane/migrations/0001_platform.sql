-- Platform schema, from docs/04-data-model.md. Owned by platform_cp.
create schema if not exists platform;

create table if not exists platform.bots (
  id              text primary key,
  name            text not null,
  description     text,
  version         text,
  manifest        jsonb,
  protocol_token  text not null,
  state           text not null,
  desired_state   text not null default 'running',
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now()
);

create table if not exists platform.bot_health (
  bot_id          text references platform.bots on delete cascade,
  checked_at      timestamptz not null,
  status          text not null,
  config_version  integer,
  payload         jsonb not null,
  primary key (bot_id, checked_at)
);

create table if not exists platform.config_revisions (
  id              bigserial primary key,
  bot_id          text references platform.bots on delete cascade,
  version         integer not null,
  guild_id        text not null,
  document        jsonb not null,
  changed_by      text not null,
  changed_at      timestamptz not null default now(),
  unique (bot_id, version)
);

create table if not exists platform.config_current (
  bot_id          text references platform.bots on delete cascade,
  guild_id        text not null,
  document        jsonb not null,
  version         integer not null,
  primary key (bot_id, guild_id)
);

create table if not exists platform.config_delivery (
  bot_id          text primary key references platform.bots on delete cascade,
  pushed_version  integer,
  applied_version integer,
  last_push_at    timestamptz,
  last_error      text
);

create table if not exists platform.events (
  id              bigserial primary key,
  bot_id          text,
  kind            text not null,
  payload         jsonb,
  occurred_at     timestamptz not null default now()
);
create index if not exists events_bot_time on platform.events (bot_id, occurred_at desc);

create table if not exists platform.sessions (
  id               text primary key,
  discord_user_id  text not null,
  discord_username text not null,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null
);
