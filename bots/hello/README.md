# hello

The smallest bot that passes the contract. It exists so the SDK, the contract tests and the deploy pipeline always have one real bot to run against, and so `templates/bot-typescript` has something to be extracted from.

## Commands

| Command  | What                                                                   |
| -------- | ---------------------------------------------------------------------- |
| `/hello` | Replies `<greeting>, <your display name>!` with the server's greeting. |

## Configuration

| Field      | Scope | Default | Meaning                 |
| ---------- | ----- | ------- | ----------------------- |
| `greeting` | guild | `Hello` | The word `/hello` uses. |

Edit it in the dashboard. The change reaches the running bot without a restart.

## Environment

Only the variables the platform guarantees (`docs/02-bot-contract.md` section 2.3). No bot-specific secrets. No database: `DATABASE_URL` may be unset.

## Develop

```sh
pnpm --filter @platform/bot-hello... build   # SDK and bot
pnpm --filter @platform/bot-hello generate   # regenerate src/config.generated.ts after editing configSchema
pnpm --filter @platform/bot-hello test
pnpm contract-test bots/hello                # needs Docker; add --local to run the built bot as a process instead
```

Run it offline, with no Discord and no control plane:

```sh
BOT_ID=hello DISCORD_TOKEN=contract-test DISCORD_APPLICATION_ID=0 \
PLATFORM_URL=http://127.0.0.1:1 PLATFORM_BOT_TOKEN=dev-token-change-me \
node bots/hello/dist/index.js
```

Then `curl -H 'Authorization: Bearer dev-token-change-me' localhost:8080/v1/health`.
