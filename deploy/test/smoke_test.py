"""Regression cases for which bots a deployment must wait for."""

import pathlib
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import smoke


class SmokeTest(unittest.TestCase):
    def check_bots(self, bots, expected, declared, live_bots=()):
        healthy = {"status": "ok", "version": "sha"}
        report = {"version": "sha", "bots": bots}
        with patch.object(smoke, "fetch", side_effect=[healthy, report, healthy]):
            smoke.check("sha", "release.test", expected, declared, 120, live_bots)

    def test_configured_discord_bot_must_be_healthy(self):
        bot = {"id": "platform-bot", "state": "running", "containerState": "running", "health": "degraded"}
        with self.assertRaisesRegex(ValueError, "health=degraded"):
            self.check_bots([bot], {"platform-bot"}, {"platform-bot"}, {"platform-bot"})
        bot["health"] = "ok"
        self.check_bots([bot], {"platform-bot"}, {"platform-bot"}, {"platform-bot"})

    def test_both_live_gateways_must_be_healthy(self):
        live = {"platform-bot", "hello"}
        platform = {"id": "platform-bot", "state": "running", "containerState": "running", "health": "ok"}
        hello = {**platform, "id": "hello", "health": "degraded"}
        with self.assertRaisesRegex(ValueError, "hello:.*health=degraded"):
            self.check_bots([platform, hello], live, live, live)
        self.check_bots([platform, {**hello, "health": "ok"}], live, live, live)

    def test_empty_discovery_during_startup(self):
        with self.assertRaisesRegex(ValueError, "hello: missing"):
            self.check_bots([], {"hello"}, {"hello"})

    def test_wait_for_first_sample(self):
        bot = {"id": "hello", "state": "running", "containerState": "running", "health": None}
        with self.assertRaisesRegex(ValueError, "health=None"):
            self.check_bots([bot], {"hello"}, {"hello"})

    def test_removed_bot_data_can_remain(self):
        self.check_bots([{"id": "removed", "containerState": None}], set(), {"hello"})

    def test_live_or_still_declared_bots_are_required(self):
        for bot_id, state in [("removed", "running"), ("hello", None)]:
            with self.subTest(bot_id=bot_id), self.assertRaisesRegex(ValueError, "absent"):
                self.check_bots([{"id": bot_id, "containerState": state}], set(), {"hello"})


if __name__ == "__main__":
    unittest.main()
