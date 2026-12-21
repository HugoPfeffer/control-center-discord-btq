#!/usr/bin/env bash
# Called over IAP with the release bundle alongside this script.
set -euo pipefail
umask 077
root=${PLATFORM_ROOT:-/opt/platform}
source_dir=$(cd "$(dirname "$0")" && pwd)
tag=${1:-}
[[ "$tag" =~ ^[0-9a-f]{40}$ && ( $# == 1 || $# == 3 ) ]] || {
  echo "Usage: deploy.sh <commit-sha> [image-prefix external-ipv4]" >&2; exit 2;
}
mkdir -p "$root/releases" "$root/env"
exec 9>"$root/.deploy.lock"
flock -x 9

# Stage complete release-specific bind mounts and Compose definitions before changing services.
release="$root/releases/$tag"
if [[ ! -d "$release" ]]; then
  [[ $# == 3 ]] || { echo "Release $tag has not been staged" >&2; exit 1; }
  [[ "$2" =~ ^[a-z0-9][a-z0-9./:-]+$ ]] || {
    echo "Invalid image prefix" >&2; exit 2;
  }
  python3 -c 'import ipaddress, sys; ipaddress.IPv4Address(sys.argv[1])' "$3"
  stage=$(mktemp -d "$root/releases/.stage.XXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  cp -a "$source_dir"/{compose.yaml,Caddyfile,routes.caddy,deploy.sh,smoke.py,discord_env.py,env.example,postgres} "$stage/"
  ln -s ../../env "$stage/env"
  printf 'IMAGE_PREFIX=%s\nTAG=%s\nSITE_ADDRESS=%s\n' "$2" "$tag" "$3" > "$stage/.env"
  printf 'PUBLIC_URL=https://%s\nOAUTH_REDIRECT_URL=https://%s/auth/callback\n' "$3" "$3" > "$stage/public-origin.env"
  mv -T "$stage" "$release"
elif [[ $# == 3 ]]; then
  # A staged SHA always names the same set of public settings.
  grep -Fxq "IMAGE_PREFIX=$2" "$release/.env" && grep -Fxq "SITE_ADDRESS=$3" "$release/.env" || {
    echo "Staged settings differ for $tag. Deploy a new commit for new settings." >&2; exit 1;
  }
fi
for file in platform.env postgres_password; do
  [[ -s "$root/env/$file" ]] || {
    echo "Prepare $root/env/$file using $release/env.example before retrying." >&2; exit 1;
  }
done
if [[ ${DISCORD_SETTINGS_STDIN:-} == 1 ]]; then
  python3 "$source_dir/discord_env.py" install "$root/env"
fi

# Compose loads the release's .env and anchors mounts to that release. Secrets
# and project-named volumes are shared across versions.
compose() (
  cd "$root/releases/$1"
  shift
  unset TAG IMAGE_PREFIX SITE_ADDRESS COMPOSE_FILE COMPOSE_PROJECT_NAME
  docker compose --env-file .env -f compose.yaml "$@"
)

# Bots whose Discord application comes from GitHub settings. Keep in step with
# MANAGED_BOTS in discord_env.py.
managed_bots=(hello pago bebu)

select_services() {
  local services service
  services=$(compose "$1" config --no-env-resolution --services) || return 1
  selected=()
  bots=()
  declared=()
  while IFS= read -r service; do
    case "$service" in
      postgres|control-plane|dashboard|caddy) selected+=("$service");;
      transcoder) ;; # pulled by pull_tools, never started (D-57)
      *) declared+=("$service")
         if [[ -f "$root/env/$service.env" || ( "$service" == platform-bot && -f "$root/env/platform-bot.discord.env" ) ]]; then
           selected+=("$service")
           bots+=("$service")
         fi;;
    esac
  done <<< "$services"
}

# Images the control plane runs itself rather than compose: today only the audio
# transcoder (D-57). A release whose compose does not declare it pulls nothing.
# A failed pull does not fail the release: bots run without it, and only audio
# uploads answer 503 until the image is there (for example a new GHCR package
# that is still private).
pull_tools() {
  local release=$1
  shift
  if compose "$release" --profile tools config --no-env-resolution --services | grep -qx transcoder; then
    if ! compose "$release" --profile tools pull "$@" transcoder; then
      notify "Transcoder image pull failed for $release; audio uploads are unavailable"
    fi
  fi
}

smoke() {
  local public_ip
  public_ip=$(sed -n 's/^SITE_ADDRESS=//p' "$root/releases/$1/.env")
  local live_bot='' live_bots=()
  if [[ -f "$root/env/platform-bot.discord.env" ]]; then
    live_bot=platform-bot
    live_bots+=(platform-bot)
  fi
  # The SDK's explicit offline token is used only for disposable contract tests.
  local bot
  for bot in "${managed_bots[@]}"; do
    if [[ " ${bots[*]} " == *" $bot "* ]] && ! grep -Fxq 'DISCORD_TOKEN=contract-test' "$root/env/$bot.env"; then
      live_bots+=("$bot")
    fi
  done
  # Older staged smoke scripts still use the singular setting during rollback.
  LIVE_DISCORD_BOT="$live_bot" LIVE_DISCORD_BOTS="${live_bots[*]}" \
    python3 "$root/releases/$1/smoke.py" "$1" "$public_ip" "${SMOKE_TIMEOUT_SECONDS:-120}" "${bots[*]}" "${declared[*]}"
}

activate() {
  local service bot_env
  select_services "$1" || return 1
  for service in "${bots[@]}"; do
    case "$service" in
      platform-bot) [[ -f "$root/env/platform-bot.discord.env" ]] || continue ;;
      *) [[ " ${managed_bots[*]} " == *" $service "* ]] || continue
         grep -q '^DISCORD_TOKEN=.' "$root/env/$service.env" || continue ;;
    esac
    bot_env="$root/env/$service.env"
    if ! grep -qs '^PLATFORM_BOT_TOKEN=.' "$bot_env"; then
      compose "$1" run --rm --pull never --user "$(id -u):$(id -g)" control-plane provision "$service" || return 1
      grep -qs '^PLATFORM_BOT_TOKEN=.' "$bot_env" || {
        echo "Missing provisioned $service credentials. Restore its VM env file." >&2; return 1;
      }
    fi
  done
  compose "$1" up -d --no-build --pull never --remove-orphans "${selected[@]}" || return 1
  smoke "$1"
}

restore_release() {
  # A bot enabled during this rollout might never have run on the previous SHA.
  select_services "$1" || return 1
  compose "$1" pull --policy missing "${selected[@]}" || return 1
  pull_tools "$1" --policy missing
  activate "$1"
}

notify() {
  # Read only the webhook setting. Never source the secrets file or log the URL.
  python3 - "$root/env" "$1" "${2:-}" <<'PY' || echo "Deploy alert delivery failed" >&2
import json, sys, urllib.request
from pathlib import Path
env, message, details = sys.argv[1:]
files = [Path(env) / name for name in ("platform.discord.env", "platform.env")]
for line in (line for path in files if path.is_file() for line in path.read_text().splitlines()):
    key, _, value = line.partition("=")
    if key.strip() == "ALERT_WEBHOOK_URL":
        url = value.strip().strip("\"'")
        if url:
            body = {"content": (message + "\n" + details)[:1950], "allowed_mentions": {"parse": []}}
            try:
                request = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "User-Agent": "Control-Center-Deploy"})
                with urllib.request.urlopen(request, timeout=5):
                    pass
            except (OSError, ValueError):
                sys.exit(1)
        break
PY
}

previous=''
if [[ -L "$root/current" ]]; then previous=$(basename "$(readlink "$root/current")"); fi
if [[ -f "$root/.deploying" ]]; then
  interrupted=$(cat "$root/.deploying")
  echo "Reconciling interrupted release $interrupted"
  if [[ -n "$previous" ]]; then
    restore_release "$previous" || { notify "Recovery of $previous failed"; exit 1; }
  else
    compose "$interrupted" stop
  fi
  rm -f "$root/.deploying"
fi
select_services "$tag"
if [[ "$previous" == "$tag" ]]; then
  # A retry can carry rotated GitHub secrets even at the same image SHA.
  if [[ ${DISCORD_SETTINGS_STDIN:-} == 1 ]]; then
    compose "$tag" pull --policy missing "${selected[@]}" || exit 1
    pull_tools "$tag" --policy missing
    if activate "$tag"; then exit 0; fi
  elif smoke "$tag"; then exit 0; fi
  notify "Health check failed for the current release $tag"
  exit 1
fi
if ! compose "$tag" pull "${selected[@]}"; then
  notify "Deploy $tag failed during image pull"
  exit 1
fi

pull_tools "$tag"

# Keep current pointing to the last healthy release until the candidate passes.
printf '%s\n' "$tag" > "$root/.deploying.new"
mv -T "$root/.deploying.new" "$root/.deploying"
report=$(mktemp "$root/.smoke.XXXXXX")
if activate "$tag" > "$report" 2>&1; then
  cat "$report"
  if [[ -n "$previous" ]]; then
    printf '%s\n' "$previous" > "$root/.previous-tag.new"
    mv -T "$root/.previous-tag.new" "$root/.previous-tag"
  fi
  ln -sfn "releases/$tag" "$root/.current.new"
  mv -Tf "$root/.current.new" "$root/current"
  rm -f "$root/.deploying" "$report"
  notify "Deploy OK $tag"
  exit 0
fi
cat "$report" >&2
# Smoke diagnostics contain only public versions, ids and states. Compose error
# messages may refer to env files, so keep their raw output on the VM.
details=$(grep '^Smoke failed for ' "$report" | tail -1 || true)
rm -f "$report"
if [[ -n "$previous" ]]; then
  if restore_release "$previous"; then
    rm -f "$root/.deploying"
    notify "Deploy FAILED $tag, rolled back to $previous" "$details"
  else
    notify "Deploy FAILED $tag; rollback to $previous also failed" "$details"
  fi
else
  compose "$tag" stop && rm -f "$root/.deploying"
  notify "First deploy FAILED $tag, no previous release" "$details"
fi
exit 1
