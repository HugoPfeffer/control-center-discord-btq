-- One row per member per local day per guild. The primary key is what enforces
-- "one /pago per day": the handler inserts with ON CONFLICT DO NOTHING and
-- counts the attempt only when a row was actually written.
create table checkins (
  guild_id text not null,
  user_id text not null,
  day date not null,
  created_at timestamptz not null default now(),
  primary key (guild_id, user_id, day)
);
