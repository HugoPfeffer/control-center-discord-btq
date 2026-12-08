# pago

A daily check-in counter for a Counter-Strike aim training routine. Members send `/pago` after training; the bot keeps a per-server ranking of who has trained on the most days.

## Commands

| Command | Who      | Reply                                                                                                                                                                                          |
| ------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/pago` | Everyone | Public. The first of the day counts one point and confirms the member's new total. Any further `/pago` that day says it does not count. Both are followed by the server's ranking as an embed. |

Replies are in Brazilian Portuguese. The ranking mentions members without notifying them.

## Configuration

| Field      | Scope | Default             | What                                                                                          |
| ---------- | ----- | ------------------- | --------------------------------------------------------------------------------------------- |
| `timezone` | guild | `America/Sao_Paulo` | Timezone whose midnight starts a new `/pago` day. Editable live in the dashboard, per server. |

## Data and environment

Check-ins are stored in the bot's own Postgres schema, `bot_pago`, in the `checkins` table (one row per member per day per server). The ranking survives restarts and redeploys. The bot never deletes check-ins.

The bot uses the platform environment variables only and needs `DATABASE_URL`, which provisioning writes to `env/pago.env`. It has no additional secrets. It uses the Guilds intent and no privileged intents. Follow the [new bot playbook](../../docs/playbooks/new-bot.md) to provision it and connect its own Discord application.

## Development

```sh
pnpm --filter @platform/bot-pago... build
pnpm --filter @platform/bot-pago test
pnpm contract-test bots/pago --postgres-admin-url "$TEST_POSTGRES_ADMIN_URL"
```

Give the contract test a disposable Postgres admin URL so its database check runs; without one that check is skipped. `test/store.integration.test.ts` runs the real migration and queries when `TEST_DATABASE_URL` points at a Postgres admin connection, and is skipped otherwise.
