# Deploy pipeline

A push to `main` publishes the tested release images to GitHub Container Registry. Setting the repository variable `PLATFORM_DOMAIN` enables the live deploy job. While DNS is deferred, builds, contract tests, release tests and publication can all run. See [decision log D-29, D-31 and D-34](09-decision-log.md).

## Build and publish

On pull requests and pushes to `main`, `.github/workflows/ci.yml` runs the workspace checks, Playwright and the Compose end-to-end test. A matrix builds each `platform/*/Dockerfile` and `bots/*/Dockerfile` for Linux amd64 with Buildx and the Actions cache. Each bot image runs the contract suite against a disposable Postgres instance. CI also generates a bot from the template and runs its contract suite.

The real release images travel between jobs as saved Docker archives. The release test loads them and drives the VM deploy script against a disposable Compose project with a local registry, trusted test certificate and webhook receiver. It covers a first deploy without bots, a provisioned bot, a repeat deploy, a failed image pull and a broken Caddy response that forces rollback. The generated bot is a test fixture and is excluded from the archives. See [Docker's workflow for sharing built images](https://docs.docker.com/build/ci/github-actions/share-image-jobs/).

On pushes to `main`, the tested platform-bot image authenticates with Discord and checks its application ID and membership in at least one server. Before `PLATFORM_DOMAIN` is set, it also opens a brief SDK gateway session using the bot manifest's intents and disconnects. The check leaves slash commands and messages alone. Once deployment is enabled, the VM checks the running bot's gateway health. Pull requests exercise the contract and Compose suites with test credentials.

Set the following under **Settings → Secrets and variables → Actions** on the repository.

| GitHub setting               | Kind     | Used by                                                                                     |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------- |
| `PLATFORM_BOT_DISCORD_TOKEN` | Secret   | Required for the live check and the deployed platform bot.                                  |
| `DISCORD_APPLICATION_ID`     | Variable | Required for the live check. Supplies the bot application ID and dashboard OAuth client ID. |
| `DISCORD_CLIENT_SECRET`      | Secret   | Dashboard OAuth login.                                                                      |
| `PLATFORM_ADMIN_DISCORD_IDS` | Variable | Dashboard allowlist of comma-separated Discord user IDs.                                    |
| `ALERT_WEBHOOK_URL`          | Secret   | Optional Discord alert destination.                                                         |

After these jobs pass on `main`, `publish` loads the same archives and pushes `ghcr.io/<lowercase-owner>/<repository>/<service>:<full-commit-sha>` and the moving tag `main`. The VM uses the SHA for every application service. The publish job has `packages: write` and logs in with its job token.

**Before the first live deploy**, set the visibility of each published service package to **Public** so the VM can pull it anonymously. Repeat for a newly added service before enabling its bot. New GHCR packages default to private. The OCI source label links each package to the repository. See [GitHub Container Registry visibility and authentication](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).

## Live deployment

The deploy job exchanges its GitHub OIDC token for the bootstrap deployer identity through Workload Identity Federation. It uses the repository variables `GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA`, `VM_NAME` and `VM_ZONE`. Set `PLATFORM_DOMAIN` to the bare public hostname once its DNS record points to the VM and ports 80 and 443 are reachable.

The job sends a bundle containing Compose, Caddy, the deploy and smoke scripts, Postgres initialization and env examples through IAP to the OS Login user's home directory. Over IAP SSH it invokes the deploy script with sudo, the commit SHA, the image prefix and the hostname. The VM stores each complete bundle in `/opt/platform/releases/<sha>`. Its `.env` supplies the image prefix, tag and Caddy hostname. The shared secrets directory is `/opt/platform/env`.

CI streams the Discord settings over SSH standard input. The VM writes mode-0600 Compose overrides in the shared secrets directory. The platform bot receives its token and application ID. The control plane receives the OAuth and alert settings. Its database URL, session secret and the bot's provisioned credentials stay in their existing files. A deploy retry at the same SHA applies rotated settings.

The script takes a host lock. It pulls the four core services, the GitHub-configured platform bot and each additional bot with a shared env file, then applies that release's Compose definition. A healthy release becomes `/opt/platform/current` by an atomic symlink change. The previous healthy SHA is saved in `/opt/platform/.previous-tag`. Retrying the current SHA runs the health checks again. A retry after an interrupted rollout reconciles the stack to the last confirmed release before proceeding.

If candidate activation or smoke fails, the script restores the previous bundle, including its Caddyfile, and checks its health. It reports the outcome to `ALERT_WEBHOOK_URL` when configured and exits with an error. A first deploy with no healthy predecessor stops the candidate. A failed image pull leaves the active services running. Rollback keeps named volumes and bot data, so migrations must stay compatible with the previous release.

## Smoke checks

The on-VM check allows 120 seconds for all three conditions.

1. The control plane at `127.0.0.1:8080/healthz` reports `ok` and the candidate SHA. It checks Postgres and Docker.
2. `/internal/smoke` reports the candidate SHA and every configured bot. Each expected container must be running with a health sample from its current start. The GitHub-configured platform bot must report `ok`, which requires a connected gateway. Other bots may also report `degraded`. Missing or unexpected live bots fail the check. A removed bot can retain its database row. Caddy blocks this endpoint from the public internet.
3. Caddy serves the same healthy SHA over HTTPS. The check connects to loopback with the configured hostname for SNI, certificate verification and routing.

After on-VM success, the GitHub runner independently checks the SHA and status at the public HTTPS URL using public DNS. An external failure marks the job failed and leaves the locally verified release active for diagnosis.

## First deploy and recovery

1. Publish the images on `main`, make the packages public and configure DNS. Set `PLATFORM_DOMAIN`, then push the next release to `main`.
2. On a new VM the deploy script stages the bundle and reports the paths of missing secrets. Connect over IAP, enter a root shell with `sudo -i` and prepare the files below. Replace `<sha>` with the SHA from the job. Run these setup commands once on the empty installation.

   ```bash
   cd /opt/platform
   install -m 0600 releases/<sha>/env.example/platform.env env/platform.env
   openssl rand -hex 32 > env/postgres_password
   chmod 0444 env/postgres_password
   editor env/platform.env
   ```

   Use that generated password in `PLATFORM_DB_URL`. Set `PUBLIC_URL` to the HTTPS origin and generate a separate session secret. Supply the Discord settings through GitHub as described above. The host directory `env/` is root-owned and mode 0700. Postgres must be able to read its individually mounted password file as the container's postgres user.

3. Re-run the failed deploy job. It provisions and starts the platform bot alongside the core services. Provision additional bots using the [operations procedure](06-operations.md#deploying).
4. To restore a previously healthy version manually, enter a root shell and run `/opt/platform/current/deploy.sh "$(cat /opt/platform/.previous-tag)"`. The script uses the recorded release settings and the same lock and smoke checks.

Live M7 acceptance includes a successful runner HTTPS check and a deliberate failed release with a confirmed rollback and Discord alert. See the [stage 1 checklist](08-stage-1-plan.md).
