# Dev stack

`pnpm dev:stack` (runs `tools/dev-stack/stack.mjs`) starts the platform on one machine with no Docker and no Postgres. It is for manual UI work and for Playwright in CI.

Build first: `pnpm --filter @platform/bot-hello... build && pnpm --filter @platform/bot-platform-bot build && pnpm --filter @platform/control-plane build`. Build the dashboard with `pnpm --filter @platform/dashboard build` to have it served; otherwise `/` answers with a "not built" text.

Then open `http://127.0.0.1:8080/dev/login` (or `PORT=<n>`), which sets the session cookie and redirects to the dashboard. With the Vite dev server running, use `http://localhost:5173/dev/login` and let Vite proxy `/api` to the stack.

## What is real and what is fake

Real:

- The control-plane HTTP app (`platform/control-plane/dist`), the supervisor, the health poller, config validation and the dashboard API.
- Three bots running the SDK as child processes: `hello` (`bots/hello`), `demo-tracker` (`tools/dev-stack/demo-bot`, a config-only bot that exercises every scope and widget) and `platform-bot` (`bots/platform-bot`, the platform's own bot). Each speaks the bot protocol on its own port.

Fake:

- Storage is in memory (`MemoryStore`). Nothing survives a restart.
- Docker is replaced by `DevDocker`, which starts and stops the bot processes directly. Start, stop, restart and logs behave as the API expects, but there are no container images or restart policies.
- Discord is offline by default (`DISCORD_TOKEN=contract-test`), so bots report `degraded` health and have no gateway. A bot can run against real Discord; see below.
- `stranger` is a container with no bot row and no process. It shows as unprovisioned.
- Login is `/dev/login`, which skips Discord OAuth and signs in as the operator.

## Ports

| Port  | What                                                 |
| ----- | ---------------------------------------------------- |
| 8080  | Control plane and built dashboard (`PORT` overrides) |
| 18081 | `hello` protocol port                                |
| 18082 | `demo-tracker` protocol port                         |
| 18083 | `platform-bot` protocol port                         |
| 5173  | Vite dev server, if you run it                       |

Stop the stack with Ctrl-C; it stops the bot processes too. Open log streams (a browser tab on the Logs page, or `curl -N` on the stream) are ended first, and the process exits within 3 seconds even if a connection stays open. A second Ctrl-C while it is stopping does nothing.

## Run a bot against real Discord

Optional. The gateway needs only outbound access, so no Docker or tunnel is involved. Do this for one bot at a time while you work on it.

1. Create the Discord application as described in `bots/platform-bot/README.md` ("Discord application setup", steps 1 to 4).
2. Create `tools/dev-stack/env/platform-bot.env` with two lines, `DISCORD_TOKEN=` and `DISCORD_APPLICATION_ID=`, filled in. The `env/` folder is gitignored. The token must never be committed or pasted anywhere: not into chat, an issue, a command line or a screenshot.
3. Run `pnpm dev:stack`. The startup output prints one line per bot, for example `platform-bot: real Discord credentials from tools/dev-stack/env/platform-bot.env`. Values are never printed.
4. Open `http://127.0.0.1:8080/dev/login`, open the bot's configuration and set the dashboard address in the Global tab.
5. In the Discord server where the bot is invited, run `/help`.

With real credentials the bot's health becomes `ok` and its guild count appears on the bot's page. Only `DISCORD_TOKEN` and `DISCORD_APPLICATION_ID` are read from the file; everything else comes from the stack. If the file exists but either key is missing or empty, the stack prints a warning that names the key and runs the bot offline. Removing the file returns the bot to offline mode on the next `pnpm dev:stack` start.
