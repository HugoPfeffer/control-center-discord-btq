# deploy

What the pipeline copies to `/opt/platform` on the VM and what runs there. See `docs/06-operations.md` and `docs/13-deploy-pipeline.md`.

| Path               | What                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| `compose.yaml`     | The topology: Postgres, control plane, one block per bot. Caddy and the dashboard arrive in M3 and M7.     |
| `compose.dev.yaml` | Override that builds images from source. Local runs and the CI end-to-end test.                            |
| `postgres/init/`   | Runs once on an empty volume: creates the `platform_cp` role.                                              |
| `env.example/`     | Every env file with every variable name and no values. Copy to `env/` on the VM.                           |
| `test/e2e.sh`      | Brings the stack up with Docker, provisions `hello`, and drives the API: config push, restart, logs, stop. |

Local run from source, with Docker:

```sh
cd deploy
mkdir -p env && cp env.example/* env/ && $EDITOR env/platform.env env/postgres_password
docker compose -f compose.yaml -f compose.dev.yaml up --build -d postgres control-plane
docker compose run --rm control-plane provision hello     # then fill env/hello.env
docker compose -f compose.yaml -f compose.dev.yaml up -d hello
docker compose run --rm control-plane session create --user <your discord id>   # cookie for curl
```

`env/` is gitignored. Secrets never enter git.
