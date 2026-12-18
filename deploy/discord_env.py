"""Stream GitHub settings over SSH, or install per-service Compose env overrides."""

import json
import os
import re
import sys
import tempfile
from pathlib import Path


PLATFORM_KEYS = ("DISCORD_TOKEN", "DISCORD_APPLICATION_ID", "DISCORD_CLIENT_SECRET",
                 "PLATFORM_ADMIN_DISCORD_IDS", "ALERT_WEBHOOK_URL")
# Bots whose own Discord application is supplied from GitHub as
# <ID>_DISCORD_TOKEN and <ID>_DISCORD_APPLICATION_ID. Keep in step with
# managed_bots in deploy.sh and the env blocks in ci.yml.
MANAGED_BOTS = ("hello", "pago", "bebu")


def bot_keys(bot):
    prefix = bot.upper().replace("-", "_")
    return (f"{prefix}_DISCORD_TOKEN", f"{prefix}_DISCORD_APPLICATION_ID")


KEYS = PLATFORM_KEYS + tuple(key for bot in MANAGED_BOTS for key in bot_keys(bot))


def install(directory, values):
    if not set(PLATFORM_KEYS) <= set(values) <= set(KEYS) or any(
        not isinstance(v, str) or any(c in v for c in "\r\n\0") for v in values.values()
    ):
        raise ValueError("Discord settings must be single-line values")
    app_id = values["DISCORD_APPLICATION_ID"]
    if not values["DISCORD_TOKEN"] or not (app_id.isascii() and app_id.isdecimal()):
        raise ValueError("A bot token and numeric Discord application ID are required")
    bot = {k: values[k] for k in ("DISCORD_TOKEN", "DISCORD_APPLICATION_ID")}
    platform = {"DISCORD_CLIENT_ID": app_id}
    platform.update({k: values[k] for k in PLATFORM_KEYS[2:] if values[k]})
    files = {
        "platform.discord.env": [f"{k}={v}" for k, v in platform.items()],
        "platform-bot.discord.env": [f"{k}={v}" for k, v in bot.items()],
    }

    # Every application in the stack is a separate Discord identity.
    tokens, app_ids = {bot["DISCORD_TOKEN"]}, {app_id}
    discord_key = re.compile(r"^\s*(?:export\s+)?(?:DISCORD_TOKEN|DISCORD_APPLICATION_ID)\s*=")
    for name in MANAGED_BOTS:
        token, bot_id = (values.get(k, "") for k in bot_keys(name))
        if not token and not bot_id:
            continue
        if not re.fullmatch(r"[A-Za-z0-9._-]+", token) or not re.fullmatch(r"[0-9]+", bot_id):
            raise ValueError(f"Set both the {name} bot token and its numeric Discord application ID")
        if bot_id in app_ids or token in tokens:
            raise ValueError(f"{name} needs its own Discord application and token")
        tokens.add(token)
        app_ids.add(bot_id)
        # Older release bundles also read this file. Retain the platform token,
        # database credentials and operator comments when rotating Discord keys.
        path = directory / f"{name}.env"
        existing = path.read_text().splitlines() if path.exists() else []
        files[f"{name}.env"] = [line for line in existing if not discord_key.match(line)]
        files[f"{name}.env"].extend([f"DISCORD_TOKEN={token}", f"DISCORD_APPLICATION_ID={bot_id}"])

    for name, lines in files.items():
        with tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False) as tmp:
            try:
                tmp.writelines(line + "\n" for line in lines)
                tmp.flush()
                os.replace(tmp.name, directory / name)
            finally:
                Path(tmp.name).unlink(missing_ok=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["send"]:
        json.dump({k: os.environ.get(k, "") for k in KEYS}, sys.stdout)
    elif len(sys.argv) == 3 and sys.argv[1] == "install":
        install(Path(sys.argv[2]), json.load(sys.stdin))
    else:
        sys.exit("Usage: discord_env.py send | discord_env.py install <env-dir>")
