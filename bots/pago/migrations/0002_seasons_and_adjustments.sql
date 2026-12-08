-- Seasons: /pago-admin nova-temporada restarts the ranking by starting a new
-- season, so old check-ins stay where they are. A guild with no row here is in
-- season 1; only later seasons are recorded.
create table seasons (
  guild_id text not null,
  season integer not null check (season > 1),
  started_by text not null,
  started_at timestamptz not null default now(),
  primary key (guild_id, season)
);

-- Existing check-ins become season 1, worth one point each, which is what they
-- counted for before this migration.
alter table checkins
  add column season integer not null default 1,
  add column points integer not null default 1 check (points > 0);

-- Once per day is now once per day per season: after a new season starts,
-- members can check in again on the same day.
alter table checkins drop constraint checkins_pkey;
alter table checkins add primary key (guild_id, season, user_id, day);

-- Points an administrator added to or took from one member. One row per
-- adjustment, never updated, so the ranking can always be explained.
create table adjustments (
  id bigint generated always as identity primary key,
  guild_id text not null,
  season integer not null,
  user_id text not null,
  points integer not null check (points <> 0),
  reason text not null,
  created_by text not null,
  created_at timestamptz not null default now()
);

create index adjustments_guild_season_idx on adjustments (guild_id, season);
