"""Stream GitHub settings over SSH, or install per-service Compose env overrides."""

import json
import os
import sys
import tempfile
from pathlib import Path


KEYS = ("DISCORD_TOKEN", "DISCORD_APPLICATION_ID", "DISCORD_CLIENT_SECRET",
        "PLATFORM_ADMIN_DISCORD_IDS", "ALERT_WEBHOOK_URL")


def install(directory, values):
    if set(values) != set(KEYS) or any(
        not isinstance(v, str) or any(c in v for c in "\r\n\0") for v in values.values()
    ):
        raise ValueError("Discord settings must be single-line values")
    app_id = values["DISCORD_APPLICATION_ID"]
    if not values["DISCORD_TOKEN"] or not (app_id.isascii() and app_id.isdecimal()):
        raise ValueError("A bot token and numeric Discord application ID are required")
    bot = {k: values[k] for k in ("DISCORD_TOKEN", "DISCORD_APPLICATION_ID")}
    platform = {"DISCORD_CLIENT_ID": values["DISCORD_APPLICATION_ID"]}
    platform.update({k: values[k] for k in KEYS[2:] if values[k]})
    for name, fields in [("platform.discord.env", platform), ("platform-bot.discord.env", bot)]:
        # Same directory for atomic replacement. Temporary files start at 0600.
        with tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False) as tmp:
            try:
                tmp.writelines(f"{k}={v}\n" for k, v in fields.items())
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
