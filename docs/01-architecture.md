# Architecture

Last updated 2026-12-10. Decisions referenced as `D-nn` are in [09-decision-log.md](09-decision-log.md).

## Runtime topology

Everything runs on one GCP VM, orchestrated by one `compose.yaml`. There are two kinds of containers: platform services, which are fixed, and bot containers, which grow over time.

```mermaid
flowchart LR
    subgraph Internet
        D[Discord]
        H[Hugo's browser]
    end

    subgraph VM["GCP VM · docker compose"]
        C[Caddy<br/>TLS + reverse proxy]
        CP[Control plane<br/>TypeScript]
        UI[Dashboard SPA<br/>React + Vite]
        PG[(Postgres<br/>one instance)]
        DS[(Docker socket)]

        subgraph Bots["bot containers · label platform.bot.id"]
            B0[platform-bot<br/>TS SDK]
            B1[hello<br/>TS SDK]
            B2[future bot<br/>Python SDK]
        end
    end

    H -- HTTPS --> C
    C --> UI
    C -- /api --> CP
    CP -- start/stop/logs/events --> DS
    CP -- schema platform --> PG
    CP -- bot protocol<br/>HTTP, internal network --> B0 & B1 & B2
    B0 & B1 & B2 -- schema bot_<id> --> PG
    B0 & B1 & B2 -- gateway websocket --> D
    D -- OAuth2 --> CP
```

## Components

### Control plane

One TypeScript service. It is the only process that touches the Docker socket and the only process that writes the `platform` schema in Postgres.

Responsibilities:

- **Discovery.** Lists containers carrying the `platform.bot.id` label and registers each as a bot. Fetches each bot's manifest over the bot protocol, once per container start: a deploy that replaces a bot's container brings its new manifest, and with it the new config form, without anything else being done. A bot must have been provisioned first (see below); an unprovisioned label is shown as `unprovisioned` and nothing else happens.
- **Provisioning.** `control-plane provision <id>` is a one-shot command run by the operator. It creates the bot's Postgres schema and role, generates the protocol token, and writes `DATABASE_URL` and `PLATFORM_BOT_TOKEN` into `<ENV_DIR>/<id>.env` (`/opt/platform/env` on the VM, `deploy/env/` locally). It is the only time the control plane writes to the host filesystem (D-27).
- **Supervision.** Start, stop, restart. Listens to Docker events to detect crashes and restart loops. Docker's own restart policy performs the restart; the control plane observes and alerts (D-12).
- **Health.** Polls every bot's health endpoint on an interval and records the result.
- **Configuration.** Stores global and per-guild values, validates them against the bot's schema, versions every change, pushes the effective config to the bot and records whether the bot acknowledged it (D-08, D-09).
- **Uploaded media.** Stores images uploaded for embed image fields and audio clips uploaded for `audio` fields, serves them publicly at `/media/<sha256>.<ext>`, and deletes each one once no current configuration references it (D-48). Each audio upload is converted once to Ogg Opus in a short-lived `transcoder` container that the control plane creates from one fixed image, with no network and a read-only root, and removes when it exits. It is the only container the control plane creates (D-57).
- **Logs.** Streams container logs through the Docker API to the dashboard. No log storage of its own (D-14).
- **Alerts.** Posts to a Discord webhook on crash, restart loop, health failure and config push failure (D-15).
- **Auth and API.** Discord OAuth2 login with a user ID allowlist, session cookies, and the JSON API the dashboard consumes (D-11).

The control plane does not run bot code, does not connect to the Discord gateway for bots, and does not know any bot's business logic.

### Dashboard

A React and Vite single page app served as static files by Caddy. It only talks to the control plane API. Configuration forms are rendered generically from each bot's JSON Schema, so adding a bot never requires dashboard changes (D-07). See [05-dashboard.md](05-dashboard.md).

### Bots

Each bot is one container built from its own folder under `bots/`. A bot:

- connects to Discord over the gateway with its own token (D-02, D-05);
- serves the bot protocol on an internal HTTP port that only the control plane can reach;
- owns one Postgres schema and connects with a role that can see nothing else (D-10);
- writes structured JSON logs to stdout and nothing to disk;
- is built on an SDK and declares a manifest. It never implements the protocol by hand.

### SDKs

One per language, `sdks/typescript` first, `sdks/python` in stage 2. An SDK:

- serves the protocol endpoints;
- holds the effective config and exposes a typed, guild-aware accessor to bot code;
- registers slash commands with Discord from the bot's declaration and re-registers them when a config change affects them;
- provides logging, an in-process scheduler, graceful shutdown and a database handle scoped to the bot's schema.

The protocol, not the SDK, is the contract. Both SDKs must pass the same contract test suite (D-04).

### Postgres

One instance, one database, one schema per bot plus a `platform` schema. See [04-data-model.md](04-data-model.md).

### Caddy

Terminates TLS, serves the dashboard static files, and proxies `/api`, `/auth`, `/healthz` and `/media` to the control plane. `/media/*` serves uploaded embed images without a session, because Discord fetches them by URL (D-48). `/internal/*` and `/v1/*` return 404, so the bot-facing and loopback-only endpoints are never public. Nothing else is exposed to the internet. Bot protocol ports and Postgres are only on the internal compose network.

## Process and isolation model

| Concern            | Choice                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit of deployment | One container per bot, one image per bot.                                                                                                                    |
| Discord identity   | One application and token per bot.                                                                                                                           |
| Restart            | Docker `restart: unless-stopped`. A dashboard stop is a deliberate stop and stays stopped until the next deploy or `docker compose up` starts the container. |
| Crash loop         | Control plane counts `die` events per container. More than 5 in 10 minutes marks the bot `crash-looping`, alerts, and stops it.                              |
| Resources          | Each bot container gets a memory limit in compose. Default 256 MB, overridable per bot.                                                                      |
| Network            | One internal network. Only Caddy publishes ports.                                                                                                            |
| Data               | One schema and one role per bot. Cross-bot queries are impossible by construction.                                                                           |
| Secrets            | One env file per bot, mounted from the VM, holding only that bot's token and database URL. See [06-operations.md](06-operations.md).                         |

## How a bot gets into the platform

1. `pnpm new-bot <id> --lang ts` copies the template to `bots/<id>`, writes the manifest with the id, and appends a service block to `compose.yaml` with the right label, env file and network.
2. The pull request merges. The pipeline builds the bot's image, runs the contract tests against it, and deploys. The new service is listed in compose but has no env file yet, so it does not start.
3. On the VM, `docker compose run --rm control-plane provision <id>` creates the schema, role and protocol token and writes them into `/opt/platform/env/<id>.env`. Hugo creates the Discord application, invites it to a server, and adds `DISCORD_TOKEN` and `DISCORD_APPLICATION_ID` to the same file. For a bot managed from GitHub (`hello` and `pago` today, and the platform bot), those two values come from GitHub settings instead, and each deploy writes them into the env file (see [13-deploy-pipeline.md](13-deploy-pipeline.md)).
4. `docker compose up -d <id>` starts it. The control plane sees the label, fetches the manifest, and the bot appears in the dashboard with its config form. Every later deploy carries it along.

No platform code changes, no dashboard changes, no database migrations in the platform schema.

## Request paths worth knowing

**Config edit.** Dashboard `PUT /api/v1/bots/:id/config/global` → control plane validates against schema → writes new revision in `platform.config_revisions` → computes effective config → `POST http://<id>:8080/v1/config` to the bot → bot applies, replies with the version it now runs → control plane records `applied_version`. If the push fails, the revision is saved, the control plane retries three times with backoff, and an alert fires after the retries are exhausted. The bot is then marked stale (the row reads "Config not applied"). A restart does not clear it: only an acknowledged push does. The operator presses "Send again" (D-44). See [03-config-model.md](03-config-model.md).

**Bot startup.** Container starts → SDK reads `PLATFORM_URL`, `PLATFORM_BOT_TOKEN`, `DISCORD_TOKEN`, `DATABASE_URL` from env → runs the bot's own migrations against its schema → `GET $PLATFORM_URL/v1/bots/<id>/config` → connects to the Discord gateway → registers commands → reports ready on `/v1/health`.

**Crash.** Container dies → Docker restarts it → control plane receives the `die` event, increments the restart counter, posts a webhook alert with the last 50 log lines attached as a file → if more than 5 die events fall in 10 minutes, stops the container and marks it `crash-looping`. A die that follows a dashboard stop or restart, or a Docker kill (docker stop/kill, compose recreate or down) within 30 s, is deliberate and raises no alert.

## What is deliberately not here

- No message queue. The control plane talks to bots over HTTP on a private network. A queue earns its place when a second consumer appears.
- No service mesh, no Kubernetes, no Nomad. Compose is enough for one VM and one operator.
- No per-bot public HTTP. Bots use the gateway, so nothing inbound is needed. Interaction endpoints over HTTP come back on the table together with the deferred API gateway.
