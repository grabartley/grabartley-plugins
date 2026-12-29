#!/usr/bin/env python3
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "plugins/dev-workflow/scripts"))
from plugin_tools import Config, ScriptError, run


class PluginToolsTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.path = Path(work.name) / "config.json"
        patch = mock.patch.dict(os.environ, {"GRABARTLEY_PLUGINS_CONFIG": str(self.path)})
        patch.start()
        self.addCleanup(patch.stop)

    def test_config_reads_the_repos_and_where_they_are_cloned(self):
        self.path.write_text(json.dumps({"github": {"devDir": "/code"}, "repos": {"me/mod": {}}}))
        config = Config()
        self.assertEqual(["me/mod"], list(config.repos))
        self.assertEqual(Path("/code/mod"), config.folder("me/mod"))

    def test_a_missing_config_lists_no_repos(self):
        self.assertEqual({}, Config().repos)

    def test_a_broken_config_is_an_error(self):
        self.path.write_text("{")
        self.assertRaisesRegex(ScriptError, "cannot read", Config)

    def test_a_failed_command_says_why(self):
        self.assertRaisesRegex(ScriptError, "bad luck", run, "bash", "-c", "echo bad luck; exit 1")

    def test_a_command_past_its_deadline_is_stopped(self):
        self.assertRaisesRegex(ScriptError, "took too long", run, "sleep", "60", deadline=time.monotonic())


if __name__ == "__main__":
    unittest.main()
