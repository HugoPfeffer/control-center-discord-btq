-- Streak points: each check-in stores the multiplier it was worth, the points a
-- later break could take back (at_risk) and the weekdays that were folga when
-- it was made (rest_mask, bit i for weekdayMon0 i). The values are frozen here,
-- so changing the streak settings later never re-prices an earlier check-in.
-- Rows from before this migration read as x1, with no penalty and no folga.
alter table checkins
  add column multiplier smallint not null default 1 check (multiplier between 1 and 5),
  add column at_risk integer not null default 0 check (at_risk >= 0),
  add column rest_mask smallint not null default 0 check (rest_mask between 0 and 127);

-- A penalty can never take back more than the check-in was worth.
alter table checkins add constraint checkins_at_risk_within_points check (at_risk <= points);

-- The season read and the pricing read both filter by guild, user and day.
create index checkins_guild_user_day_idx on checkins (guild_id, user_id, day);
