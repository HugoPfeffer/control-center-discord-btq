# deploy

What the pipeline copies to `/opt/platform` on the VM and what runs there. See `docs/06-operations.md` and `docs/13-deploy-pipeline.md`.

| Path                    | What                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compose.yaml`          | The topology: Postgres, control plane, Caddy, the build-only dashboard, one block per bot. The release configures Caddy with the reserved external IPv4 address.                                                                                                                                                                |
| `compose.dev.yaml`      | Override that builds images from source. Local runs and the CI end-to-end test.                                                                                                                                                                                                                                                 |
| `Caddyfile`             | Production IP TLS and routing (`routes.caddy`). Local Compose uses `Caddyfile.dev` for HTTP. Serves the dashboard's static files, proxies `/api`, `/auth`, `/healthz` and the public uploaded images under `/media` (D-48) to the control plane, 404s `/internal` and `/v1`.                                                    |
| `postgres/init/`        | Runs once on an empty volume: creates the `platform_cp` role.                                                                                                                                                                                                                                                                   |
| `env.example/`          | Every env file with every variable name and no values. Copy to `env/` on the VM.                                                                                                                                                                                                                                                |
| `deploy.sh`, `smoke.py` | Install a release, verify the control plane, configured bots and HTTPS, and restore the previous bundle on failure.                                                                                                                                                                                                             |
| `test/release.sh`       | Runs the production scripts against disposable images in a local registry and verifies alerts and rollback. Needs the `TEST_*` Discord settings exported; see `docs/13-deploy-pipeline.md`.                                                                                                                                     |
| `test/e2e.sh`           | Brings the stack up with Docker, provisions `hello` and `platform-bot`, and drives the API: config push, restart, logs, stop, the platform bot's dashboard address. Checks the dashboard through Caddy, and uploads an embed image and fetches it from the public `/media` route until a configuration write deletes it (D-48). |

Local run from source, with Docker:

```sh
cd deploy
export COMPOSE_FILE=compose.yaml:compose.dev.yaml   # every command below uses the source build
mkdir -p env && cp env.example/* env/ && $EDITOR env/platform.env env/postgres_password
docker compose up --build -d postgres control-plane dashboard caddy
docker compose run --rm --user "$(id -u):$(id -g)" control-plane provision hello     # then fill env/hello.env
docker compose run --rm --user "$(id -u):$(id -g)" control-plane provision platform-bot  # then fill env/platform-bot.env; see bots/platform-bot/README.md
docker compose up -d hello platform-bot
docker compose run --rm control-plane session create --user <your discord id>   # cookie for curl
```

The dashboard is then at `http://localhost` (or `http://localhost:$HTTP_PORT` if you set `HTTP_PORT`).

`env/` is gitignored. Secrets never enter git.
