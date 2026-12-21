# Deploy pipeline

A green push to `main` publishes the tested images to GitHub Container Registry and deploys to the reserved external IPv4 address of the GCP VM. See [decision log D-29, D-31, D-34 and D-41](09-decision-log.md).

## Build and publish

On pull requests and pushes to `main`, `.github/workflows/ci.yml` runs the workspace checks, Playwright and the Compose end-to-end test. A matrix builds each `platform/*/Dockerfile` and `bots/*/Dockerfile` for Linux amd64 with Buildx and the Actions cache. Each bot image runs the contract suite against a disposable Postgres instance. CI also generates a bot from the template and runs its contract suite.

The real release images travel between jobs as saved Docker archives. The release test loads them and drives the VM deploy script against a disposable Compose project with a local registry, trusted test certificate and webhook receiver. It covers a first deploy without bots, a provisioned bot, a repeat deploy, a failed image pull and a broken Caddy response that forces rollback. The generated bot is a test fixture and is excluded from the archives. See [Docker's workflow for sharing built images](https://docs.docker.com/build/ci/github-actions/share-image-jobs/).

On pushes to `main`, the tested platform-bot image authenticates with Discord and checks its application ID and membership in at least one server. The hello, pago and bebu images perform the same preflight when their Actions settings are supplied. The on-VM smoke check verifies the deployed bot’s gateway connection. Pull requests exercise the contract and Compose suites with test credentials.

Set the following under **Settings → Secrets and variables → Actions** on the repository.

| GitHub setting                 | Kind     | Used by                                                                                                     |
| ------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------- |
| `PLATFORM_BOT_DISCORD_TOKEN`   | Secret   | Required for the live check and the deployed platform bot.                                                  |
| `DISCORD_APPLICATION_ID`       | Variable | Required for the live check. Supplies the bot application ID and dashboard OAuth client ID.                 |
| `DISCORD_CLIENT_SECRET`        | Secret   | Dashboard OAuth login.                                                                                      |
| `PLATFORM_ADMIN_DISCORD_IDS`   | Variable | Dashboard allowlist of comma-separated Discord user IDs.                                                    |
| `HELLO_DISCORD_TOKEN`          | Secret   | Optional token for the separate hello application. Supply it together with its application ID.              |
| `HELLO_DISCORD_APPLICATION_ID` | Variable | Application ID for the hello bot. Install this application in the acceptance server before the next deploy. |
| `PAGO_DISCORD_TOKEN`           | Secret   | Optional token for the separate pago application. Supply it together with its application ID.               |
| `PAGO_DISCORD_APPLICATION_ID`  | Variable | Application ID for the pago bot. Install this application in the server before the next deploy.             |
| `BEBU_DISCORD_TOKEN`           | Secret   | Optional token for the separate bebu application. Supply it together with its application ID.               |
| `BEBU_DISCORD_APPLICATION_ID`  | Variable | Application ID for the bebu bot. Install this application in the server before the next deploy.             |
| `ALERT_WEBHOOK_URL`            | Secret   | Optional Discord alert destination.                                                                         |

The test jobs read their fixture credentials from `TEST_`-prefixed settings, so none are committed. These are not real Discord credentials. Dependabot pull requests receive only **Dependabot** secrets, so add the three `TEST_` secrets (`TEST_POSTGRES_PASSWORD`, `TEST_DISCORD_TOKEN`, `TEST_HELLO_DISCORD_TOKEN`) there as well (**Settings → Secrets and variables → Dependabot**). The two `TEST_` variables are read by the same jobs; set them under Dependabot variables too if Dependabot runs need them.

| GitHub setting                      | Kind     | Used by                                                                                                                                |
| ----------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `TEST_POSTGRES_PASSWORD`            | Secret   | Superuser password for the throwaway Postgres service in the `check` and `images` jobs. Any random string.                             |
| `TEST_DISCORD_TOKEN`                | Secret   | Platform bot token fed through `discord_env.py` by `deploy/test/release.sh`. Any non-empty string.                                     |
| `TEST_DISCORD_APPLICATION_ID`       | Variable | Platform bot application ID for the release test. Digits only, different from the hello one.                                           |
| `TEST_HELLO_DISCORD_TOKEN`          | Secret   | hello's token in the release test. Must be exactly `contract-test`, the SDK's offline sentinel, or hello joins the live gateway check. |
| `TEST_HELLO_DISCORD_APPLICATION_ID` | Variable | hello's application ID in the release test. Digits only, different from the platform one.                                              |

After these jobs pass on `main`, `publish` loads the same archives and pushes `ghcr.io/<lowercase-owner>/<repository>/<service>:<full-commit-sha>` and the moving tag `main`. The VM uses the SHA for every application service. The publish job has `packages: write` and logs in with its job token.

**Before the first live deploy**, set the visibility of each published service package to **Public** so the VM can pull it anonymously. Repeat for a newly added service before enabling its bot. New GHCR packages default to private. The OCI source label links each package to the repository. See [GitHub Container Registry visibility and authentication](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).

## Live deployment

The deploy job exchanges its GitHub OIDC token for the bootstrap deployer identity through Workload Identity Federation. It uses the repository variables `GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA`, `VM_NAME` and `VM_ZONE`. The workflow reads the selected VM's external IPv4 address with `gcloud compute instances describe`. Terraform reserves this address. Ports 80 and 443 must be reachable for certificate issuance and public HTTPS.

The job sends a bundle containing Compose, Caddy, the deploy and smoke scripts, Postgres initialization and env examples through IAP to the OS Login user's home directory. Over IAP SSH it invokes the deploy script with sudo, the commit SHA, the image prefix and the external IPv4. The VM stores each complete bundle in `/opt/platform/releases/<sha>`. Its `.env` supplies the image prefix, tag and Caddy address. The release's `public-origin.env` sets `PUBLIC_URL=https://<external-ip>` and `OAUTH_REDIRECT_URL=https://<external-ip>/auth/callback`. The shared secrets directory is `/opt/platform/env`.

CI streams the Discord settings over SSH standard input. The VM writes mode-0600 Compose overrides in the shared secrets directory. The platform bot receives its token and application ID. The control plane receives the OAuth and alert settings. Its database URL, session secret and the bot's provisioned credentials stay in their existing files. A deploy retry at the same SHA applies rotated settings.

For M8, install a second Discord application in the server with the `bot` and `applications.commands` scopes. Set the two `HELLO_` settings for that application. On the next deploy, the VM updates the two Discord fields in `env/hello.env` and provisions hello's own database role and protocol token on first use. Prior release bundles can read this same file during rollback. Omitting both settings preserves an existing manually provisioned hello and leaves a fresh installation with only the platform bot. An incomplete pair or a repeated Discord identity fails validation.

The two `PAGO_` settings work the same way for pago and `env/pago.env`: create its own Discord application, install it in the server, set the pair, and make the `pago` package public before the deploy that first carries them. The two `BEBU_` settings work the same way for bebu and `env/bebu.env`, with the same rules: create its own Discord application named "bebu-bot", install it in the server, set the pair, and make the `bebu` package public before the deploy that first carries them. Every application must be distinct from the platform bot's and from each other's.

A bot is GitHub-managed in this way when its id is listed in four places: `MANAGED_BOTS` in `deploy/discord_env.py`, `managed_bots` in `deploy/deploy.sh`, the preflight step and deploy `env` block in `ci.yml`, and the expected tuple in `deploy/test/discord_env_test.py`, which must be updated with them. The settings are named `<ID>_DISCORD_TOKEN` and `<ID>_DISCORD_APPLICATION_ID`.

The script takes a host lock. It pulls the four core services, the GitHub-configured platform bot and each additional bot with a shared env file, and the `transcoder` image the control plane converts audio uploads with (D-57), then applies that release's Compose definition. A failed transcoder pull only raises an alert: the release goes on, and audio uploads answer 503 until the image is there. A healthy release becomes `/opt/platform/current` by an atomic symlink change. The previous healthy SHA is saved in `/opt/platform/.previous-tag`. Retrying the current SHA runs the health checks again. A retry after an interrupted rollout reconciles the stack to the last confirmed release before proceeding.

If candidate activation or smoke fails, the script restores the previous bundle, including its Caddyfile, and checks its health. It reports the outcome to `ALERT_WEBHOOK_URL` when configured and exits with an error. A first deploy with no healthy predecessor stops the candidate. A failed image pull leaves the active services running. Rollback keeps named volumes and bot data, so migrations must stay compatible with the previous release.

## Smoke checks

The on-VM check allows 120 seconds for all three conditions.

1. The control plane at `127.0.0.1:8080/healthz` reports `ok` and the candidate SHA. It checks Postgres and Docker.
2. `/internal/smoke` reports the candidate SHA and every configured bot. Each expected container must be running with a health sample from its current start. The GitHub-configured platform bot must report `ok`, which requires a connected gateway. A configured hello, pago or bebu must also report `ok` with live credentials. The disposable release test uses the SDK’s explicit offline token. Other bots may report `degraded`. Missing or unexpected live bots fail the check. A removed bot can retain its database row. Caddy blocks this endpoint from the public internet.
3. Caddy serves the same healthy SHA over HTTPS. The check connects to loopback while verifying the certificate against the public IP in the URL. Caddy selects that certificate for clients that omit SNI on IP-literal connections.

After on-VM success, the GitHub runner independently checks the SHA and status at `https://<external-ip>/healthz` with the runner’s public CA trust store. An external failure marks the job failed and leaves the locally verified release active for diagnosis.

## First deploy and recovery

1. Make the published packages public and register `https://<external-ip>/auth/callback` in the platform bot’s Discord OAuth2 redirects. Caddy requests and renews a public IP certificate using the Let’s Encrypt `shortlived` ACME profile. [Let’s Encrypt IP certificates](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability/)
2. On a new VM the deploy script stages the bundle and reports the paths of missing secrets. Connect over IAP, enter a root shell with `sudo -i` and prepare the files below. Replace `<sha>` with the SHA from the job. Run these setup commands once on the empty installation.

   ```bash
   cd /opt/platform
   install -m 0600 releases/<sha>/env.example/platform.env env/platform.env
   openssl rand -hex 32 > env/postgres_password
   chmod 0444 env/postgres_password
   editor env/platform.env
   ```

   Use that generated password in `PLATFORM_DB_URL`. Generate a separate session secret. The release supplies the HTTPS origin and callback. Supply the Discord settings through GitHub as described above. The host directory `env/` is root-owned and mode 0700. Postgres must be able to read its individually mounted password file as the container's postgres user.

3. Re-run the failed deploy job. It provisions and starts the platform bot alongside the core services, and hello, pago and bebu when their settings are supplied. Provision additional bots using the [operations procedure](06-operations.md#deploying).
4. To restore a previously healthy version manually, enter a root shell and run `/opt/platform/current/deploy.sh "$(cat /opt/platform/.previous-tag)"`. The script uses the recorded release settings and the same lock and smoke checks.

Live M7 acceptance: the runner's HTTPS check passed on `ae6d8f1`. The deliberate failed release with a confirmed production rollback and Discord alert was not run before stage 1 closed; it is carried over. See the [stage 1 checklist](08-stage-1-plan.md).
