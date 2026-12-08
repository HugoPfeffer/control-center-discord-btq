#!/usr/bin/env bash
# End-to-end check of the M2 "done when": with hello running under compose,
# curl through the control plane API can restart it, stream its logs and push
# a config change that the bot reflects. Run from the repository root with
# Docker available. CI runs it on every push.
set -euo pipefail

cd "$(dirname "$0")/.."
export COMPOSE_FILE=compose.yaml:compose.dev.yaml
export COMPOSE_PROJECT_NAME=platform-e2e
export IMAGE_PREFIX=platform TAG=dev

ENV_DIR="$(pwd)/env"
ADMIN_ID=100000000000000001
API=http://127.0.0.1:8080
PASS="e2e-postgres-password-$(date +%s)"

cleanup() {
  echo "--- control-plane logs (tail)"
  docker compose logs --no-color --tail=40 control-plane || true
  echo "--- hello logs (tail)"
  docker compose logs --no-color --tail=20 hello || true
  docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$ENV_DIR"
}
trap cleanup EXIT

fail() { echo "E2E FAIL: $*" >&2; exit 1; }

wait_for() { # <seconds> <description> <command...>
  local n=$1 what=$2; shift 2
  for _ in $(seq 1 "$n"); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  fail "timed out waiting for $what"
}

mkdir -p "$ENV_DIR"
chmod 700 "$ENV_DIR"
printf '%s\n' "$PASS" > "$ENV_DIR/postgres_password"
DB_URL="postgres://platform_cp:${PASS}@postgres:5432/platform" # trufflehog:ignore
cat > "$ENV_DIR/platform.env" <<ENV
PLATFORM_DB_URL=${DB_URL}
PUBLIC_URL=http://127.0.0.1:8080
PLATFORM_ADMIN_DISCORD_IDS=${ADMIN_ID}
SESSION_SECRET=e2e-session-secret-0123456789abcdef
LOG_LEVEL=debug
ENV
# hello.env must exist before compose can create the container; provision fills it in.
: > "$ENV_DIR/hello.env"

echo "=== build and start postgres + control plane"
docker compose build --quiet
docker compose up -d postgres control-plane
wait_for 60 "control plane /healthz" curl -fsS "$API/healthz"
curl -fsS "$API/healthz" | grep -q '"status":"ok"' || fail "/healthz not ok: $(curl -s "$API/healthz")"

echo "=== provision hello"
docker compose run --rm control-plane provision hello
grep -q '^PLATFORM_BOT_TOKEN=[0-9a-f]\{64\}$' "$ENV_DIR/hello.env" || fail "provision did not write PLATFORM_BOT_TOKEN"
grep -q '^DATABASE_URL=postgres://bot_hello:' "$ENV_DIR/hello.env" || fail "provision did not write DATABASE_URL"
# No real Discord in CI: contract-test mode skips the gateway.
sed -i 's/^DISCORD_TOKEN=.*/DISCORD_TOKEN=contract-test/; s/^DISCORD_APPLICATION_ID=.*/DISCORD_APPLICATION_ID=000000000000000000/' "$ENV_DIR/hello.env"
grep -q '^DISCORD_TOKEN=contract-test$' "$ENV_DIR/hello.env" || fail "could not set DISCORD_TOKEN in hello.env"
# Provision a second time: must be a no-op.
docker compose run --rm control-plane provision hello | grep -q 'already provisioned' || fail "second provision was not a no-op"

echo "=== start hello"
docker compose up -d hello
COOKIE="$(docker compose run --rm control-plane session create --user "$ADMIN_ID" --username e2e | tail -1)"
[[ "$COOKIE" == platform_session=* ]] || fail "session create printed: $COOKIE"
api() { curl -sS -H "Cookie: $COOKIE" "$@"; }
export -f api
export COOKIE API

wait_for 60 "hello discovered as running with a manifest" bash -c \
  "api '$API/api/v1/bots/hello' | grep -q '\"state\":\"running\"' && api '$API/api/v1/bots/hello' | grep -q '\"intents\":\\[\"Guilds\"\\]'"
wait_for 60 "hello health recorded" bash -c "api '$API/api/v1/bots/hello' | grep -q '\"health\":{\"status\":\"degraded\"'"
echo "bot view: $(api "$API/api/v1/bots/hello")"

echo "=== config push reaches the bot"
api -X PUT -H 'content-type: application/json' -d '{"greeting":"Howdy"}' "$API/api/v1/bots/hello/config/global" | grep -q '"version":1' || fail "PUT global config"
wait_for 30 "bot applied version 1" bash -c "api '$API/api/v1/bots/hello/config' | grep -q '\"appliedVersion\":1'"
api -X PUT -H 'content-type: application/json' -d '{"greeting":"Oi"}' "$API/api/v1/bots/hello/config/guilds/123456789012345678" | grep -q '"version":2' || fail "PUT guild config"
wait_for 30 "bot applied version 2" bash -c "api '$API/api/v1/bots/hello/config' | grep -q '\"appliedVersion\":2'"
# What the bot would fetch on startup, through the contract endpoint, with its own token.
BOT_TOKEN="$(sed -n 's/^PLATFORM_BOT_TOKEN=//p' "$ENV_DIR/hello.env")"
curl -fsS -H "Authorization: Bearer $BOT_TOKEN" "$API/v1/bots/hello/config" | grep -q '"greeting":"Howdy"' || fail "bot-facing config endpoint"
curl -s -o /dev/null -w '%{http_code}' "$API/v1/bots/hello/config" | grep -q 401 || fail "bot-facing endpoint must require the token"
# Invalid config is a 400 and changes nothing.
api -o /dev/null -w '%{http_code}' -X PUT -H 'content-type: application/json' -d '{"greeting":""}' "$API/api/v1/bots/hello/config/global" | grep -q 400 || fail "invalid config should be 400"

echo "=== restart through the api"
api -X POST "$API/api/v1/bots/hello/restart" | grep -q '"id":"hello"' || fail "POST restart"
wait_for 60 "hello healthy again with config version 2 after restart" bash -c \
  "api '$API/api/v1/bots/hello' | grep -q '\"health\":{\"status\":\"degraded\"' && api '$API/api/v1/bots/hello' | grep -q '\"configVersion\":2'"
api "$API/api/v1/bots/hello/events" | grep -q '"kind":"bot.restart"' || fail "restart event missing"

echo "=== stream logs"
timeout 5 curl -sN -H "Cookie: $COOKIE" "$API/api/v1/bots/hello/logs/stream?tail=20" > /tmp/e2e-logs.txt || true
grep -q 'event: log' /tmp/e2e-logs.txt || fail "log stream carried no log events"
grep -q 'botId' /tmp/e2e-logs.txt || fail "log stream lines are not the bot's JSON logs"

echo "=== stop keeps it stopped, start brings it back"
api -X POST "$API/api/v1/bots/hello/stop" | grep -q '"desiredState":"stopped"' || fail "POST stop"
wait_for 30 "container exited" bash -c "docker inspect -f '{{.State.Status}}' platform-e2e-hello-1 | grep -q exited"
api -X POST "$API/api/v1/bots/hello/start" | grep -q '"desiredState":"running"' || fail "POST start"
wait_for 60 "hello running after start" bash -c "api '$API/api/v1/bots/hello' | grep -q '\"state\":\"running\"'"

echo "=== smoke endpoint"
curl -fsS "$API/internal/smoke" | grep -q '"id":"hello"' || fail "/internal/smoke"

echo "E2E OK"
