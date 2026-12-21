-- Fechando Bar (D-59). The last scheduled date claimed per guild, and the last outcome.
-- No channel ids, no names: the channel id is only in the log line (D-56, R12).

create table fechando_bar_runs (
  guild_id            text primary key,
  last_scheduled_date date,
  last_run_at         timestamptz,
  last_outcome        text,
  last_clip           text,
  updated_at          timestamptz not null default now()
);
