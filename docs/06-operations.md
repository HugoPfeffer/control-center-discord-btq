# Operations

Last updated 2026-12-07. Several values below are marked TBD and tracked in [10-open-decisions.md](10-open-decisions.md).

## The VM

| Item            | Value                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Provider        | GCP Compute Engine, existing project. Every resource is created by Terraform, see [12-infrastructure.md](12-infrastructure.md). |
| Machine type    | `var.machine_type`, default `e2-small`. See open decision OD-01.                                                                |
| OS              | `var.os_image`, default Debian 12. Docker Engine and the compose plugin installed by the startup script. See OD-02.             |
| Disk            | 30 GB balanced persistent disk. Postgres volume and Docker images live here.                                                    |
| Firewall        | Inbound 22 only from the IAP TCP forwarding range, 80 and 443 from anywhere. Nothing else.                                      |
| Service account | Dedicated VM service account with no roles in stage 1. Secret Manager access is added when secrets move there.                  |
| Domain          | Required for TLS and OAuth redirect. See OD-05.                                                                                 |

## What runs

`deploy/compose.yaml` declares:

| Service         | Image                               | Ports             | Notes                                                                                                                                               |
| --------------- | ----------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `caddy`         | `caddy:2`                           | 80, 443 published | Auto TLS via Let's Encrypt. Serves `dashboard` static files from a volume built by the dashboard image. Proxies `/api`, `/auth` to `control-plane`. |
| `control-plane` | built from `platform/control-plane` | none published    | Mounts `/var/run/docker.sock` read-write and `./env`, the latter used only by the `provision` command.                                              |
| `dashboard`     | built from `platform/dashboard`     | none              | Build-only container that copies `dist/` into the volume Caddy serves.                                                                              |
| `postgres`      | `postgres:16`                       | none published    | Named volume `pgdata`. Init script creates `platform_cp`.                                                                                           |
| `<bot-id>` × N  | built from `bots/<id>`              | none published    | Label `platform.bot.id=<id>`, `env_file: ./env/<id>.env`, `restart: unless-stopped`, `mem_limit: 256m`. Added by the generator.                     |

One network, `platform`, internal. Only Caddy publishes ports.

## Secrets

Stage 1: env files on the VM under `deploy/env/`, mode `0600`, owned by the deploy user, excluded from git by `.gitignore`. Templates with every variable name and no values live in `deploy/env.example/`.

| File           | Contents                                                                                                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `platform.env` | `POSTGRES_PASSWORD`, `PLATFORM_DB_URL`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `OAUTH_REDIRECT_URL`, `PLATFORM_ADMIN_DISCORD_IDS`, `SESSION_SECRET`, `ALERT_WEBHOOK_URL`, `PUBLIC_URL` |
| `<bot-id>.env` | `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID`, `DATABASE_URL`, `PLATFORM_BOT_TOKEN`, plus bot-specific secrets                                                                                    |

`DATABASE_URL` and `PLATFORM_BOT_TOKEN` in a bot's file are written by `docker compose run --rm control-plane provision <id>`. Hugo writes the Discord values by hand.

Moving to GCP Secret Manager later means replacing the env files with a small entrypoint that fetches secrets into the environment. The variable names and the contract do not change. This is why the contract talks about environment variables and never about files.

Secret scanning: TruffleHog as a pre-commit hook and in CI, carried over from the previous repository, including its rules under `.claude/rules/`.

## Logs

Docker's `json-file` logging driver with `max-size: 20m` and `max-file: 5` per container, so every container keeps roughly its last 100 MB on the VM disk and nothing grows unbounded. The control plane reads logs through the Docker API, never from the files directly, so the driver can change later.

Viewing logs: the dashboard, or `docker compose logs -f <id>` over SSH. Nothing ships off the VM.

## Alerts

One Discord webhook, in a channel in Hugo's server, set as `ALERT_WEBHOOK_URL`. The control plane posts on:

| Event                                                                     | Message includes                                           |
| ------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Container died unexpectedly                                               | bot id, exit code, last 50 log lines as a file attachment. |
| Crash loop detected and bot stopped                                       | bot id, restart count, window.                             |
| Health `degraded` for more than 5 minutes, or unreachable for more than 2 | bot id, failing checks.                                    |
| Config push failed after retries                                          | bot id, version, error.                                    |
| Control plane started                                                     | version. Doubles as a "the VM rebooted" signal.            |

Alerts are rate limited to one per bot per event kind per 15 minutes.

## Deploying

Deploys are done by the pipeline, see [13-deploy-pipeline.md](13-deploy-pipeline.md). A push to `main` builds the images, pushes them to GitHub Container Registry, copies `compose.yaml`, `Caddyfile` and `deploy.sh` to `/opt/platform` on the VM over IAP SSH, and runs `deploy.sh <sha>`, which pulls, restarts, smoke tests and rolls back on failure. The VM never has a git checkout and nothing is built on it.

What stays manual, each done once:

```bash
# first deploy only: create the platform env file, then re-run the workflow
gcloud compute ssh platform-vm --tunnel-through-iap --zone <zone>
sudo cp /opt/platform/env.example/platform.env /opt/platform/env/platform.env
sudo $EDITOR /opt/platform/env/platform.env
```

```bash
# per bot, first time only: provision, then fill in the Discord values
cd /opt/platform
sudo docker compose run --rm control-plane provision <id>
sudo $EDITOR env/<id>.env                 # DISCORD_TOKEN and DISCORD_APPLICATION_ID
sudo docker compose up -d <id>
```

Rolling back by hand, if ever needed:

```bash
cd /opt/platform && sudo ./deploy.sh "$(cat .previous-tag)"
```

Bots keep running while the control plane restarts. They notice nothing except a brief gap in health polling.

Local development uses `deploy/compose.dev.yaml` as an override that replaces image references with build contexts, so `docker compose -f compose.yaml -f compose.dev.yaml up --build` runs the same topology from source.

## Runbook

| Situation                      | Action                                                                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bot shows `crash-looping`      | Open logs page, read the last lines before each restart. Fix, redeploy, then press Start. The state clears when the bot reaches `ok`.                                              |
| Bot shows `config stale`       | Check bot health. If `degraded` with a database check failing, the bot is up but cannot apply. Restart it; it fetches current config on boot.                                      |
| Dashboard login fails with 403 | Your Discord user ID is not in `PLATFORM_ADMIN_DISCORD_IDS`. Edit `env/platform.env` and restart `control-plane`.                                                                  |
| Caddy cannot get a certificate | DNS does not point at the VM or port 80 is blocked. Fix DNS or firewall; Caddy retries on its own.                                                                                 |
| Deploy failed and rolled back  | The alert carries the smoke output. The previous tag is live. Fix forward on `main`; nothing on the VM needs touching.                                                             |
| Disk full                      | `docker image prune -af` removes images from previous deploys. Every SHA-tagged image stays on GitHub Container Registry, so any of them can be pulled again. Check `pgdata` size. |
| Postgres down                  | Bots go `degraded` with `database: fail` and keep answering interactions that do not need it. `docker compose restart postgres`.                                                   |
| Lost a bot token               | Regenerate in the Discord portal, update `env/<id>.env`, `docker compose up -d <id>`.                                                                                              |
| Need a bot gone                | Remove its compose block and folder in a pull request; the next deploy runs `--remove-orphans`. Then drop its schema and role by hand. The platform never drops data on its own.   |
