import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

DEPLOY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DEPLOY))
from discord_env import KEYS, MANAGED_BOTS, install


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

    def test_hello_credentials_are_optional_and_preserve_provisioned_values(self):
        settings = dict.fromkeys(KEYS, "")
        settings.update(DISCORD_TOKEN="platform-fixture", DISCORD_APPLICATION_ID="123")
        hello = dict(HELLO_DISCORD_TOKEN="hello-fixture", HELLO_DISCORD_APPLICATION_ID="456")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / "hello.env"
            install(root, settings)
            self.assertFalse(path.exists())
            existing = "# operator settings\nPLATFORM_BOT_TOKEN=local-fixture\nDATABASE_URL=local-db\n"
            path.write_text(existing + "export DISCORD_TOKEN=old\nDISCORD_APPLICATION_ID=789\n")
            install(root, {**settings, **hello})
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(path.read_text(), existing + "DISCORD_TOKEN=hello-fixture\nDISCORD_APPLICATION_ID=456\n")
            self.assertNotIn("HELLO_", (root / "platform.discord.env").read_text())
            self.assertNotIn("hello-fixture", (root / "platform-bot.discord.env").read_text())
            install(root, {**settings, **hello, "HELLO_DISCORD_TOKEN": "rotated-fixture"})
            rotated = path.read_text()
            self.assertIn("DISCORD_TOKEN=rotated-fixture", rotated)
            self.assertNotIn("hello-fixture", rotated)
            # A legacy payload or an omitted pair leaves the VM's credentials intact.
            install(root, {k: v for k, v in settings.items() if not k.startswith("HELLO_")})
            install(root, settings)
            self.assertEqual(path.read_text(), rotated)

    def test_hello_requires_a_complete_separate_identity_before_writing(self):
        settings = dict.fromkeys(KEYS, "")
        settings.update(DISCORD_TOKEN="platform-fixture", DISCORD_APPLICATION_ID="123")
        invalid = [("", "456"), ("hello-fixture", ""), ("hello-fixture", "abc"),
                   ("hello-fixture", "123"), ("platform-fixture", "456"), ("ill$form", "456")]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for token, app_id in invalid:
                with self.subTest(app_id=app_id), self.assertRaises(ValueError):
                    install(root, {**settings, "HELLO_DISCORD_TOKEN": token,
                                   "HELLO_DISCORD_APPLICATION_ID": app_id})
                self.assertEqual(list(root.iterdir()), [])

    def test_each_managed_bot_gets_its_own_env_file_and_identity(self):
        settings = dict.fromkeys(KEYS, "")
        settings.update(DISCORD_TOKEN="platform-fixture", DISCORD_APPLICATION_ID="123")
        hello = dict(HELLO_DISCORD_TOKEN="hello-fixture", HELLO_DISCORD_APPLICATION_ID="456")
        pago = dict(PAGO_DISCORD_TOKEN="pago-fixture", PAGO_DISCORD_APPLICATION_ID="789")
        self.assertEqual(MANAGED_BOTS, ("hello", "pago", "bebu"))
        self.assertLessEqual({*hello, *pago}, set(KEYS))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # pago alone: hello stays out of the stack.
            install(root, {**settings, **pago})
            self.assertFalse((root / "hello.env").exists())
            path = root / "pago.env"
            self.assertEqual(path.read_text(), "DISCORD_TOKEN=pago-fixture\nDISCORD_APPLICATION_ID=789\n")
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            # Provisioned values survive a rotation, and each bot keeps its own identity.
            path.write_text("DATABASE_URL=local-db\n" + path.read_text())
            install(root, {**settings, **hello, **pago, "PAGO_DISCORD_TOKEN": "rotated-fixture"})
            self.assertEqual(path.read_text(), "DATABASE_URL=local-db\nDISCORD_TOKEN=rotated-fixture\n"
                                               "DISCORD_APPLICATION_ID=789\n")
            self.assertEqual((root / "hello.env").read_text(),
                             "DISCORD_TOKEN=hello-fixture\nDISCORD_APPLICATION_ID=456\n")
            for name in ("platform.discord.env", "platform-bot.discord.env", "hello.env"):
                self.assertNotIn("rotated-fixture", (root / name).read_text())
        invalid = [("", "789"), ("pago-fixture", ""), ("pago-fixture", "abc"), ("pago-fixture", "123"),
                   ("pago-fixture", "456"), ("platform-fixture", "789"), ("hello-fixture", "789")]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for token, app_id in invalid:
                with self.subTest(token=token, app_id=app_id), self.assertRaises(ValueError):
                    install(root, {**settings, **hello, "PAGO_DISCORD_TOKEN": token,
                                   "PAGO_DISCORD_APPLICATION_ID": app_id})
                self.assertEqual(list(root.iterdir()), [])

    def test_bebu_gets_its_own_env_file_and_identity(self):
        settings = dict.fromkeys(KEYS, "")
        settings.update(DISCORD_TOKEN="platform-fixture", DISCORD_APPLICATION_ID="123")
        hello = dict(HELLO_DISCORD_TOKEN="hello-fixture", HELLO_DISCORD_APPLICATION_ID="456")
        pago = dict(PAGO_DISCORD_TOKEN="pago-fixture", PAGO_DISCORD_APPLICATION_ID="789")
        bebu = dict(BEBU_DISCORD_TOKEN="bebu-fixture", BEBU_DISCORD_APPLICATION_ID="1011")
        self.assertLessEqual({*bebu}, set(KEYS))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # bebu alone: hello and pago stay out of the stack.
            install(root, {**settings, **bebu})
            self.assertFalse((root / "hello.env").exists())
            self.assertFalse((root / "pago.env").exists())
            path = root / "bebu.env"
            self.assertEqual(path.read_text(), "DISCORD_TOKEN=bebu-fixture\nDISCORD_APPLICATION_ID=1011\n")
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            # Provisioned values survive a rotation, and bebu keeps its own identity.
            path.write_text("DATABASE_URL=local-db\n" + path.read_text())
            install(root, {**settings, **hello, **pago, **bebu, "BEBU_DISCORD_TOKEN": "rotated-fixture"})
            self.assertEqual(path.read_text(), "DATABASE_URL=local-db\nDISCORD_TOKEN=rotated-fixture\n"
                                               "DISCORD_APPLICATION_ID=1011\n")
            self.assertEqual((root / "pago.env").read_text(),
                             "DISCORD_TOKEN=pago-fixture\nDISCORD_APPLICATION_ID=789\n")
            for name in ("platform.discord.env", "platform-bot.discord.env", "hello.env", "pago.env"):
                self.assertNotIn("rotated-fixture", (root / name).read_text())
        invalid = [("", "1011"), ("bebu-fixture", ""), ("bebu-fixture", "abc"), ("bebu-fixture", "123"),
                   ("bebu-fixture", "456"), ("bebu-fixture", "789"), ("platform-fixture", "1011"),
                   ("hello-fixture", "1011"), ("pago-fixture", "1011")]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for token, app_id in invalid:
                with self.subTest(token=token, app_id=app_id), self.assertRaises(ValueError):
                    install(root, {**settings, **hello, **pago, "BEBU_DISCORD_TOKEN": token,
                                   "BEBU_DISCORD_APPLICATION_ID": app_id})
                self.assertEqual(list(root.iterdir()), [])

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
