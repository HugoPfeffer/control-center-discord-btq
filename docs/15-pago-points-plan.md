# Pago points plan

Last updated 2026-12-11. Status: decided (D-51, D-52). P1 to P3 are being built on branch `feat/pago-points`. Owner: Hugo.

> **Note, 2026-12-12 (D-53, pago 0.7.0).** The scoring and the badges below are unchanged, but the messages are no longer templates. The seven message settings this plan describes (`countedMessage`, `repeatMessage`, `progressMessage`, `capMessage`, `achievementMessage`, `penaltyMessage`, `restMessage`), their placeholders and `fillTemplate` are gone. A counted `/pago` sends fixed pt-BR lines above the operator's `pagoEmbed`; the penalty line is fixed and private; a repeat gets a fixed private text. The rest notice is gone, with no replacement. Where this plan says otherwise about messages, `docs/16-pago-embed-plan.md` section 1a and `bots/pago/AGENTS.md` are current.

## Summary

Points come from streaks. Treinos (check-ins) are still counted beside them.

- A check-in earns `pointsPerCheckin` (1). From the 3rd check-in in a row it earns x2, and from the 5th x3, which is the cap.
- Weekends are folga. A check-in on Saturday or Sunday counts and grows the streak, but a missed weekend day never breaks the streak.
- Missing a weekday breaks the streak and resets it to 0. If the streak had reached x2, the member also loses the bonus of their last check-in (1 or 2 points), once per break.
- Totals never go below 0.
- Badges count days, never points. The target (treinos) and the diamond (best streak) become career badges, across all seasons, and are never revoked.

The design came out of a research sweep, three competing proposals, a seeded simulation of 9 member archetypes and an adversarial review (section 9). The decisions are recorded as D-51 (points) and D-52 (career badges).

## 1. Scoring rules

### 1.1 Terms

- **Day keys** come from `dayKey(now, timezone, dayStartHour)`, as today.
- **Weekday** is `weekdayMon0(day)`: 0 is segunda and 6 is domingo.
- **`s`, the streak:** the number of check-ins in the current run, including the one being made. Folga days do not raise it.
- **Steps** come from `streakSteps`, a list of `{ fromStreak, multiplier }`. The default is `[{3,2},{5,3}]`.
  - `multiplierFor(s)` is the largest `multiplier` among the steps with `fromStreak <= s`, or 1 when no step applies.
  - Because it takes the largest, the multiplier never falls as `s` grows, whatever order or values the operator enters.
- **Points of a check-in:** `pointsPerCheckin × multiplierFor(s)`.
- **`at_risk` of a check-in**, by `streakPenalty`:
  - `bonus` (the default): `pointsPerCheckin × (m − 1)`;
  - `lastCheckin`: `points` when `m > 1`, otherwise 0;
  - `none`: 0.
  - It is always `0 <= at_risk <= points`.
- **Rest mask:** a 7-bit set of weekdays from `restWeekdays`. Bit `i` is weekday `i`. The default, sábado and domingo, is `0b1100000` = 96.

### 1.2 What a row stores

A check-in row stores `points`, `multiplier`, `at_risk` and `rest_mask`, computed when the check-in is made. No later change to any scoring setting re-prices an existing row or a gap that follows it. `pausedDays` is the one retroactive setting (section 1.5).

### 1.3 The season fold

A member's season total is one fold over their rows of that season, plus that member's adjustments for the season. It runs from the first day that has a row or a dated adjustment, through `max(last row day, today − 1)`. For each day `d` in order:

1. **There is a row for `d`:** `s += 1`; `balance += row.points` (the **stored** points, never recomputed); remember `row.at_risk` and `row.rest_mask` as the open run's values; `checkins += 1`; `best = max(best, s)`.
2. **No row, and `d >= today`:** pending. Nothing happens. Today without a check-in is never missed.
3. **No row, and `s = 0`:** idle.
4. **No row, and `d` is in `pausedDays`:** paused. `s` is kept and nothing else happens.
5. **No row, and weekday(`d`) is in the open run's `rest_mask`:** folga. `s` is kept, not raised. The day earns 0 and is counted in `folgasSinceLastCheckin`.
6. **Otherwise it is a break:**
   - `lost = min(at_risk, balance)`, then `balance -= lost`;
   - record `{ day: d, streakLost: s, lost }`;
   - `s = 0`.
   - The remaining days of the same gap are idle (rule 3), so a gap costs one penalty however long it is.
7. **After the day's own rule,** each dated adjustment of the member with `day = d` and `d < today` applies as `balance = max(0, balance + points)`. This is the running floor.

After the loop:

- `total = max(0, balance + Σ undated adjustments + Σ dated adjustments with day >= today)`.
- Undated adjustments, which include every entry made before 0.6.0, are therefore applied after the fold with "debt" semantics: −5 on 3 shows 0, and later points pay the debt first.

Consequences:

- A penalty never takes a member below the balance they had before their last check-in, because `at_risk <= points`. The database checks that.
- A break becomes visible at `dayStartHour` of the day after the missed day. Nothing is written for it.
- A row dated after `today` can exist after the operator moves the day boundary back. It is folded as a check-in. The days between `today` and that row are pending.
- Seasons: only one season's rows are folded, so raising `season` resets every streak. On the day the season changes, the member's first check-in in the new season is `s = 1` (pago invariant 6).
- Setting `season` back to an old season judges that season's trailing gap against today. That charges at most one penalty per member, which is accepted and noted in the `season` help.
- A `timezone` or `dayStartHour` change that skips a day turns that day into a closed gap. The `timezone` and `dayStartHour` help say to add the skipped day to `pausedDays`.

### 1.4 Pricing a check-in (`/pago`)

`priceCheckin(priorRows, today, rules, pausedDays)` works in three steps.

1. It folds the member's season rows with `day < today` (adjustments do not matter here) up to `today`. Call the fold's resulting streak `s`.
2. It sets `s' = s + 1` and computes `multiplier = multiplierFor(s')`, `points = base × multiplier`, `atRisk` from the rules, and `restMask = rules.restMask`.
3. From the same fold it reports what happened since the member's last check-in:
   - `lost` and `streakLost` of a break in that gap, if any;
   - `folgasSinceLastCheckin`, counted only when no break happened in the gap;
   - the next step, if any (`nextAt` is the smallest `fromStreak > s'` whose multiplier is above the current one, and `nextMultiplier` is that multiplier);
   - `week`, the number of distinct check-in days in `[today − 6, today]` counting today.

The insert stays one statement (`INSERT … ON CONFLICT DO NOTHING`), and it alone decides whether the check-in counts. Two racing `/pago` read the same earlier rows and price identically, and the primary key lets only one through.

### 1.5 `pausedDays`

`pausedDays` is a list of `YYYY-MM-DD` dates for bot or Discord outages and holidays. It applies to everyone.

- **What is retroactive:** a paused day neither breaks a streak nor charges a penalty, and that holds for days in the past too.
- **What is not:** points already earned at a lower multiplier after the outage are not re-priced. An adjustment covers those. The field help says: "add the day before the next day's check-ins". A test pins this.
- **Invalid entries:** a string that is not a real calendar date is ignored. The fold compares day strings and never calls `dayNumber` on a `pausedDays` entry.

### 1.6 The ranking

Each member's `total` comes from the fold. The order is:

1. `total`, highest first;
2. then season check-ins, more first;
3. then whoever last checked in earlier;
4. then members with no check-ins;
5. then `userId`.

Ties in `total` and check-ins share a position. A member with check-ins stays listed at 0. A member with only adjustments is hidden when their total is 0.

## 2. Replies

`/pago` sends one public reply, as today, and then, when there is something to say, one private follow-up (`followUp`, ephemeral).

**Public reply (`editReply`), its lines joined by `\n`:**

1. `countedMessage` or `repeatMessage`.
2. Counted check-ins only:
   - `progressMessage` when a next step exists;
   - otherwise `capMessage` when the multiplier is above 1;
   - otherwise nothing.
3. Counted check-ins only (P3): one `achievementMessage` line for each badge tier this check-in reached.

**Private follow-up, sent only after a counted check-in:**

- `penaltyMessage` when the gap since the member's last check-in had a break with `lost > 0`;
- otherwise `restMessage` when `folgasSinceLastCheckin > 0`.

A failed follow-up is logged and ignored. A break with `lost = 0` (a run that never reached x2) produces no line.

An empty template drops its line.

**Placeholders, filled by `fillTemplate`** (unknown names stay as written, as today):

| Placeholder                   | Value                                                                       | Available in                   |
| ----------------------------- | --------------------------------------------------------------------------- | ------------------------------ |
| `{user}` `{total}` `{season}` | As today. `{total}` is the floored total with its label.                    | All messages                   |
| `{gained}`                    | Points this check-in earned. On a repeat, the points stored on today's row. | counted, repeat                |
| `{streak}`                    | `s` after this check-in. On a repeat, the streak from the member's fold.    | counted, repeat, progress, cap |
| `{multiplier}`                | Multiplier of this check-in, or of today's row on a repeat.                 | counted, repeat, progress, cap |
| `{week}`                      | `N/7`: distinct check-in days in `[today − 6, today]`.                      | counted, repeat                |
| `{nextMultiplier}` `{nextAt}` | The next step.                                                              | progress                       |
| `{lost}` `{streakLost}`       | The break before this check-in.                                             | penalty                        |
| `{achievement}`               | For example `50 treinos (prata)` or `sequência máxima de 100 (ouro)`.       | achievement                    |

**Defaults (0.6.0):**

- `countedMessage`: `✅ Treino pago, {user}! **+{gained}** · {streak} treinos seguidos · x{multiplier}. Você agora tem **{total}** no ranking.`
- `repeatMessage`: unchanged.
- `progressMessage`: `Próximo: x{nextMultiplier} no {nextAt}º treino seguido.`
- `capMessage`: `Multiplicador máximo (x{multiplier}).`
- `penaltyMessage`: `🔁 Nova sequência começando. A de {streakLost} treinos seguidos terminou (-{lost}).`
- `restMessage`: `""` (off). A weekend folga is predictable, and a line every Monday would be noise. Operators can turn it on.
- `achievementMessage` (P3): `🏅 Nova conquista: {achievement}!`

The labels change too:

- `pointLabelSingular` and `pointLabelPlural` default to `ponto` and `pontos`.
- The operator checks the live guild's stored labels after the deploy, in case it stores `treino` explicitly.
- `imagePointWord` still maps TREINO(S) to PONTO(S) on the canvases.

## 3. Configuration (manifest 0.6.0, every field `x-scope: guild`)

| Field                                                            | Type                                                                                               | Default                | Group                                                                                                 |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------- |
| `pointsPerCheckin`                                               | existing                                                                                           | 1                      | Ranking. The help changes to: the base the streak multiplier applies to; applies to future check-ins. |
| `streakSteps`                                                    | array, maxItems 4, items `{ fromStreak: int 2..60, multiplier: int 2..5 }`, both required          | `[{3,2},{5,3}]`        | Streaks. `[]` gives flat scoring.                                                                     |
| `streakPenalty`                                                  | enum `none`, `bonus`, `lastCheckin`                                                                | `bonus`                | Streaks                                                                                               |
| `restWeekdays`                                                   | array of enum `segunda`, `terça`, `quarta`, `quinta`, `sexta`, `sábado`, `domingo`; maxItems 6     | `["sábado","domingo"]` | Streaks. Duplicates are ignored. Applies to gaps that open after the next check-in.                   |
| `pausedDays`                                                     | array of strings with the pattern `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$`, maxItems 100 | `[]`                   | Streaks                                                                                               |
| `adjustments[].day`                                              | optional string with the same pattern, or empty                                                    | absent                 | Season. The help explains dated (floored on their day) against undated (debt) entries.                |
| `progressMessage`, `capMessage`, `penaltyMessage`, `restMessage` | strings, maxLength 200, may be empty                                                               | section 2              | Messages                                                                                              |
| `achievementMessage` (P3)                                        | string, maxLength 200, may be empty                                                                | section 2              | Messages                                                                                              |

Other manifest changes:

- `countedMessage` and `repeatMessage` keep their limits and get new help listing the placeholders.
- The help for `season`, `timezone` and `dayStartHour` gains the notes from section 1.3.
- `previewMessages` and `previewValues` follow the new defaults.

Whether the dashboard accepts `uniqueItems` and optional item properties is checked against `platform/dashboard/src/schema-form/model.ts`. Where it does not, the bot dedupes or reads a missing value as empty instead.

## 4. Data

Migration `0003_streak_points.sql`:

```sql
alter table checkins
  add column multiplier smallint not null default 1 check (multiplier between 1 and 5),
  add column at_risk integer not null default 0 check (at_risk >= 0),
  add column rest_mask smallint not null default 0 check (rest_mask between 0 and 127);
alter table checkins add constraint checkins_at_risk_within_points check (at_risk <= points);
create index checkins_guild_user_day_idx on checkins (guild_id, user_id, day);
```

What this means for existing data and reads:

- Existing rows read as x1 with no penalty and no folga. A gap that a pre-0.6.0 row opened is judged strictly, but it costs nothing, because `at_risk` is 0. **The deploy charges nothing retroactively.**
- **Season reads** return rows, not sums. `loadSeasonRows(guild, season)` returns `user_id, day, points, multiplier, at_risk, rest_mask, created_at` for every member.
- **The pricing read** is `loadMemberRows(guild, season, user)`.
- **The career read** is P2. It returns the member's distinct days across all seasons with `max(rest_mask)` per day: `select to_char(day,'YYYY-MM-DD') day, max(rest_mask)::int rest_mask from checkins where guild_id=$1 and user_id=$2 group by day order by day`.
- `/stats` and `/ranking` keep reading inside the one repeatable-read, read-only transaction.

## 5. Badges (P2, D-52)

| Kind (shape)       | Counts                                                                                                                                                 | Scope      | Bronze, Prata, Ouro, Pago             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | ------------------------------------- |
| `checkins`, target | Distinct check-in days across all seasons. The day a season changes counts once.                                                                       | Career     | 10, 50, 150, 365                      |
| `streak`, diamond  | Best run ever, over those distinct days. It uses the same fold rules for folga (each run's own `rest_mask`, 0 on pre-0.6.0 rows) and for `pausedDays`. | Career     | 7, 30, 100, 250                       |
| `season`, shield   | Final podium of a past season                                                                                                                          | Per season | 3rd, 2nd, 1st (OD-22, still deferred) |

- **Counting:** badges count days, never points, and are derived from append-only rows, so they are never revoked. The one exception: removing a `pausedDays` entry can shorten a record, and the field help says so.
- **Where they show:** the banner shows the highest earned tier of each kind (at most 3, as today). The `/stats` content line and alt text name them, for example `Conquistas: 50 treinos (prata), sequência máxima de 100 (ouro).`
- **Design-system change**, in the Pago Profile design system first, then mirrored in code (pago invariant 26):
  - the tier table becomes "all seasons" for the target and the diamond, with the thresholds above;
  - the `AchievementBadge` summary becomes "a milestone the member keeps for good; the shield is per season";
  - the default label becomes `100 treinos no total`;
  - the banner streak label becomes `SEMANA · N TREINOS SEGUIDOS` (`SEMANA · 1 TREINO SEGUIDO`).
- **Announcements (P3):** `/pago` compares the member's career badges before and after the insert. Every tier newly reached gets an `achievementMessage` line. Badges awarded retroactively on the first `/stats` after the deploy are not announced.

## 6. Images

`/stats`:

- The banner's streak is the fold's `s` for the configured season.
- `today` is `dayKey(interaction.createdAt, …)`, never `new Date()`.
- The week strip still draws a folga as a missed day (OD-24).
- The alt text gains the streak, the multiplier and the career record, for example: `Sequência atual: 6 treinos, 3 pontos por treino. Recorde: 23. 112 treinos em todas as temporadas.`, within `clipAlt`.

`/ranking`:

- It computes `today` the same way before folding.
- Order, positions and totals come only from the ranking (pago invariant 20).

## 7. Code layout

| File                                                                        | Change                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/points.ts` (new, pure)                                                 | `weekdayMask`, `multiplierFor`, `atRiskFor`, `rulesFrom(settings)`, `foldSeason`, `priceCheckin`, `memberTotals` (all members of a season → `{ userId, total, checkins, lastAt \| null }`), `careerStats` (P2). Day arithmetic comes from `profile.ts`, or from a new `days.ts` if importing it would make a cycle. |
| `src/store.ts`                                                              | `recordCheckin(guild, season, user, day, priced)` inserts the four values in one statement. `loadMemberRows` and `loadSeasonRows` replace `loadTotals`. `ProfileStore` gets `loadSeasonRows`, and `loadStatsSnapshot` returns rows (plus the career days in P2).                                                    |
| `src/ranking.ts`                                                            | `buildRanking(memberTotals)` with the order of section 1.6. `ReplyFacts` and `buildReplyContent` build the public lines. A new `buildPrivateContent` builds the follow-up.                                                                                                                                          |
| `src/pago.ts`                                                               | day, then prior rows, then pricing, then the insert, then the season rows, then the totals, then the ranking. It returns `content`, `privateContent` (possibly empty) and `embed`.                                                                                                                                  |
| `src/index.ts`                                                              | `editReply`, then `followUp` with the ephemeral flag when `privateContent` is not empty, inside try/catch with a log.                                                                                                                                                                                               |
| `src/profile.ts`, `src/images.ts`, `src/replies.ts`, `src/render/format.ts` | The fold streak, `today` before the read, career badges (P2), alt text, `TREINOS SEGUIDOS` (P2).                                                                                                                                                                                                                    |
| `bot.manifest.json`, `src/config.generated.ts`                              | Section 3; version 0.6.0.                                                                                                                                                                                                                                                                                           |
| `test/*`                                                                    | Section 8.                                                                                                                                                                                                                                                                                                          |

## 8. Tests

- **`points.test.ts`:**
  - flat scoring with `[]`;
  - the climb 1, 1, 2, 2, 3, 3 and the cap;
  - 30 perfect days give 84;
  - non-monotone and duplicate steps;
  - a gap after a run below x2 costs 0;
  - one penalty per gap, and a 20-day gap costs one penalty;
  - a weekend folga keeps `s` and does not raise it;
  - a weekday miss breaks;
  - the folga is decided by the run's stored mask, not the current config;
  - a paused day, and an invalid paused date (`2027-02-30`) ignored;
  - today pending; a row after today;
  - duplicate days collapse;
  - dated adjustments floored on their day; undated debt;
  - the worked example of section 9.1, day by day.
- **Pricing:**
  - it continues from yesterday and across a weekend;
  - it resets after a break;
  - it is per season, and the season-change day prices `s = 1`;
  - `at_risk` for each penalty mode;
  - the rest-mask snapshot;
  - `lost`, `streakLost` and `folgasSinceLastCheckin`.
  - **Property:** changing `streakSteps`, `streakPenalty`, `restWeekdays` or `pointsPerCheckin` after rows exist leaves every total unchanged, the open gap included.
- **Ranking:**
  - the floor;
  - the tie order with check-ins;
  - an adjustments-only member hidden at 0;
  - a member with check-ins at 0 listed;
  - the existing embed limit test (5774) still passes.
- **`runPago`:**
  - line order, and that empty templates drop;
  - the private line only after a break with `lost > 0`;
  - a repeat;
  - racing calls in the in-memory store.
- **Manifest:**
  - defaults validate;
  - a guild override without `day` in `adjustments` validates;
  - the dashboard snapshot is updated.
- **`store.integration.test.ts`:**
  - 0003 on existing rows;
  - the insert stores the new columns;
  - the check rejects `at_risk > points`;
  - the career query counts a season-change day once (P2).
- **`images.test.ts`:**
  - the banner streak equals the fold's;
  - `today` comes from `interaction.createdAt`;
  - the alt text.

## 9. Evidence

### 9.1 Worked example (defaults; day 1 is Monday 2027-01-04; evaluated Monday 2027-01-18, nothing yet that day)

- **Ana** checks in Mon to Fri, skips Sat and Sun (folga), then checks in Mon 11 and Tue 12. She misses Wed 13, which breaks a run of 7 and costs 2. Her points run 1, 1, 2, 2, 3, then 3, 3 after the weekend, so she has 15 before the break and 13 after it.
- **Bruno** checks in every day from Mon 04 to Sun 17. That is 14 check-ins and 1+1+2+2+3×10 = 36 points.
- **Caio** checks in Mon 04 and Thu 07 only. Each run is 1 check-in, so his misses cost nothing. He has 2 points.

The tests reproduce these day by day.

### 9.2 Simulation (60-day season, 400 seeded groups of 9 archetypes; recommended ladder with the bonus penalty)

|                                                          | Flat (until 0.5.0) | 1/2/5 as first sketched | 1 folga in any 7 days | Weekends folga (decided)                |
| -------------------------------------------------------- | ------------------ | ----------------------- | --------------------- | --------------------------------------- |
| Kendall tau against check-in order                       | 1.00               | 0.56                    | 0.76                  | 0.65                                    |
| Leader ÷ median                                          | 1.37               | 2.64                    | 1.77                  | 1.76                                    |
| Weekday-only member, points per check-in                 | 1.00               | 1.19                    | 1.38                  | 2.65                                    |
| Member resting one fixed day a week, points per check-in | 1.00               | 1.68                    | 2.64                  | 1.91 (a weekday rest breaks every week) |
| Largest single loss                                      | 0                  | 5                       | 2                     | 2                                       |

Trade-off accepted with the weekend rule:

- A member who rests on a weekday instead of the weekend breaks every week.
- Training through the weekend still grows the streak, so members who do it earn more.
- `restWeekdays` can name other days.
- OD-23 revisits the balance after the first season, using real data.

Simulators: `bots/pago/scripts/points-sim.mjs`, with its recorded output in `points-sim.results.md`.

### 9.3 Sources

- Duolingo on streaks, freezes and the weekend amulet (blog.duolingo.com/how-duolingo-streak-builds-habit, blog.duolingo.com/improving-the-streak).
- Silverman & Barasch, _Journal of Consumer Research_ 2023, on broken streaks: highlighting a break lowers later engagement. This is why the penalty line is private.
- Sharif & Shu, emergency reserves (OBHDP 2019, JMR 2017).
- Patel et al., _Annals of Internal Medicine_ 2016, and STEP UP (_JAMA Internal Medicine_ 2019; PMID 34860130): loss framing works on earned status.
- The 2024 _Journal of Economic Literature_ loss-aversion meta-analysis (coefficient about 1.96).
- Lally et al. 2010, habit formation.
- Diefenbach & Müssig 2019, Habitica's counterproductive effects.

## 10. Milestones

- **P1, scoring:**
  - migration 0003, `points.ts`, the store, the ranking, the replies and the follow-up;
  - the manifest;
  - the `/stats` streak and `today`;
  - tests, docs and invariants;
  - the simulators.
- **P2, career badges:**
  - the career read and `careerStats`;
  - the thresholds;
  - the design-system update and `TREINOS SEGUIDOS`;
  - render samples for Hugo's review.
- **P3, announcements:** `achievementMessage` in `/pago`.
- **Rollout:**
  - merge, and `ci.yml` deploys;
  - Hugo raises `season` on deploy day, preferably a Monday, and checks the point labels in the Control Center.
