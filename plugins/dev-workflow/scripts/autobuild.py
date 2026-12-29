#!/usr/bin/env python3
"""Lock, build places and work list for the scheduled runs that follow autobuild.md."""

import argparse
import fcntl
import json
import os
import re
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path

STALE_SECONDS = 8 * 60 * 60
DEFAULT_MAX_BUILDS = 3
BOARD_LIMIT = 5000
OWNER_FILE = "autobuild-run"
MINECRAFT_FILE = Path(__file__).resolve().parents[2] / "minecraft-modding" / "autobuild.md"


class AutobuildError(Exception):
    pass


def run(*command):
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode != 0:
        raise AutobuildError(f"{' '.join(command[:4])} failed: {result.stderr.strip()}")
    return result.stdout.strip()


def config_path():
    default = Path.home() / ".grabartley-plugins" / "config.json"
    return Path(os.environ.get("GRABARTLEY_PLUGINS_CONFIG") or default).expanduser()


def session_id():
    session = os.environ.get("CLAUDE_CODE_HOST_SESSION_ID")
    if not session:
        raise AutobuildError("CLAUDE_CODE_HOST_SESSION_ID is not set")
    return session


class Repo:
    def __init__(self, slug):
        try:
            self.config = json.loads(config_path().read_text())
        except (OSError, ValueError) as error:
            raise AutobuildError(f"cannot read {config_path()}: {error}")
        self.slug = slug
        self.settings = self.config.get("repos", {}).get(slug)
        if self.settings is None:
            raise AutobuildError(f"{slug} is not in {config_path()}")
        if not self.settings.get("board"):
            raise AutobuildError(f"{slug} has no board in {config_path()}")
        self.autobuild = self.settings.get("autobuild", {})
        dev_dir = self.config.get("github", {}).get("devDir", "~/dev")
        self.folder = Path(dev_dir).expanduser() / slug.split("/")[1]
        if not (self.folder / ".git").is_dir():
            raise AutobuildError(f"{self.folder} is not a main checkout")

    def max_builds(self):
        defaults = self.config.get("defaults", {}).get("autobuild", {})
        return defaults.get("maxBuilds", DEFAULT_MAX_BUILDS)


@contextmanager
def held_runs():
    """The runs that hold a lock, by repo. Saved on exit; the file lock makes each command atomic."""
    path = config_path().with_name("autobuild-runs.json")
    with open(path.with_suffix(".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            runs = json.loads(path.read_text()) if path.exists() else {}
        except ValueError as error:
            raise AutobuildError(f"cannot read {path}: {error}")
        yield runs
        saved = path.with_suffix(".tmp")
        saved.write_text(json.dumps(runs, indent=2))
        os.replace(saved, path)


def is_held(entry, dead):
    return entry["session"] not in dead and time.time() - entry["since"] < STALE_SECONDS


def held_line(entry):
    return f"HELD {entry['session']} {int((time.time() - entry['since']) / 60)}"


def start(repo, dead):
    session = session_id()
    with held_runs() as runs:
        entry = runs.get(repo.slug)
        if entry and entry["session"] != session and is_held(entry, dead):
            print(held_line(entry))
            return
        if not entry or entry["session"] != session:
            runs[repo.slug] = {"session": session, "since": time.time(), "building": False}
    print("LOCKED")
    print(f"FOLDER {repo.folder}")
    print(f"BRANCH {run('gh', 'repo', 'view', repo.slug, '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name')}")
    login = run("gh", "api", "user", "--jq", ".login")
    print(f"LOGIN {login}")
    if "minecraft" in repo.settings:
        print(f"READ {MINECRAFT_FILE}")
    memory = Path.home() / ".claude/projects" / re.sub(r"[^A-Za-z0-9]", "-", str(repo.folder)) / "memory/MEMORY.md"
    if memory.is_file():
        print(f"READ {memory}")
    for rule in repo.autobuild.get("rules", []):
        print(f"RULE {rule}")
    for line in stopped_work(repo):
        print(line)
    print_ready(repo, login)


def build(repo, dead):
    session = session_id()
    with held_runs() as runs:
        entry = runs.get(repo.slug)
        if not entry or entry["session"] != session:
            raise AutobuildError(f"this run does not hold the lock for {repo.slug}")
        others = [other for slug, other in runs.items() if slug != repo.slug and other["building"] and is_held(other, dead)]
        entry["building"] = len(others) < repo.max_builds()
        if entry["building"]:
            print("BUILD")
        else:
            print("FULL")
            for other in others:
                print(held_line(other))


def release(repo):
    session = session_id()
    with held_runs() as runs:
        entry = runs.get(repo.slug)
        if entry and entry["session"] == session:
            del runs[repo.slug]
            print("RELEASED")
        else:
            print("NOT YOURS")


def stopped_work(repo):
    session = session_id()
    records = (repo.folder / ".git" / "worktrees").glob(f"*/{OWNER_FILE}")
    for record in sorted(records, key=lambda path: (path.parent / "gitdir").stat().st_mtime):
        fields = record.read_text().split()
        worktree = Path((record.parent / "gitdir").read_text().strip()).parent
        if len(fields) == 2 and fields[0] != session and worktree.is_dir():
            yield f"STOPPED {fields[0]} {fields[1]} {worktree}"


def own(worktree, issues):
    if not re.fullmatch(r"\d+(,\d+)*", issues):
        raise AutobuildError(f"{issues} is not an issue number, or several with commas between them")
    git_dir = Path(run("git", "-C", worktree, "rev-parse", "--absolute-git-dir"))
    if git_dir.parent.name != "worktrees":
        raise AutobuildError(f"{worktree} is not a worktree")
    (git_dir / OWNER_FILE).write_text(f"{session_id()} {issues}\n")
    print("OWNED")


def print_ready(repo, login):
    board = repo.settings["board"]
    command = ("gh", "project", "item-list", str(board["number"]), "--owner", board["owner"])
    items = json.loads(run(*command, "--format", "json", "--limit", str(BOARD_LIMIT)))
    if items["totalCount"] > len(items["items"]):
        raise AutobuildError(f"the board has more than {BOARD_LIMIT} items, so some would be missed")
    allowed = {login, *repo.autobuild.get("artists", [])}
    for item in items["items"]:
        content = item["content"]
        if (
            item.get("status") == "Ready"
            and content["type"] == "Issue"
            and content["repository"] == repo.slug
            and set(item.get("assignees") or []) <= allowed
        ):
            print(f"READY {content['number']} [{','.join(item.get('labels') or [])}] {content['title']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("start", "build", "ready", "release"):
        command = commands.add_parser(name)
        command.add_argument("slug")
        if name in ("start", "build"):
            command.add_argument("--dead", action="append", default=[], metavar="SESSION")
    owner = commands.add_parser("own")
    owner.add_argument("worktree")
    owner.add_argument("issues")
    args = parser.parse_args()
    if args.command == "own":
        own(args.worktree, args.issues)
        return
    repo = Repo(args.slug)
    if args.command == "start":
        start(repo, args.dead)
    elif args.command == "build":
        build(repo, args.dead)
    elif args.command == "ready":
        print_ready(repo, run("gh", "api", "user", "--jq", ".login"))
    else:
        release(repo)


if __name__ == "__main__":
    try:
        main()
    except AutobuildError as error:
        sys.exit(f"ERROR {error}")
