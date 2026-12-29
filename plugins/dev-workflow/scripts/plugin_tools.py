"""The config file and command running that every script here shares."""

import json
import os
import subprocess
import time
from pathlib import Path


class ScriptError(Exception):
    pass


def run(*command, deadline=None, **options):
    """Runs a command and returns what it printed, giving up once time.monotonic() passes the deadline."""
    name = " ".join(map(str, command[:4]))
    timeout = None if deadline is None else max(0, deadline - time.monotonic())
    try:
        result = subprocess.run(list(map(str, command)), capture_output=True, text=True, timeout=timeout, **options)
    except subprocess.TimeoutExpired:
        raise ScriptError(f"{name} took too long")
    if result.returncode != 0:
        raise ScriptError(f"{name} failed: {(result.stderr.strip() or result.stdout.strip())[-500:]}")
    return result.stdout.strip()


def config_path():
    default = Path.home() / ".grabartley-plugins" / "config.json"
    return Path(os.environ.get("GRABARTLEY_PLUGINS_CONFIG") or default).expanduser()


class Config:
    def __init__(self):
        try:
            self.data = json.loads(config_path().read_text())
        except FileNotFoundError:
            self.data = {}
        except (OSError, ValueError) as error:
            raise ScriptError(f"cannot read {config_path()}: {error}")
        self.repos = self.data.get("repos", {})
        self.dev_dir = Path(self.data.get("github", {}).get("devDir", "~/dev")).expanduser()

    def folder(self, slug):
        return self.dev_dir / slug.split("/")[1]
