#!/usr/bin/env bash
# VM startup script. Runs on every boot; must be idempotent. Installs Docker and prepares
# /opt/platform. It never installs application code: deploys do that (D-32).
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

log() { echo "[platform-startup] $*"; }

if ! command -v docker >/dev/null 2>&1; then
  log "installing docker engine"
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

systemctl enable --now docker

# Default log rotation for every container (docs/06-operations.md, Logs). Compose services
# may override per service; this is the floor.
if [ ! -f /etc/docker/daemon.json ]; then
  log "writing docker daemon.json"
  cat > /etc/docker/daemon.json <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "20m", "max-file": "5" }
}
JSON
  systemctl restart docker
fi

# Deploy target. deploy.sh and compose files are copied here by ci.yml; env files are
# created by the operator and by `control-plane provision`.
install -d -m 0755 /opt/platform
install -d -m 0700 /opt/platform/env

# Unattended security updates for the OS itself.
if ! dpkg -s unattended-upgrades >/dev/null 2>&1; then
  apt-get install -y -qq unattended-upgrades
fi

log "ready: docker $(docker --version | cut -d' ' -f3 | tr -d ,)"
