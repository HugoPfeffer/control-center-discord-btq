# pago

A check-in counter for a Counter-Strike aim training routine. Members send `/pago` after training; each check-in earns points, and the bot keeps a per-server ranking by total, in seasons the operator can restart from the Control Center. Points come from streaks: consecutive check-ins multiply their value, and weekends are rest days that do not break a run (see "Points" below).

## Commands

| Command    | Who      | Reply                                                                                                                                                                                                                                                                                                                               |
| ---------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/pago`    | Everyone | Public. The first of the day counts and confirms the member's new total. Any further `/pago` that day says it does not count. Both are followed by the server's ranking as an embed. After a counted `/pago`, the member may get a private line about a streak that ended or a rest day, when the server has those lines turned on. |
| `/stats`   | Everyone | Public unless `statsEphemeral` is on. The member's season card as an image: position, check-ins and points, the last seven days, current streak, career badges (see Badges). Records nothing.                                                                                                                                       |
| `/ranking` | Everyone | Public unless `rankingEphemeral` is on. The season's ranking as an image, at most 10 rows, with the caller's row picked out. Records nothing.                                                                                                                                                                                       |

Replies are in Brazilian Portuguese and mention members without notifying them.

None of the commands take options. The bot is configured and managed in the Control Center and nowhere else.

## Configuration

All fields are editable live on pago's page in the Control Center. Each has a global value and can be overridden per server.

| Group    | Field                  | Default                                                                                                                     | What                                                                                                                                                                                                     |
| -------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ranking  | `timezone`             | `America/Sao_Paulo`                                                                                                         | Timezone the `/pago` day is counted in. Changing it can skip a day: add the skipped day to `pausedDays`.                                                                                                 |
| Ranking  | `dayStartHour`         | `0`                                                                                                                         | Hour, 0 to 23, at which a new day starts. With `4`, a `/pago` at 01:30 counts for the previous day and the daily limit resets at 04:00. Changing it can skip a day: add the skipped day to `pausedDays`. |
| Ranking  | `pointsPerCheckin`     | `1`                                                                                                                         | The base points a counted `/pago` is worth, 1 to 100, before the streak multiplier. Applies to check-ins made after the change; earlier ones keep their points.                                          |
| Streaks  | `streakSteps`          | `3` → x2, `5` → x3                                                                                                          | From the Nth check-in in a row, each check-in earns the multiplier. Up to 4 steps; an empty list gives flat scoring.                                                                                     |
| Streaks  | `streakPenalty`        | `bonus`                                                                                                                     | What a break takes back when the run had reached x2: `none`, `bonus` (the points above 1 of the last check-in) or `lastCheckin` (the whole check-in).                                                    |
| Streaks  | `restWeekdays`         | `sábado`, `domingo`                                                                                                         | Days that never break a run. A missed rest day is a folga; a check-in on it still counts and grows the run.                                                                                              |
| Streaks  | `pausedDays`           | empty                                                                                                                       | Dates (`YYYY-MM-DD`, up to 100) of outages or holidays. On those days no run breaks and no penalty applies, including past days.                                                                         |
| Ranking  | `rankingSize`          | `25`                                                                                                                        | How many members the embed lists, 1 to 25, before it says how many more there are.                                                                                                                       |
| Season   | `season`               | `1`                                                                                                                         | Season the ranking counts. See "Resetting the ranking".                                                                                                                                                  |
| Season   | `adjustments`          | empty                                                                                                                       | Points added to or taken from members. Each entry may name a `day`. See "Correcting points".                                                                                                             |
| Embed    | `embed`                | The defaults reproduce the 0.3.0 reply (see below).                                                                         | The embed under every reply, edited with the embed builder. Keys below.                                                                                                                                  |
| Embed    | `emptyRankingText`     | `Ninguém pagou o treino ainda.`                                                                                             | Shown while nobody has points in the current season.                                                                                                                                                     |
| Embed    | `showMedals`           | on                                                                                                                          | 🥇 🥈 🥉 for the first three positions instead of numbers.                                                                                                                                               |
| Embed    | `pointLabelSingular`   | `ponto`                                                                                                                     | Word after a total of one, as in "1 ponto".                                                                                                                                                              |
| Embed    | `pointLabelPlural`     | `pontos`                                                                                                                    | Word after any other total, as in "12 pontos". Servers that saved `treino` and `treinos` in an earlier version keep them until changed.                                                                  |
| Messages | `countedMessage`       | `✅ Treino pago, {user}! **+{gained}** · {streak} treinos seguidos · x{multiplier}. Você agora tem **{total}** no ranking.` | Message above the ranking when a `/pago` counts. `{gained}` is the points it earned, `{streak}` the run, `{multiplier}` its multiplier, `{week}` the days in the last seven (N/7).                       |
| Messages | `progressMessage`      | `Próximo: x{nextMultiplier} no {nextAt}º treino seguido.`                                                                   | Line after a counted `/pago` when a higher step is ahead.                                                                                                                                                |
| Messages | `capMessage`           | `Multiplicador máximo (x{multiplier}).`                                                                                     | Line after a counted `/pago` at the top step, when the multiplier is above 1.                                                                                                                            |
| Messages | `penaltyMessage`       | `🔁 Nova sequência começando. A de {streakLost} treinos seguidos terminou (-{lost}).`                                       | Private line after a counted `/pago` when the gap since the last check-in took points. Nothing is sent when it took none.                                                                                |
| Messages | `restMessage`          | empty (off)                                                                                                                 | Private line after a counted `/pago` when rest days passed since the last check-in and no penalty line was sent.                                                                                         |
| Messages | `achievementMessage`   | `🏅 Nova conquista: {achievement}!`                                                                                         | One line after a counted `/pago` for each career badge tier it reaches (see Badges). `{achievement}` reads like `50 treinos (prata)`; `{user}`, `{total}` and `{season}` work too. Empty turns it off.   |
| Messages | `repeatMessage`        | ``⚠️ {user}, você já usou `/pago` hoje. Esta tentativa não conta pontos para o ranking.``                                   | Message above the ranking when the member already used `/pago` that day. `{gained}`, `{streak}`, `{multiplier}` and `{week}` show today's stored check-in.                                               |
| Images   | `imageTheme`           | `night`                                                                                                                     | Colours of the `/stats` and `/ranking` images: `night` suits Discord's dark theme, `day` its light theme.                                                                                                |
| Images   | `imageCooldownSeconds` | `10`                                                                                                                        | Seconds, 0 to 300, a member waits between two `/stats` or two `/ranking`. 0 turns the wait off.                                                                                                          |
| Images   | `statsEphemeral`       | off                                                                                                                         | Show `/stats` only to the member who sent it.                                                                                                                                                            |
| Images   | `rankingEphemeral`     | off                                                                                                                         | Show `/ranking` only to the member who sent it.                                                                                                                                                          |
| Images   | `showFigure`           | on                                                                                                                          | Draw a figure on `/stats` (the member's own) and `/ranking` (the season leader's) when figures are installed. See below.                                                                                 |

`embed` holds the embed under every reply: `color`, `title`, `url`, `description`, `author` (`name`, `url`, `iconUrl`), `thumbnailUrl`, `imageUrl`, `fields` (up to 5 of `name`, `value`, `inline`), `footer` (`text`, `iconUrl`) and `timestamp`. `{ranking}` in `description` becomes the ranking and must appear once; `{season}` works in every text. Empty keys are left out of the embed. Every key of `embed`, `author` and `footer` is required, so a guild override carries them all. A link that `new URL()` rejects, or one that is not http or https, is left out and the rest of the embed is sent. The four images (`author.iconUrl`, `thumbnailUrl`, `imageUrl`, `footer.iconUrl`) can be pasted as a URL or uploaded from your computer with the embed builder's upload button. An upload is stored by the Control Center and the field gets its public URL, so pago sees an ordinary link (D-48). An uploaded image is deleted once no configuration uses it, so a revision restored after its image was replaced shows the embed without it; upload the file again. Discord limits are kept by the manifest's maximum lengths; the test suite builds the longest embed they allow, 5774 characters of Discord's 6000.

The values of `embedTitle`, `embedColor` and `embedFooter` from 0.3.0 stop applying as soon as 0.4.0 starts, because the control plane leaves undeclared keys out of every push. They leave the stored document at the next save (D-43); enter them again in `embed`.

In the two messages, `{user}` mentions the member, `{total}` is their total with its label ("12 treinos") and `{season}` is the season number.

Changing `timezone` or `dayStartHour` moves the day boundary from then on. Check-ins already recorded keep their day, so around the change a member can gain or lose one check-in.

### Points

A check-in is worth `pointsPerCheckin` times a multiplier. The multiplier comes from the run of consecutive check-ins: with the defaults, the 1st and 2nd check-in of a run are worth 1 point each, the 3rd and 4th 2, and from the 5th on 3. Each check-in keeps the points it was worth when it was made, so changing a setting never changes past points.

- **Rest days.** Saturday and Sunday are rest days by default. Missing one does not break the run, and a check-in on one counts and grows the run. Missing a weekday breaks it.
- **Penalty.** When a weekday break ends a run that reached x2, the member loses part of their last check-in's points, once, however many days the break lasts. The default takes the points above 1. Points never go below 0.
- **Pauses.** A date in `pausedDays` breaks nothing and costs nothing, for everyone and for past days as well. Points already earned at the lower multiplier during an outage are not changed: add an adjustment for those, and add the day before the next day's check-ins begin.
- **Seasons.** Streaks are per season: raising `season` restarts every run.
- **Totals.** A member's total is their points for the season plus their adjustments, and never below 0. The ranking and `/stats` compute it the same way.

### Badges

The career badges (D-52) count days, never points, across every season, so they are never revoked. Each kind shows its highest tier on the `/stats` card, and the content line and alt text name them.

- **Treinos.** Bronze at 10, prata at 50, ouro at 150 and pago at 365 distinct check-in days. A day that falls in two seasons counts once.
- **Sequência máxima.** Bronze at 7, prata at 30, ouro at 100 and pago at 250: the best run ever over those days, with the same rest-day and pause rules as the points.

A `/pago` that reaches a tier says so in its reply, one line for each tier (`achievementMessage`). A tier already held before that check-in, including one earned before 0.6.0, is not announced, and neither is a second `/pago` on the same day.

The card's check-in count and streak stay per season. Badges are never revoked. The one way a record can shrink is removing a date from `pausedDays`: that date no longer keeps a run open.

### Images

`/stats` and `/ranking` answer with a PNG drawn on the spot from the database and the server's configuration, in the Pago Profile design: the image is always current, and a posted image is never edited afterwards. Each reply carries one line of text and a description (alt text) in Portuguese, so nothing is only in the picture. The point words come from `pointLabelSingular` and `pointLabelPlural`, in capitals, and `emptyRankingText` is drawn without emoji or its final full stop. Medals are always drawn on images, whatever `showMedals` says. The ranking image shows at most 10 members and counts the rest in its footer; a caller below them sees their position in the text line.

Names are each member's server display name, fetched from Discord when the image is drawn and never stored. Characters the image fonts cannot draw (emoji, most non-Latin scripts) are left out; a name with nothing left falls back to the username, then to `MEMBRO`. A member who left the server stays listed under their user name, or `EX-MEMBRO`, with Discord's default avatar.

Figures are optional art behind the images (D-50). The operator imports them with `pnpm --filter @platform/bot-pago figures:import <dir-or-png>...`: each PNG must be 512 × 384, 8-bit with transparency (RGBA, grey with alpha, or a palette with `tRNS`), with the figure cropped at the waist and its head in the top 60 px. The import copies it into `assets/figures/`, bakes its two drop shadows and appends it to `assets/figures/index.json`. The list is append-only, so commit the result and never reorder it: each member keeps the figure their id picks. Until a figure is imported the images draw none. The figure files are the operator's; the repository and its image publish them only with the operator's right to do so.

If an image cannot be drawn or sent (for example when the bot may not attach files in that channel), the reply is the same ranking embed `/pago` shows, with a line saying so.

### Resetting the ranking

Open the server's tab on pago's page and raise `season` by one. The ranking starts from zero, and everyone can `/pago` again that day. Nothing is deleted: set the number back and the earlier season is shown again, with its check-ins.

Set `season` on the server's tab, not on Global, unless every server should move together.

### Correcting points

Add an entry to `adjustments` on the server's tab:

| Entry field | What                                                                                                                                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `userId`    | The member's Discord user ID. In Discord, enable Developer Mode, right-click the member, Copy User ID.                                                                                                                                                                               |
| `points`    | Points to add, or a negative number to take away. -1000 to 1000.                                                                                                                                                                                                                     |
| `season`    | Season the entry counts in, normally the current one. A new entry starts at 0 and cannot be saved until this is set. It is ignored in every other season, so a bonus does not follow a reset.                                                                                        |
| `day`       | Optional. The day the entry applies on (`YYYY-MM-DD`). A dated entry is floored at 0 on that day, so a penalty cannot take a member below what they had; an entry without a day is applied after the whole season, with debt: -5 on 3 leaves 0, and later points pay the debt first. |
| `reason`    |

To cancel a check-in, add an entry with the negative of what it was worth. To take a correction back, remove its entry. A member who never checked in and whose entries add up to zero does not appear in the ranking. The list holds at most 100 entries per server.

Every save is a revision in the Control Center, so the history of who changed which entry is there, and an earlier state can be restored.

### Coming from 0.2.0

Release 0.2.0 kept the season and the adjustments in the database, changed with `/pago-admin`. From 0.3.0 both are configuration and start at season 1 with no adjustments. If `/pago-admin nova-temporada` or `/pago-admin ajustar` was used on a server, carry it over once, on that server's tab:

1. Set `season` to the season the server was in. Its check-ins are stored under that number and show again as soon as the field is saved.
2. Re-enter each adjustment in `adjustments`. The old ones are still in the `adjustments` table of `bot_pago`.

Until the season is set, `/pago` counts into season 1.

If `/pago` answers that the ranking is unavailable, the bot has not received its configuration from the Control Center yet. It refuses to record check-ins rather than guess the season.

## Data and environment

The bot stores check-ins in its own Postgres schema, `bot_pago`, in the `checkins` table: one row per member per day per season per server, with the points it was worth, the multiplier it earned, the penalty it could cost and the rest days in force when it was made. Migration `0003_streak_points.sql` added those last three columns; earlier rows read as x1 with no penalty. The ranking is the fold of those rows plus the configured adjustments for the current season, and it survives restarts and redeploys. The bot never updates or deletes a row; deleting data is a manual database step.

The bot uses the platform environment variables only and needs `DATABASE_URL`, which provisioning writes to `env/pago.env`. It has no additional secrets. It uses the Guilds intent and no privileged intents. Follow the [new bot playbook](../../docs/playbooks/new-bot.md) to provision it locally and connect its own Discord application.

## Deployment

On the VM the bot's Discord identity comes from two GitHub Actions settings, described in the [deploy pipeline](../../docs/13-deploy-pipeline.md): the secret `PAGO_DISCORD_TOKEN` and the variable `PAGO_DISCORD_APPLICATION_ID`. With both set, the next deploy to `main` checks the token against Discord, writes them to `env/pago.env`, provisions the bot's database role and protocol token on first use, and requires the bot to report `ok`. With neither set, pago stays out of the stack. The application must be separate from the platform bot's and hello's.

## Development

```sh
pnpm --filter @platform/bot-pago... build
pnpm --filter @platform/bot-pago test
pnpm --filter @platform/bot-pago figures:import <dir-or-png>...   # operator only; see Images
CONTRACT_TEST_POSTGRES_ADMIN_URL=postgres://postgres:<pw>@127.0.0.1:5432/platform pnpm contract-test bots/pago
```

Give the contract test a disposable Postgres admin URL so its database check runs; without one that check is skipped. `test/store.integration.test.ts` runs the real migration and queries when `TEST_DATABASE_URL` points at a Postgres admin connection, and is skipped otherwise.
