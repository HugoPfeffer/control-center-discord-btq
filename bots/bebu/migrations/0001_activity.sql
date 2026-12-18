-- bebu activity (D-56). Counts and durations only: no message content, no channel ids, no names.

-- One row per member per day, in the guild's timezone at the time the activity was recorded.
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
