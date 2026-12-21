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
export HTTP_PORT=8088 HTTPS_PORT=8443

ENV_DIR="$(pwd)/env"
ADMIN_ID=100000000000000001
API=http://127.0.0.1:8080
WEB=http://127.0.0.1:8088
PASS="$(openssl rand -hex 24)"

cleanup() {
  echo "--- control-plane logs (tail)"
  docker compose logs --no-color --tail=40 control-plane || true
  echo "--- hello logs (tail)"
  docker compose logs --no-color --tail=20 hello || true
  echo "--- platform-bot logs (tail)"
  docker compose logs --no-color --tail=20 platform-bot || true
  echo "--- dashboard logs (tail)"
  docker compose logs --no-color --tail=20 dashboard || true
  echo "--- caddy logs (tail)"
  docker compose logs --no-color --tail=20 caddy || true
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
PUBLIC_URL=http://127.0.0.1:8088
PLATFORM_ADMIN_DISCORD_IDS=${ADMIN_ID}
SESSION_SECRET=$(openssl rand -hex 32)
LOG_LEVEL=debug
ENV
# hello.env must exist before compose can create the container; provision fills it in.
: > "$ENV_DIR/hello.env"
# compose validates every env_file, so platform-bot.env must exist too; provision fills it in.
: > "$ENV_DIR/platform-bot.env"

echo "=== build and start postgres + control plane"
docker compose build --quiet
# The transcoder sits behind a profile, so the plain build skips it (D-57).
docker compose --profile tools build --quiet transcoder
docker compose up -d postgres control-plane dashboard caddy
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
hello_booted_with_config() {
  api "$API/api/v1/bots/hello" | jq -e '
    .health.status == "degraded" and .health.configVersion == 1 and
    .health.payload.checks.config == "ok"'
}
wait_for 60 "hello fetched its first config before any dashboard edit" hello_booted_with_config
echo "bot view: $(api "$API/api/v1/bots/hello")"

if [[ -n "${GENERATED_BOT_ID:-}" ]]; then
  echo "=== discover a freshly generated bot through the dashboard API"
  docker compose up -d --build "$GENERATED_BOT_ID"
  generated_status() {
    api "$WEB/api/v1/bots/$GENERATED_BOT_ID" | grep -Fq "\"state\":\"$1\""
  }
  wait_for 60 "unprovisioned starter visible through Caddy" generated_status unprovisioned
  # The CLI creates the new env file with mode 0600. Use the local operator's
  # uid so Compose can read it on the next invocation.
  docker compose run --rm --user "$(id -u):$(id -g)" control-plane provision "$GENERATED_BOT_ID"
  docker compose up -d --force-recreate --no-deps "$GENERATED_BOT_ID"
  generated_manifest() {
    api "$WEB/api/v1/bots/$GENERATED_BOT_ID" | grep -q '"intents":\["Guilds"\]'
  }
  wait_for 60 "provisioned starter serving its manifest" generated_manifest
  api -X PUT -H 'content-type: application/json' -d '{"greeting":"Howdy"}' \
    "$WEB/api/v1/bots/$GENERATED_BOT_ID/config/global" | grep -q '"version":1' || fail "starter config write"
  generated_applied() {
    api "$WEB/api/v1/bots/$GENERATED_BOT_ID/config" | grep -q '"appliedVersion":1'
  }
  wait_for 30 "starter applied its dashboard config" generated_applied
fi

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
before_start=$(api "$API/api/v1/bots/hello" | jq -er '.container.startedAt')
restart_begin=$SECONDS
api -X POST "$API/api/v1/bots/hello/restart" | grep -q '"id":"hello"' || fail "POST restart"
hello_restarted() {
  api "$API/api/v1/bots/hello" | jq -e --arg before "$before_start" '
    .state == "running" and .container.startedAt > $before and
    .health.checkedAt >= .container.startedAt and .health.status == "degraded" and
    .health.configVersion == 2 and .health.payload.checks.config == "ok"'
}
wait_for 30 "fresh health sample after hello restarted" hello_restarted
(( SECONDS - restart_begin <= 30 )) || fail "hello took over 30 seconds to recover"
api "$API/api/v1/bots/hello/events" | grep -q '"kind":"bot.restart"' || fail "restart event missing"

echo "=== stream logs"
timeout 5 curl -sN -H "Cookie: $COOKIE" "$API/api/v1/bots/hello/logs/stream?tail=20" > /tmp/e2e-logs.txt || true
grep -q 'event: log' /tmp/e2e-logs.txt || fail "log stream carried no log events"
grep -q 'botId' /tmp/e2e-logs.txt || fail "log stream lines are not the bot's JSON logs"

echo "=== stop keeps it stopped, start brings it back"
stop_response="$(api -X POST "$API/api/v1/bots/hello/stop")"
[[ "$stop_response" == *'"desiredState":"stopped"'* ]] || fail "POST stop: $stop_response"
wait_for 30 "container exited" bash -c "docker inspect -f '{{.State.Status}}' platform-e2e-hello-1 | grep -q exited"
api -X POST "$API/api/v1/bots/hello/start" | grep -q '"desiredState":"running"' || fail "POST start"
wait_for 60 "hello running after start" bash -c "api '$API/api/v1/bots/hello' | grep -q '\"state\":\"running\"'"

echo "=== smoke endpoint"
curl -fsS "$API/internal/smoke" | grep -q '"id":"hello"' || fail "/internal/smoke"

echo "=== platform-bot"
docker compose run --rm control-plane provision platform-bot
grep -q '^PLATFORM_BOT_TOKEN=[0-9a-f]\{64\}$' "$ENV_DIR/platform-bot.env" || fail "provision did not write PLATFORM_BOT_TOKEN for platform-bot"
grep -q '^DATABASE_URL=postgres://bot_platform_bot:' "$ENV_DIR/platform-bot.env" || fail "provision did not write DATABASE_URL for platform-bot"
sed -i 's/^DISCORD_TOKEN=.*/DISCORD_TOKEN=contract-test/; s/^DISCORD_APPLICATION_ID=.*/DISCORD_APPLICATION_ID=000000000000000000/' "$ENV_DIR/platform-bot.env"
grep -q '^DISCORD_TOKEN=contract-test$' "$ENV_DIR/platform-bot.env" || fail "could not set DISCORD_TOKEN in platform-bot.env"
docker compose up -d platform-bot
wait_for 60 "platform-bot discovered as running with its manifest" bash -c \
  "api '$API/api/v1/bots/platform-bot' | grep -q '\"state\":\"running\"' && api '$API/api/v1/bots/platform-bot' | grep -q '\"name\":\"Control Center\"'"
# Global config: versions are per bot, so this does not touch hello's configuration or versions.
api -X PUT -H 'content-type: application/json' -d '{"dashboardUrl":"https://cc.example.test"}' "$API/api/v1/bots/platform-bot/config/global" | grep -q '"version":1' || fail "PUT platform-bot global config"
wait_for 30 "platform-bot applied version 1" bash -c "api '$API/api/v1/bots/platform-bot/config' | grep -q '\"appliedVersion\":1'"
# An address that is not a URI is rejected before anything changes.
api -o /dev/null -w '%{http_code}' -X PUT -H 'content-type: application/json' -d '{"dashboardUrl":"not a url"}' "$API/api/v1/bots/platform-bot/config/global" | grep -q 400 || fail "invalid dashboardUrl should be 400"

echo "=== dashboard through caddy"
wait_for 30 "caddy serving the dashboard" curl -fsS "$WEB/"
curl -fsS "$WEB/" > /tmp/e2e-index.html || fail "GET / through caddy"
grep -q '<div id="root">' /tmp/e2e-index.html || fail "index.html has no root element"
grep -q '<title>Control Center</title>' /tmp/e2e-index.html || fail "index.html title is not Control Center"
curl -fsS "$WEB/bots/hello/config" | grep -q '<div id="root">' || fail "deep link did not fall back to index.html"
ASSET="$(grep -o 'src="/assets/[^"]*\.js"' /tmp/e2e-index.html | sed -n '1p' | sed 's/^src="//; s/"$//' || true)"
[[ -n "$ASSET" ]] || fail "index.html references no /assets/*.js script"
CONTENT_TYPE="$(curl -fsS -o /dev/null -w '%{content_type}' "$WEB$ASSET")" || fail "GET $ASSET through caddy"
[[ "$CONTENT_TYPE" == *javascript* ]] || fail "$ASSET served as '$CONTENT_TYPE', not JavaScript"
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$WEB/assets/does-not-exist.js")" == 404 ]] || fail "a missing asset must be 404, not the SPA fallback"
curl -fsS "$WEB/healthz" | grep -q '"status":"ok"' || fail "/healthz through caddy not ok"
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$WEB/api/v1/me")" == 401 ]] || fail "/api/v1/me without cookie must be 401"
api "$WEB/api/v1/me" | grep -q '"username":"e2e"' || fail "/api/v1/me through caddy with cookie"
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$WEB/internal/smoke")" == 404 ]] || fail "/internal/smoke must not be public"
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$WEB/v1/bots/hello/config")" == 404 ]] || fail "/v1/bots/hello/config must not be public"
# The proxy must deliver events as they happen, also to a client that accepts compression:
# open the stream with no backlog, then cause a new log line and expect it to arrive.
( timeout 8 curl -sN --compressed -H "Cookie: $COOKIE" "$WEB/api/v1/bots/hello/logs/stream?tail=0" > /tmp/e2e-logs-caddy.txt || true ) &
STREAM_PID=$!
sleep 2
api -X PUT -H 'content-type: application/json' -d '{"greeting":"Live"}' "$WEB/api/v1/bots/hello/config/global" | grep -q '"version":' || fail "PUT config through caddy"
wait "$STREAM_PID" || true
grep -q 'event: log' /tmp/e2e-logs-caddy.txt || fail "log stream through caddy carried no live events"
# tail=0 means no backlog, and version 3 is the push made just above (v1 global, v2 guild earlier),
# so only a line written while the stream was open can satisfy this.
grep -q 'config applied.*\\"version\\":3' /tmp/e2e-logs-caddy.txt || fail "the bot's 'config applied' line for version 3 did not arrive through caddy while the stream was open"

echo "=== embed image upload through caddy (D-48)"
# A 1x1 PNG and a 1x1 GIF. The type comes from the bytes, so the PNG is sent as octet-stream.
printf '%s' 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' | base64 -d > /tmp/e2e-media.png
printf '%s' 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' | base64 -d > /tmp/e2e-media.gif
PNG_ID="$(sha256sum /tmp/e2e-media.png | cut -d' ' -f1)"
GIF_ID="$(sha256sum /tmp/e2e-media.gif | cut -d' ' -f1)"
[[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: image/png' --data-binary @/tmp/e2e-media.png "$WEB/api/v1/media")" == 401 ]] || fail "POST /api/v1/media without cookie must be 401"
[[ "$(api -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/octet-stream' --data-binary 'not an image' "$WEB/api/v1/media")" == 415 ]] || fail "a body that is not PNG, JPEG, GIF or WebP must be 415"
UPLOAD="$(api -X POST -H 'content-type: application/octet-stream' --data-binary @/tmp/e2e-media.png -w '\n%{http_code}' "$WEB/api/v1/media")"
[[ "$(tail -1 <<<"$UPLOAD")" == 201 ]] || fail "POST /api/v1/media: $UPLOAD"
sed '$d' <<<"$UPLOAD" | jq -e --arg id "$PNG_ID" --arg url "$WEB/media/$PNG_ID.png" --argjson size "$(stat -c %s /tmp/e2e-media.png)" '
  .id == $id and .url == $url and .contentType == "image/png" and .size == $size' >/dev/null \
  || fail "upload response does not match the file: $UPLOAD"
[[ "$(api -o /dev/null -w '%{http_code}' -X POST -H 'content-type: image/gif' --data-binary @/tmp/e2e-media.gif "$WEB/api/v1/media")" == 201 ]] || fail "POST the GIF"
# Public: no cookie, the stored bytes and type, and the D-48 headers through Caddy.
curl -fsS -D /tmp/e2e-media-headers.txt -o /tmp/e2e-media-fetched.png "$WEB/media/$PNG_ID.png" || fail "GET /media/$PNG_ID.png through caddy"
cmp -s /tmp/e2e-media.png /tmp/e2e-media-fetched.png || fail "/media served other bytes than were uploaded"
grep -qi '^content-type: image/png' /tmp/e2e-media-headers.txt || fail "/media did not answer Content-Type image/png"
grep -qi '^x-content-type-options: nosniff' /tmp/e2e-media-headers.txt || fail "/media did not answer X-Content-Type-Options: nosniff"
grep -qi '^cache-control: public, max-age=31536000, immutable' /tmp/e2e-media-headers.txt || fail "/media did not answer the immutable Cache-Control"
# Unknown and mismatched names are the control plane's 404, not the SPA fallback.
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$WEB/media/$(printf '0%.0s' {1..64}).png")" == 404 ]] || fail "an unknown /media name must be 404"
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$WEB/media/$PNG_ID.gif")" == 404 ]] || fail "a /media name whose extension does not match the stored type must be 404"
# Referenced from any string of a current document, whatever the host, the image is kept;
# once no current document references it, the next configuration write deletes it. The GIF
# was never referenced and is younger than 24 hours, so it survives both sweeps.
api -X PUT -H 'content-type: application/json' -d "{\"dashboardUrl\":\"https://cc.example.test/media/$PNG_ID.png\"}" \
  "$WEB/api/v1/bots/platform-bot/config/global" | grep -q '"version":2' || fail "PUT platform-bot config referencing the image"
curl -fsS -o /dev/null "$WEB/media/$PNG_ID.png" || fail "a referenced image must still be served after the write"
api -X PUT -H 'content-type: application/json' -d '{"dashboardUrl":"https://cc.example.test"}' \
  "$WEB/api/v1/bots/platform-bot/config/global" | grep -q '"version":3' || fail "PUT platform-bot config without the image"
media_gone() { [[ "$(curl -s -o /dev/null -w '%{http_code}' "$WEB/media/$PNG_ID.png")" == 404 ]]; }
wait_for 10 "the unreferenced image deleted after the configuration write" media_gone
curl -fsS -o /dev/null "$WEB/media/$GIF_ID.gif" || fail "an unsaved upload younger than 24 hours must survive the sweep"

echo "=== audio upload through the one-shot transcoder (D-57)"
# Synthetic sine tones (platform/control-plane/src/media/fixtures). The control plane runs
# the real platform/transcoder:dev image through the Docker socket and stores Ogg Opus only.
FIXTURES=../platform/control-plane/src/media/fixtures
UPLOAD="$(api -X POST -H 'content-type: audio/mpeg' --data-binary "@$FIXTURES/sine-1s.mp3" -w '\n%{http_code}' "$WEB/api/v1/media")"
[[ "$(tail -1 <<<"$UPLOAD")" == 201 ]] || fail "POST an mp3 to /api/v1/media: $UPLOAD"
sed '$d' <<<"$UPLOAD" | jq -e --arg web "$WEB" '
  .contentType == "audio/ogg" and (.url | startswith($web + "/media/") and endswith(".ogg"))
  and .durationSeconds > 0.9 and .durationSeconds < 1.1' >/dev/null \
  || fail "audio upload response is not an Ogg Opus clip of about one second: $UPLOAD"
CLIP_URL="$(sed '$d' <<<"$UPLOAD" | jq -r .url)"
curl -fsS -D /tmp/e2e-audio-headers.txt -o /tmp/e2e-audio.ogg "$CLIP_URL" || fail "GET the converted clip through caddy"
grep -qi '^content-type: audio/ogg' /tmp/e2e-audio-headers.txt || fail "/media did not answer Content-Type audio/ogg"
[[ "$(head -c 4 /tmp/e2e-audio.ogg)" == OggS ]] || fail "the converted clip is not an Ogg stream"
[[ "$(sha256sum /tmp/e2e-audio.ogg | cut -d' ' -f1).ogg" == "${CLIP_URL##*/}" ]] || fail "the clip's name is not the SHA-256 of its bytes"
[[ "$(api -o /dev/null -w '%{http_code}' -X POST -H 'content-type: audio/wav' --data-binary "@$FIXTURES/sine-1s.wav" "$WEB/api/v1/media")" == 201 ]] || fail "POST a wav"
[[ "$(api -o /dev/null -w '%{http_code}' -X POST -H 'content-type: audio/mpeg' --data-binary "@$FIXTURES/sine-302s.mp3" "$WEB/api/v1/media")" == 422 ]] || fail "a clip over 5 minutes must be 422"
[[ -z "$(docker ps -aq --filter label=platform.transcoder)" ]] || fail "a transcoder container was left behind"

echo "E2E OK"
