"""Verify one release from the VM. Connect to local Caddy while verifying the certificate for the public IP."""

import json
import os
import subprocess
import sys
import time


def fetch(url, deadline, connect_to=None):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise ValueError("smoke deadline reached")
    args = ["curl", "-fsS", "--noproxy", "*", "--max-time", str(min(4, remaining))]
    if connect_to:
        args.extend(["--connect-to", connect_to])
    result = subprocess.run([*args, url], capture_output=True, text=True)
    if result.returncode:
        raise ValueError(f"{url}: curl exit {result.returncode}")
    return json.loads(result.stdout)


def healthy(body, tag, endpoint):
    if body.get("status") != "ok" or body.get("version") != tag:
        raise ValueError(f"{endpoint}: status={body.get('status')} version={body.get('version')}")


def check(tag, address, expected, declared, deadline, live_bots=()):
    base = "http://127.0.0.1:8080"
    healthy(fetch(base + "/healthz", deadline), tag, "control plane")
    report = fetch(base + "/internal/smoke", deadline)
    if report["version"] != tag:
        raise ValueError("internal smoke returned a different release")
    bots = {bot["id"]: bot for bot in report["bots"]}
    for bot_id in sorted(expected):
        bot = bots.get(bot_id)
        if not bot:
            raise ValueError(f"{bot_id}: missing from discovery")
        allowed_health = ("ok",) if bot_id in live_bots else ("ok", "degraded")
        if (bot["state"] != "running" or bot["containerState"] != "running"
                or bot["health"] not in allowed_health):
            raise ValueError(f"{bot_id}: state={bot['state']} container={bot['containerState']} health={bot['health']}")
    for bot_id in bots.keys() - expected:
        # Removed bots retain database rows. A live container or a declared bot
        # with an existing row must still be accounted for.
        if bot_id in declared or bots[bot_id]["containerState"] is not None:
            raise ValueError(f"{bot_id}: discovered but absent from configured services")
    healthy(fetch(f"https://{address}/healthz", deadline, f"{address}:443:127.0.0.1:443"), tag, "Caddy")


def main():
    tag, address, timeout, selected, declared = sys.argv[1:]
    deadline = time.monotonic() + int(timeout)
    reason = "no response"
    while time.monotonic() < deadline:
        try:
            check(tag, address, set(selected.split()), set(declared.split()), deadline,
                  os.environ.get("LIVE_DISCORD_BOTS", os.environ.get("LIVE_DISCORD_BOT", "")).split())
            print(f"Smoke passed for {tag}")
            return 0
        except (ValueError, KeyError, TypeError, AttributeError) as error:
            reason = str(error)
        time.sleep(max(0, min(2, deadline - time.monotonic())))
    print(f"Smoke failed for {tag}: {reason}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
