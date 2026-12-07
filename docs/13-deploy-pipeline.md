# Deploy pipeline

Last updated 2026-12-07. A push to `main` that passes every check is built, pushed to GitHub Container Registry, deployed to the VM, smoke tested, and rolled back automatically if the smoke test fails. There are no hand deploys and no long-lived cloud credentials in GitHub. Decisions D-29 and D-31 in [09-decision-log.md](09-decision-log.md).

## Workflows

| Workflow         | Trigger                                                     | Jobs                                                                                                                                                                                                |
| ---------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`         | every push and pull request                                 | `check` (lint, format, typecheck, unit tests), `images` (build every image, run contract tests against every bot image), then on `main` only: `publish` (push images to the registry) and `deploy`. |
| `infra.yml`      | pull requests and pushes to `main` touching `infra/main/**` | `plan` on pull requests, `apply` on `main` behind the `production` environment approval, `verify` after apply. See [12-infrastructure.md](12-infrastructure.md).                                    |
| `trufflehog.yml` | every push, pull request, weekly                            | secret scan.                                                                                                                                                                                        |

`deploy` runs only when `check` and `images` are green on the same commit. A failing contract test on any bot blocks the whole deploy, including the control plane. That is intentional: the VM runs one compose file and it is deployed as a unit.

## Images

Every service under `platform/` and every bot under `bots/` has a Dockerfile and becomes `ghcr.io/hugopfeffer/control-center-discord-btq/<name>:<tag>`. The prefix is derived in the workflow from `github.repository`, lowercased, so no variable holds it. Two tags per build: the full commit SHA, and `main` as a moving pointer for convenience. Deploys always reference the SHA.

The registry is GitHub Container Registry, not a GCP service (D-34). The repository is public, so the packages are public: anyone can pull them, storage is free with no limit, and the VM pulls without credentials. Images contain compiled code and never secrets; the contract test that greps logs for tokens runs against these same images. Packages must be linked to the repository on first push, which the workflow does with the `org.opencontainers.image.source` label, so their visibility follows the repository.

Builds run with `docker/build-push-action` and the GitHub Actions cache. Pull requests build and test images without pushing. Multi-arch is not needed; the VM and the runner are both amd64.

The `images` job is also where `platform/contract-tests` runs, against each bot image with a throwaway Postgres service container, so a contract failure is reported once with the image that failed.

No retention policy is configured. SHA-tagged images accumulate at no cost. If the package list ever becomes noisy, a scheduled `actions/delete-package-versions` run can prune untagged and old versions; it is not needed for correctness.

## Authentication

The `publish` job logs in to `ghcr.io` with the job's own `GITHUB_TOKEN` and needs `packages: write`; no external credential is involved. The `deploy` job authenticates to GCP with `google-github-actions/auth` using Workload Identity Federation, impersonating the `deployer` service account created in bootstrap. GitHub's OIDC token is exchanged for a short-lived GCP token. It needs `id-token: write` and `contents: read`, nothing else. Repository variables, not secrets, hold the non-sensitive identifiers:

| Variable                                                | From                 |
| ------------------------------------------------------- | -------------------- |
| `GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA` | bootstrap outputs    |
| `VM_NAME`, `VM_ZONE`, `PLATFORM_DOMAIN`                 | `infra/main` outputs |

## Deploy job

```
1. auth to GCP via WIF as deployer
2. gcloud compute scp deploy/compose.yaml deploy/Caddyfile deploy/deploy.sh  --tunnel-through-iap  ->  VM:/opt/platform/
3. gcloud compute ssh --tunnel-through-iap VM -- sudo /opt/platform/deploy.sh <sha>
4. curl -fsS https://PLATFORM_DOMAIN/healthz   (external smoke, from the runner)
```

Step 3 is where the work happens, on the VM, in `deploy.sh`:

```
deploy.sh <tag>
  1. no registry login: the packages are public
  2. record current TAG from /opt/platform/.env as PREVIOUS_TAG
  3. write /opt/platform/.env with IMAGE_PREFIX and TAG=<tag>
  4. docker compose pull
  5. docker compose up -d --remove-orphans
  6. smoke test (below), up to 120 s
  7. on success: write .previous-tag = PREVIOUS_TAG, post "deploy ok <tag>" to the alert webhook, exit 0
  8. on failure: write TAG=PREVIOUS_TAG, compose up -d, post "deploy FAILED, rolled back to <prev>" with the smoke output, exit 1
```

The `.env` next to the compose file holds only `IMAGE_PREFIX` and `TAG`. Secrets stay in `/opt/platform/env/*.env`, untouched by deploys. Bot env files are provisioned once, as in [06-operations.md](06-operations.md).

`deploy.sh` is idempotent. Re-running it with the tag that is already live is a no-op apart from the smoke test, which is how a rollback is also a deploy: `deploy.sh $(cat .previous-tag)`.

## Smoke test

The control plane publishes port 8080 on the VM loopback only (`127.0.0.1:8080`), so the smoke test and an operator over SSH can reach it without going through Caddy or auth. Two unauthenticated endpoints exist for this purpose:

| Endpoint              | Returns                                                                                                                | Exposed by Caddy                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `GET /healthz`        | `{ "status": "ok" \| "degraded", "version": "<sha>" }`. `ok` when Postgres is reachable and the Docker socket answers. | Yes, publicly, for the external check and uptime monitors. Contains nothing sensitive. |
| `GET /internal/smoke` | Per-bot summary: id, container state, last health status, applied config version.                                      | No. Loopback only.                                                                     |

`deploy.sh` passes when, within 120 seconds:

1. `/healthz` reports `ok` and the `version` equals the deployed tag, proving the new control plane is the one answering.
2. Every bot in `/internal/smoke` is `running` with health `ok` or `degraded`. `degraded` is accepted because a bot with a placeholder Discord token in a fresh environment reports it; a bot that is `unreachable`, `crash_looping` or missing fails the deploy.
3. Caddy answers `https://localhost/healthz` with the host header set to the domain, proving TLS and routing.

The runner then repeats the `/healthz` check from outside. If that fails after the on-VM test passed, the problem is DNS or firewall, the deploy is not rolled back, and the job fails with that message.

## First deploy

The pipeline assumes `/opt/platform/env/platform.env` exists. On a fresh VM it does not, so the first deploy is prepared by hand once:

```bash
gcloud compute ssh platform-vm --tunnel-through-iap --zone <zone>
sudo mkdir -p /opt/platform/env && sudo chmod 700 /opt/platform/env
sudo cp /opt/platform/env.example/platform.env /opt/platform/env/platform.env   # shipped by the first deploy's scp step
sudo $EDITOR /opt/platform/env/platform.env
```

Then re-run the deploy workflow. Bots are provisioned afterwards with `docker compose run --rm control-plane provision <id>` and their env files, exactly as in the operations doc.

## Testing the pipeline itself

- Pull requests exercise everything except `publish` and `deploy`, including the image builds and contract tests.
- `deploy.sh` has a bash test under `deploy/test/` that runs it against a local compose project with fake images, and asserts the rollback path by making the smoke endpoint return a failure.
- The acceptance checklist in [08-stage-1-plan.md](08-stage-1-plan.md) includes a deliberate failed deploy: a commit that makes `/healthz` return `degraded` must roll back automatically and alert.

## Manual fallback

If GitHub Actions is unavailable, an operator with `gcloud` and a GitHub token with `write:packages` can run the same three steps by hand: push images with `docker buildx build --push`, `scp` the three files, `ssh` and run `deploy.sh <tag>`. The script does not know or care who invoked it.
