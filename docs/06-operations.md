# Operations

Last updated 2026-12-10. Open items are tracked in [10-open-decisions.md](10-open-decisions.md).

## The VM

| Item            | Value                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Provider        | GCP Compute Engine, existing project. Every resource is created by Terraform, see [12-infrastructure.md](12-infrastructure.md). |
| Machine type    | `var.machine_type`, default `e2-small`. Decided at M6 (D-46).                                                                   |
| OS              | `var.os_image`, default Debian 12. Docker Engine and the compose plugin installed by the startup script. Decided at M6 (D-46).  |
| Disk            | 30 GB balanced persistent disk. Postgres volume and Docker images live here.                                                    |
| Firewall        | Inbound 22 only from the IAP TCP forwarding range, 80 and 443 from anywhere. Nothing else.                                      |
| Service account | Dedicated VM service account with no roles in stage 1. Secret Manager access is added when secrets move there.                  |
| Public endpoint | HTTPS on the reserved external IPv4 address. Register `https://<external-ip>/auth/callback` in Discord. See D-41.               |

## What runs

`deploy/compose.yaml` declares:

| Service         | Image                               | Ports             | Notes                                                                                                                                                                                                                                                    |
| --------------- | ----------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `caddy`         | `caddy:2.11.9`                      | 80, 443 published | Auto TLS (IP certificate for the reserved address). Serves `dashboard` static files from a volume built by the dashboard image. Proxies `/api`, `/auth`, `/healthz` and the public `/media` (D-48) to `control-plane`; `/internal` and `/v1` return 404. |
| `control-plane` | built from `platform/control-plane` | 127.0.0.1:8080    | Mounts `/var/run/docker.sock` read-write and `./env`, the latter used only by the `provision` command. `TRANSCODER_IMAGE` names the image it converts audio uploads with (D-57).                                                                         |
| `transcoder`    | built from `platform/transcoder`    | none              | Profile `tools`: compose never starts it. The deploy pulls it; the control plane creates one container per audio upload (no network, read-only, non-root, 256 MiB, 30 s) and removes it (D-57).                                                          |
| `dashboard`     | built from `platform/dashboard`     | none              | Build-only container that copies `dist/` into the volume Caddy serves.                                                                                                                                                                                   |
| `postgres`      | `postgres:16.16`                    | none published    | Named volume `pgdata`. Init script creates `platform_cp`.                                                                                                                                                                                                |
| `<bot-id>` × N  | built from `bots/<id>`              | none published    | Label `platform.bot.id=<id>`, `env_file: ./env/<id>.env`, `restart: unless-stopped`, `mem_limit: 256m`. Added by the generator.                                                                                                                          |

All networked services use the `platform` bridge. Caddy publishes the public ports. The control plane also publishes its smoke endpoints on VM loopback.

## Secrets

Stage 1: env files on the VM under `/opt/platform/env/`, mode `0600`, owned by root, excluded from git by `.gitignore`. Templates with every variable name and no values live in `deploy/env.example/`.

| File                | Contents                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `postgres_password` | Postgres initialization password, mounted as a file readable by the container inside the root-only host directory.                                                       |
| `platform.env`      | `PLATFORM_DB_URL`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `OAUTH_REDIRECT_URL`, `PLATFORM_ADMIN_DISCORD_IDS`, `SESSION_SECRET`, `ALERT_WEBHOOK_URL`, `PUBLIC_URL` |
| `<bot-id>.env`      | `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID`, `DATABASE_URL`, `PLATFORM_BOT_TOKEN`, plus bot-specific secrets                                                               |

`DATABASE_URL` and `PLATFORM_BOT_TOKEN` in a bot's file are written by `docker compose run --rm control-plane provision <id>`. The Discord values depend on the bot. For the platform bot and for the GitHub-managed bots (`hello`, `pago`, `bebu`), they come from GitHub settings, and each deploy writes them into `platform-bot.discord.env`, `platform.discord.env` and `<id>.env`. These files are read after the hand-edited ones, so their values win. Only other bots have their Discord values written by hand.

Moving to GCP Secret Manager later means replacing the env files with a small entrypoint that fetches secrets into the environment. The variable names and the contract do not change. This is why the contract talks about environment variables and never about files.

Secret scanning: TruffleHog as a pre-commit hook and in CI, carried over from the previous repository, including its rules under `.claude/rules/`.

## Logs

Docker's `json-file` logging driver with `max-size: 20m` and `max-file: 5` per container, set for the whole daemon in the startup script's `daemon.json`. Every container keeps roughly its last 100 MB on the VM disk and nothing grows unbounded. The control plane reads logs through the Docker API, never from the files directly, so the driver can change later.

Viewing logs: the dashboard, or `docker compose logs -f <id>` over SSH. Nothing ships off the VM.

## Uploaded images and audio

Images uploaded in the embed widget are stored by the control plane in `platform.media` and served publicly at `PUBLIC_URL/media/<sha256>.<ext>`, because Discord fetches embed images by URL and sends no cookie (D-48). They live only as long as a bot's current configuration references them: after every configuration write, and on the hourly retention tick, the control plane deletes every unreferenced image that was used before or was uploaded more than 24 hours ago. They are rows in Postgres, up to 5 MiB each, so they count toward the size of `pgdata` and share its lack of backups (OD-10).

Audio clips follow the same rules (D-57). An upload of mp3, ogg or wav is converted to Ogg Opus by a `transcoder` container that the control plane creates for that upload and removes afterwards; only the result is stored, named by its SHA-256 at `/media/<sha256>.ogg`. If uploads answer 503, the transcoder image is missing on the VM (`docker image ls | grep transcoder`; the deploy pulls it) or four uploads are already waiting. A container labelled `platform.transcoder` left behind by a crash is removed when the control plane starts.

The configuration stores the absolute URL. After a change of `PUBLIC_URL` the images are kept, because the reference check matches the `/media/<sha256>.<ext>` path whatever the host, but the stored URLs still point at the old origin, and Discord fetches them from there. Upload them again, or change the host in each field, after moving the address.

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

A green push to `main` publishes SHA-tagged images. The pipeline installs the release over IAP, checks it through Caddy and restores the previous healthy release on activation failure. For package visibility, first-time secrets and recovery, follow the [deploy pipeline runbook](13-deploy-pipeline.md#first-deploy-and-recovery).

For the platform bot, `hello`, `pago` and `bebu`, set the Discord credentials in GitHub Actions. The deploy provisions them. For any other bot, open an IAP SSH session after the core services are healthy, enter a root shell and run the following with its actual id.

```bash
cd /opt/platform/current
docker compose run --rm control-plane provision <id>
editor env/<id>.env                        # fill in DISCORD_TOKEN and DISCORD_APPLICATION_ID
docker compose up -d <id>
```

Subsequent deploys include the bot when its env file exists. Run Compose operations from `/opt/platform/current` in the root shell. To roll back to the preceding healthy release, run `./deploy.sh "$(cat /opt/platform/.previous-tag)"` from there.

Local development uses `deploy/compose.dev.yaml` as an override that replaces image references with build contexts. From `deploy/`, `export COMPOSE_FILE=compose.yaml:compose.dev.yaml` once, then `docker compose up --build` runs the same topology from source. See [deploy/README.md](../deploy/README.md).

## Runbook

| Situation                      | Action                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bot shows `crash-looping`      | Open logs page, read the last lines before each restart. Fix, then redeploy. Any start clears it once the bot reports health `ok`: Start in the dashboard, a deploy, or `docker compose up -d` / `docker start` over SSH (recorded as `bot.started_externally`, which also re-arms crash alerts). A redeploy that carries the fix therefore needs no Start. A still-broken image crash-loops again and is stopped after more than 5 exits in 10 minutes. |
| Bot shows `config stale`       | Check bot health. If `degraded` with a database check failing, fix the database first. Then press "Send again" (`POST /api/v1/bots/:id/config/push`). A restart alone does not clear the state.                                                                                                                                                                                                                                                          |
| Dashboard login fails with 403 | Your Discord user ID is not in `PLATFORM_ADMIN_DISCORD_IDS`. Update the `PLATFORM_ADMIN_DISCORD_IDS` GitHub variable and re-run the latest deploy. Editing `env/platform.env` takes effect only while that variable is unset.                                                                                                                                                                                                                            |
| Caddy cannot get a certificate | Check the assigned external IPv4, ingress on 80/443 and Caddy’s ACME logs. Caddy retries issuance automatically.                                                                                                                                                                                                                                                                                                                                         |
| Deploy failed and rolled back  | The alert carries the smoke output. The previous tag is live. Fix forward on `main`; nothing on the VM needs touching.                                                                                                                                                                                                                                                                                                                                   |
| Disk full                      | `docker image prune -af` removes images from previous deploys. Every SHA-tagged image stays on GitHub Container Registry, so any of them can be pulled again. Check `pgdata` size.                                                                                                                                                                                                                                                                       |
| Embed image missing in Discord | Either the image was deleted (D-48), because a restored revision points at an image that a later save replaced, or the URL still names an old `PUBLIC_URL`. Upload the file again on the configuration page. With `PUBLIC_URL` on `localhost`, as in development, Discord cannot fetch any upload; the dashboard preview still shows it.                                                                                                                 |
| Postgres down                  | Bots go `degraded` with `database: fail` and keep answering interactions that do not need it. `docker compose restart postgres`.                                                                                                                                                                                                                                                                                                                         |
| Lost a bot token               | Regenerate it in the Discord portal and update the GitHub secret (`PLATFORM_BOT_DISCORD_TOKEN`, `HELLO_DISCORD_TOKEN`, `PAGO_DISCORD_TOKEN` or `BEBU_DISCORD_TOKEN`). Then re-run the latest deploy job; a retry at the same SHA applies rotated settings. Only a bot that is not GitHub-managed is edited in `env/<id>.env`.                                                                                                                            |
| Need a bot gone                | Remove its compose block and folder in a pull request; the next deploy runs `--remove-orphans`. Then drop its schema and role by hand. The platform never drops data on its own.                                                                                                                                                                                                                                                                         |
