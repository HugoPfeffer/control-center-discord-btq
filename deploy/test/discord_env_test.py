import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

DEPLOY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DEPLOY))
from discord_env import KEYS, install


class DiscordSettingsTest(unittest.TestCase):
    def test_secret_stream_and_rotation(self):
        values = dict.fromkeys(KEYS, "")
        values.update(DISCORD_APPLICATION_ID="123", DISCORD_TOKEN="offline-fixture",
                      DISCORD_CLIENT_SECRET="fake$literal", ALERT_WEBHOOK_URL="https://alerts.invalid")
        cmd = [sys.executable, str(DEPLOY / "discord_env.py")]
        payload = subprocess.check_output([*cmd, "send"], env={**os.environ, **values})
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            base = root / "platform-bot.env"
            base.write_text("# credentials from provision\n")
            result = subprocess.run([*cmd, "install", tmp], input=payload, capture_output=True, check=True)
            self.assertEqual(result.stdout + result.stderr, b"")
            bot = root / "platform-bot.discord.env"
            platform = root / "platform.discord.env"
            self.assertEqual(bot.read_text(), "DISCORD_TOKEN=offline-fixture\nDISCORD_APPLICATION_ID=123\n")
            self.assertEqual(platform.read_text(), "DISCORD_CLIENT_ID=123\nDISCORD_CLIENT_SECRET=fake$literal\n"
                                                   "ALERT_WEBHOOK_URL=https://alerts.invalid\n")
            self.assertEqual(bot.stat().st_mode & 0o777, 0o600)
            self.assertEqual(platform.stat().st_mode & 0o777, 0o600)
            install(root, {**values, "DISCORD_TOKEN": "replacement", "ALERT_WEBHOOK_URL": ""})
            self.assertNotIn("offline-fixture", bot.read_text())
            self.assertNotIn("ALERT_WEBHOOK_URL", platform.read_text())
            self.assertEqual(base.read_text(), "# credentials from provision\n")

    def test_rejects_invalid_input_before_writing(self):
        values = dict.fromkeys(KEYS, "")
        values.update(DISCORD_TOKEN="test", DISCORD_APPLICATION_ID="123")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for key, bad in [("DISCORD_TOKEN", ""), ("DISCORD_APPLICATION_ID", "wrong"),
                             ("ALERT_WEBHOOK_URL", "one\nTWO=three")]:
                with self.subTest(key=key), self.assertRaises(ValueError):
                    install(root, {**values, key: bad})
            self.assertEqual(list(root.iterdir()), [])
