# platform-bot (Control Center)

The platform's own bot (D-19). It tells a server how its bots are managed and where the dashboard is. Its Discord application is also the OAuth2 application for dashboard login, so its client id and secret live in the platform env file.

## Commands

| Command | What                                                                                                                           |
| ------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `/help` | Replies privately with the server's help text, a blank line, and `Dashboard: <address>` (or `Dashboard: not configured yet.`). |

## Configuration

| Field          | Scope  | Default                               | Meaning                                                               |
| -------------- | ------ | ------------------------------------- | --------------------------------------------------------------------- |
| `dashboardUrl` | global | `null`                                | Public `http(s)` address of the dashboard. `null` until configured.   |
| `helpText`     | guild  | A short paragraph on how bots are run | What `/help` says. Each server can have its own. Max 1500 characters. |

Edit both in the dashboard. The change reaches the running bot without a restart. Discord rejects messages over 2000 characters, so the help text is truncated with `…` if the reply would exceed that; the dashboard line is never cut.

## Environment

Only the variables the platform guarantees (`docs/02-bot-contract.md` section 2.3). No bot-specific variables. No database: `DATABASE_URL` may be unset.

The bot's token and secret values are never committed and never pasted into chat or issues.

## Discord application setup

1. In the Discord developer portal create an application named Control Center.
2. Bot tab: reset and copy the token; leave all privileged intents off.
3. OAuth2 tab: add the redirect `https://<reserved-external-ip>/auth/callback` (for local runs `http://127.0.0.1:8080/auth/callback`); copy the client id and client secret.
4. Invite the bot to a server with `https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=0`.
5. On the VM: `docker compose run --rm control-plane provision platform-bot`, then put `DISCORD_TOKEN` and `DISCORD_APPLICATION_ID` in `env/platform-bot.env`, and `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` and `PLATFORM_ADMIN_DISCORD_IDS` (your own Discord user id) in `env/platform.env`; `docker compose up -d platform-bot` and restart `control-plane`.
6. In the dashboard open the bot's global configuration and set `dashboardUrl` to `https://<reserved-external-ip>`; in Discord run `/help`.

## Develop

```sh
pnpm --filter @platform/bot-platform-bot... build   # SDK and bot
pnpm --filter @platform/bot-platform-bot generate   # regenerate src/config.generated.ts after editing configSchema
pnpm --filter @platform/bot-platform-bot test
pnpm contract-test bots/platform-bot                # needs Docker; add --local to run the built bot as a process instead
```

Run it offline, with no Discord and no control plane:

```sh
BOT_ID=platform-bot DISCORD_TOKEN=contract-test DISCORD_APPLICATION_ID=0 \
PLATFORM_URL=http://127.0.0.1:1 PLATFORM_BOT_TOKEN=dev-token-change-me \
node bots/platform-bot/dist/index.js
```

Then `curl -H 'Authorization: Bearer dev-token-change-me' localhost:8080/v1/health`.
