# pago

A daily check-in counter for a Counter-Strike aim training routine. Members send `/pago` after training; the bot keeps a per-server ranking by points, one per check-in unless configured otherwise, in seasons an administrator can restart.

## Commands

| Command                      | Who            | Reply                                                                                                                                                                                        |
| ---------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/pago`                      | Everyone       | Public. The first of the day counts and confirms the member's new total. Any further `/pago` that day says it does not count. Both are followed by the server's ranking as an embed.         |
| `/pago-admin nova-temporada` | Administrators | Public. Starts a new season: the ranking restarts from zero and everyone can `/pago` again that day. Earlier seasons stay in the database.                                                   |
| `/pago-admin temporadas`     | Administrators | Private. Lists the server's seasons: when each started and how many participants, check-ins and adjustments it holds.                                                                        |
| `/pago-admin ajustar`        | Administrators | Public. Adds points to a member (`pontos`, negative to take away) in the current season, with an optional `motivo`. Says who adjusted whom, by how much, and the new total.                  |
| `/pago-admin desfazer`       | Administrators | Public. Undoes a member's check-in for the current day. Its points leave the ranking and the member's next `/pago` that day counts again.                                                    |
| `/pago-admin apagar`         | Administrators | Public. Permanently deletes the check-ins and adjustments of the current season (`alvo: atual`) or of every earlier season (`alvo: anteriores`). Only runs with `confirmar` set to `APAGAR`. |

Replies are in Brazilian Portuguese and mention members without notifying them. `/pago-admin` is visible to members with the Administrator permission; a server owner can change who sees it under Server Settings, Integrations.

Starting a new season is the way to reset a ranking: it deletes nothing. `apagar` is the only command that cannot be undone.

## Configuration

All fields are editable live in the dashboard. Each has a global value and can be overridden per server.

| Group    | Field                | Default                                                                                   | What                                                                                                                                    |
| -------- | -------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Ranking  | `timezone`           | `America/Sao_Paulo`                                                                       | Timezone the `/pago` day is counted in.                                                                                                 |
| Ranking  | `dayStartHour`       | `0`                                                                                       | Hour, 0 to 23, at which a new day starts. With `4`, a `/pago` at 01:30 counts for the previous day and the daily limit resets at 04:00. |
| Ranking  | `pointsPerCheckin`   | `1`                                                                                       | Points one counted `/pago` is worth, 1 to 100. Applies to check-ins made after the change; earlier ones keep their points.              |
| Ranking  | `rankingSize`        | `25`                                                                                      | How many members the embed lists, 1 to 25, before it says how many more there are.                                                      |
| Embed    | `embedTitle`         | `🏆 Ranking de treinos`                                                                   | Title of the embed. `{season}` becomes the season number.                                                                               |
| Embed    | `embedColor`         | `#2ecc71`                                                                                 | Colour of the embed's side bar.                                                                                                         |
| Embed    | `embedFooter`        | `Só um /pago por dia conta para o ranking.`                                               | Small text under the ranking, `{season}` allowed. Empty for no footer.                                                                  |
| Embed    | `emptyRankingText`   | `Ninguém pagou o treino ainda.`                                                           | Shown while nobody has points in the current season.                                                                                    |
| Embed    | `showMedals`         | on                                                                                        | 🥇 🥈 🥉 for the first three positions instead of numbers.                                                                              |
| Embed    | `pointLabelSingular` | `treino`                                                                                  | Word after a total of one, as in "1 treino".                                                                                            |
| Embed    | `pointLabelPlural`   | `treinos`                                                                                 | Word after any other total, as in "12 treinos". Change both to `ponto` and `pontos` if a check-in is worth more than one.               |
| Messages | `countedMessage`     | `✅ Treino pago, {user}! Você agora tem **{total}** no ranking.`                          | Message above the ranking when a `/pago` counts.                                                                                        |
| Messages | `repeatMessage`      | ``⚠️ {user}, você já usou `/pago` hoje. Esta tentativa não conta pontos para o ranking.`` | Message above the ranking when the member already used `/pago` that day.                                                                |

In the two messages, `{user}` mentions the member, `{total}` is their total with its label ("12 treinos") and `{season}` is the season number.

Changing `timezone` or `dayStartHour` moves the day boundary from then on. Check-ins already recorded keep their day, so around the change a member can gain or lose one check-in.

## Data and environment

The bot stores its data in its own Postgres schema, `bot_pago`: `checkins` (one row per member per day per season per server, with the points it was worth), `adjustments` (one row per `/pago-admin ajustar`, with who made it and why) and `seasons`. The ranking is the sum of both for the current season and survives restarts and redeploys. Rows are deleted only by `/pago-admin desfazer` (one check-in) and `/pago-admin apagar` (check-ins and adjustments, and for `anteriores` the record of when those seasons started).

The bot uses the platform environment variables only and needs `DATABASE_URL`, which provisioning writes to `env/pago.env`. It has no additional secrets. It uses the Guilds intent and no privileged intents. Follow the [new bot playbook](../../docs/playbooks/new-bot.md) to provision it locally and connect its own Discord application.

## Deployment

On the VM the bot's Discord identity comes from two GitHub Actions settings, described in the [deploy pipeline](../../docs/13-deploy-pipeline.md): the secret `PAGO_DISCORD_TOKEN` and the variable `PAGO_DISCORD_APPLICATION_ID`. With both set, the next deploy to `main` checks the token against Discord, writes them to `env/pago.env`, provisions the bot's database role and protocol token on first use, and requires the bot to report `ok`. With neither set, pago stays out of the stack. The application must be separate from the platform bot's and hello's.

## Development

```sh
pnpm --filter @platform/bot-pago... build
pnpm --filter @platform/bot-pago test
pnpm contract-test bots/pago --postgres-admin-url "$TEST_POSTGRES_ADMIN_URL"
```

Give the contract test a disposable Postgres admin URL so its database check runs; without one that check is skipped. `test/store.integration.test.ts` runs the real migration and queries when `TEST_DATABASE_URL` points at a Postgres admin connection, and is skipped otherwise.
