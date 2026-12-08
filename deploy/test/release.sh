#!/usr/bin/env bash
# Takes an image prefix and tag. Defaults to the images built by e2e.sh.
# Uses a disposable registry, certificate, webhook receiver and Compose project.
set -euo pipefail
image_prefix=${1:-platform}
image_tag=${2:-dev}
deploy=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
export PLATFORM_ROOT="$work/platform" CURL_CA_BUNDLE="$work/test.crt"
bundle="$work/bundle"
project="release-test-$$"
domain=release.test
first=$(printf '%040x' 1)
good=$(printf '%040x' 2)
bad=$(printf '%040x' 3)
missing=$(printf '%040x' 4)
registry=''
listener=''

cleanup() {
  if [[ -n "$listener" ]]; then kill "$listener" 2>/dev/null || true; fi
  if [[ -d "$PLATFORM_ROOT/releases/$first" ]]; then
    (cd "$PLATFORM_ROOT/releases/$first" && docker compose down -v --remove-orphans) || true
  fi
  if [[ -n "$registry" ]]; then docker rm -fv "$registry" >/dev/null || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
mkdir -p "$bundle" "$PLATFORM_ROOT/env"
cp -a "$deploy"/{deploy.sh,smoke.py,discord_env.py,compose.yaml,Caddyfile,env.example,postgres} "$bundle/"
# Isolate Compose's containers, volumes and network, including the explicit network name.
sed -i "s/^name: platform$/name: $project/;s/^    name: platform$/    name: $project/" "$bundle/compose.yaml"
sed -i '/- .\/Caddyfile:/a\      - ./env/test.crt:/certs/test.crt:ro\n      - ./env/test.key:/certs/test.key:ro' "$bundle/compose.yaml"
sed -i '/^{\$SITE_ADDRESS::80} {/a\  tls /certs/test.crt /certs/test.key' "$bundle/Caddyfile"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$domain" -addext "subjectAltName=DNS:$domain" \
  -keyout "$PLATFORM_ROOT/env/test.key" -out "$CURL_CA_BUNDLE" 2>/dev/null
cp "$CURL_CA_BUNDLE" "$PLATFORM_ROOT/env/test.crt"

python3 -u - "$work" <<'PY' &
import http.server, pathlib, sys
root = pathlib.Path(sys.argv[1])
class Receiver(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        message = self.rfile.read(int(self.headers["Content-Length"]))
        with (root / "alerts").open("ab") as file:
            file.write(message + b"\n")
        self.send_response(204)
        self.end_headers()

server = http.server.HTTPServer(("127.0.0.1", 0), Receiver)
(root / "port").write_text(str(server.server_port))
server.serve_forever()
PY
listener=$!
registry=$(docker run -d -p 127.0.0.1::5000 registry:2)
prefix=$(docker port "$registry" 5000/tcp)
for id in control-plane dashboard hello platform-bot; do
  for tag in "$first" "$good" "$bad"; do
    docker tag "$image_prefix/$id:$image_tag" "$prefix/$id:$tag"
  done
  docker push --all-tags "$prefix/$id" > /dev/null
done

run_release() { bash "$bundle/deploy.sh" "$1" "$prefix" "$domain"; }
current() (cd "$PLATFORM_ROOT/current" && docker compose "$@";)
assert_live() {
  [[ "$(basename "$(readlink "$PLATFORM_ROOT/current")")" == "$1" ]]
  curl --noproxy '*' -fsS --resolve "$domain:443:127.0.0.1" "https://$domain/healthz" |
    jq -e --arg tag "$1" '.status == "ok" and .version == $tag'
}

if run_release "$first"; then echo "expected missing secrets to fail" >&2; exit 1; fi
[[ -f "$PLATFORM_ROOT/releases/$first/env.example/platform.env" && ! -L "$PLATFORM_ROOT/current" ]]
password=$(openssl rand -hex 24)
printf '%s\n' "$password" > "$PLATFORM_ROOT/env/postgres_password"
chmod 444 "$PLATFORM_ROOT/env/postgres_password"
db_url="postgres://platform_cp:${password}@postgres:5432/platform" # trufflehog:ignore
cat > "$PLATFORM_ROOT/env/platform.env" <<ENV
PLATFORM_DB_URL=$db_url
PUBLIC_URL=https://$domain
SESSION_SECRET=$(openssl rand -hex 24)
ALERT_WEBHOOK_URL=http://127.0.0.1:$(cat "$work/port")/hook
ENV
chmod 600 "$PLATFORM_ROOT/env/platform.env"
run_release "$first"
assert_live "$first"
[[ ! -f "$PLATFORM_ROOT/env/hello.env" ]]

current run --rm --user "$(id -u):$(id -g)" control-plane provision hello
sed -i 's/^DISCORD_TOKEN=$/DISCORD_TOKEN=contract-test/;s/^DISCORD_APPLICATION_ID=$/DISCORD_APPLICATION_ID=0/' "$PLATFORM_ROOT/env/hello.env"
run_release "$good"
assert_live "$good"
[[ "$(cat "$PLATFORM_ROOT/.previous-tag")" == "$first" ]]
container=$(current ps -q control-plane)
run_release "$good"
[[ "$(current ps -q control-plane)" == "$container" && "$(cat "$PLATFORM_ROOT/.previous-tag")" == "$first" ]]
# If a candidate only restored the image tag, this broken Caddyfile would remain live.
cat > "$bundle/Caddyfile" <<EOF
$domain {
    tls /certs/test.crt /certs/test.key
    respond /healthz \`{"status":"degraded","version":"$bad"}\`
}
EOF
if SMOKE_TIMEOUT_SECONDS=40 run_release "$bad"; then echo "expected smoke failure" >&2; exit 1; fi
assert_live "$good"
[[ ! -e "$PLATFORM_ROOT/.deploying" && "$(cat "$PLATFORM_ROOT/.previous-tag")" == "$first" ]]
grep -Fq "rolled back to $good" "$work/alerts"
grep -Fq "Caddy: status=degraded" "$work/alerts"
if run_release "$missing"; then echo "expected image pull failure" >&2; exit 1; fi
assert_live "$good"
grep -Fq "failed during image pull" "$work/alerts"

# Exercise the same SSH stdin payload as main, using the SDK's offline sentinel.
# Provisioning should succeed and the live gateway check should reject it.
DISCORD_TOKEN=contract-test DISCORD_APPLICATION_ID=123 python3 "$deploy/discord_env.py" send > "$work/settings"
if DISCORD_SETTINGS_STDIN=1 SMOKE_TIMEOUT_SECONDS=40 run_release "$good" < "$work/settings" > "$work/managed-log" 2>&1; then
  echo "expected the offline bot to fail the managed gateway check" >&2; exit 1
fi
grep -Fq 'platform-bot: state=running container=running health=degraded' "$work/managed-log"
grep -q '^PLATFORM_BOT_TOKEN=.' "$PLATFORM_ROOT/env/platform-bot.env"
[[ "$(stat -c %a "$PLATFORM_ROOT/env/platform-bot.discord.env")" == 600 ]]
echo "Release verification passed, including Discord settings, provisioning and offline gateway rejection"
