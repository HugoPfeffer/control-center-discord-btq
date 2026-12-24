-- bebu muted time (D-61). Voice time is split in two: heard (voice_seconds) and muted or deafened
-- (muted_seconds). Counts and durations only, as before: no channel ids, no names, no mute history.

-- Every count starts from zero here. activity_days (0001) mixed muted time into voice_seconds, so it
-- is kept as an archive and no longer read or written. It is not altered: the previous release still
-- upserts on its primary key, so a rollback keeps counting.
create table member_days (
  guild_id      text    not null,
  user_id       text    not null,
  day           date    not null,
  voice_seconds integer not null default 0 check (voice_seconds >= 0),
  muted_seconds integer not null default 0 check (muted_seconds >= 0),
  messages      integer not null default 0 check (messages >= 0),
  primary key (guild_id, user_id, day)
);

-- Which of the two the open session is counting now. The default keeps the previous release's insert valid.
alter table voice_sessions add column muted boolean not null default false;
