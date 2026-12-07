# Operations

Last updated 2026-12-07. Several values below are marked TBD and tracked in [10-open-decisions.md](10-open-decisions.md).

## The VM

| Item            | Value                                                                                                      |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| Provider        | GCP Compute Engine, existing project.                                                                      |
| Machine type    | TBD. Floor is `e2-small`. See open decision OD-01.                                                         |
| OS              | TBD. Recommendation is Debian 12 with Docker Engine and the compose plugin. See OD-02.                     |
| Disk            | 30 GB balanced persistent disk. Postgres volume and Docker images live here.                               |
| Firewall        | Inbound 22 from Hugo's IP or via IAP TCP forwarding, 80 and 443 from anywhere. Nothing else.               |
| Service account | Default compute SA with no extra roles in stage 1. Secret Manager access is added when secrets move there. |
| Domain          | Required for TLS and OAuth redirect. See OD-05.                                                            |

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

## Deploying (stage 1, manual)

Initial setup, once:

```bash
# on the VM: install Docker Engine and the compose plugin from Docker's apt repository
# following https://docs.docker.com/engine/install/debian/ , then:
git clone <repo> ~/platform && cd ~/platform/deploy
cp -r env.example env && chmod 600 env/*.env
$EDITOR env/platform.env            # fill in values
docker compose up -d caddy postgres control-plane dashboard
```

Adding or updating a bot:

```bash
cd ~/platform && git pull
cd deploy
docker compose run --rm control-plane provision <id>   # first time only: schema, role, token, env file
$EDITOR env/<id>.env                                   # first time only: DISCORD_TOKEN and DISCORD_APPLICATION_ID
docker compose up -d --build <id>
```

Updating the platform:

```bash
cd ~/platform && git pull
cd deploy && docker compose up -d --build control-plane dashboard
```

Bots keep running while the control plane restarts. They notice nothing except a brief gap in health polling.

A CI-driven path (build in GitHub Actions, push to Artifact Registry, VM pulls) replaces the `--build` steps in a later stage. See OD-03.

## Runbook

| Situation                      | Action                                                                                                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bot shows `crash-looping`      | Open logs page, read the last lines before each restart. Fix, redeploy, then press Start. The state clears when the bot reaches `ok`.                          |
| Bot shows `config stale`       | Check bot health. If `degraded` with a database check failing, the bot is up but cannot apply. Restart it; it fetches current config on boot.                  |
| Dashboard login fails with 403 | Your Discord user ID is not in `PLATFORM_ADMIN_DISCORD_IDS`. Edit `env/platform.env` and restart `control-plane`.                                              |
| Caddy cannot get a certificate | DNS does not point at the VM or port 80 is blocked. Fix DNS or firewall; Caddy retries on its own.                                                             |
| Disk full                      | `docker system prune -f` removes dangling images from `--build`. Check `pgdata` size.                                                                          |
| Postgres down                  | Bots go `degraded` with `database: fail` and keep answering interactions that do not need it. `docker compose restart postgres`.                               |
| Lost a bot token               | Regenerate in the Discord portal, update `env/<id>.env`, `docker compose up -d <id>`.                                                                          |
| Need a bot gone                | Remove its compose block and folder, `docker compose up -d --remove-orphans`, then drop its schema and role by hand. The platform never drops data on its own. |
