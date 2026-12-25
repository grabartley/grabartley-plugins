#!/usr/bin/env python3
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "plugins/dev-workflow/scripts/autobuild.py"
FAKE_GH = """#!/bin/bash
case "$1 $2" in
	"repo view") echo trunk ;;
	"api user") echo me ;;
	"project item-list") cat "$FAKE_BOARD" ;;
	*) exit 1 ;;
esac
"""


def item(number, status="Ready", kind="Issue", repo="me/mod", **fields):
    return {"status": status, "content": {"type": kind, "number": number, "title": f"Issue {number}", "repository": repo}, **fields}


class AutobuildTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.work = Path(work.name).resolve()
        self.runs = self.work / "autobuild-runs.json"
        self.board = self.work / "board.json"
        self.set_board([])
        gh = self.work / "bin/gh"
        gh.parent.mkdir()
        gh.write_text(FAKE_GH)
        gh.chmod(0o755)
        board = {"number": 1, "owner": "me"}
        rules = ["Java only."]
        repos = {f"me/{name}": {"board": board} for name in ("site", "app", "tool")}
        repos["me/mod"] = {"board": board, "minecraft": {}, "autobuild": {"rules": rules, "artists": ["artist"]}}
        repos["me/no-board"] = {}
        config = {"github": {"devDir": str(self.work)}, "defaults": {"autobuild": {"maxBuilds": 2}}, "repos": repos}
        (self.work / "config.json").write_text(json.dumps(config))
        for slug in repos:
            self.git("init", "-q", self.work / slug.split("/")[1])

    def git(self, *args):
        subprocess.run(["git", "-c", "user.name=test", "-c", "user.email=test@example.com", *map(str, args)], check=True, capture_output=True)

    def set_board(self, items, total=None):
        self.board.write_text(json.dumps({"items": items, "totalCount": len(items) if total is None else total}))

    def process(self, session, *args):
        env = {
            **os.environ,
            "HOME": str(self.work),
            "PATH": f"{self.work / 'bin'}:{os.environ['PATH']}",
            "GRABARTLEY_PLUGINS_CONFIG": str(self.work / "config.json"),
            "CLAUDE_CODE_HOST_SESSION_ID": session,
            "FAKE_BOARD": str(self.board),
        }
        return subprocess.Popen([sys.executable, SCRIPT, *map(str, args)], env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    def autobuild(self, session, *args):
        out, error = self.process(session, *args).communicate()
        self.assertEqual("", error)
        return out.splitlines()

    def error(self, session, *args):
        process = self.process(session, *args)
        _, error = process.communicate()
        self.assertNotEqual(0, process.returncode)
        self.assertTrue(error.startswith("ERROR "), error)
        return error

    def age(self, slug, hours):
        runs = json.loads(self.runs.read_text())
        runs[slug]["since"] = time.time() - hours * 3600
        self.runs.write_text(json.dumps(runs))

    def worktree(self, name):
        repo = self.work / "mod"
        if not (repo / ".git/worktrees").exists():
            self.git("-C", repo, "commit", "-q", "--allow-empty", "-m", "start")
        path = self.work / name
        self.git("-C", repo, "worktree", "add", "-q", path)
        return path

    def test_start_prints_what_the_run_needs(self):
        self.assertEqual(
            [
                "LOCKED",
                f"FOLDER {self.work / 'mod'}",
                "BRANCH trunk",
                "LOGIN me",
                f"READ {ROOT / 'plugins/minecraft-modding/autobuild.md'}",
                "RULE Java only.",
            ],
            self.autobuild("a", "start", "me/mod"),
        )
        self.assertTrue((ROOT / "plugins/minecraft-modding/autobuild.md").is_file())

    def test_start_leaves_minecraft_rules_out_of_other_repos(self):
        self.assertFalse([line for line in self.autobuild("a", "start", "me/site") if line.startswith(("READ ", "RULE "))])

    def test_only_one_run_holds_a_repo(self):
        self.autobuild("a", "start", "me/mod")
        self.assertEqual(["HELD a 0"], self.autobuild("b", "start", "me/mod"))
        self.assertIn("LOCKED", self.autobuild("a", "start", "me/mod"))
        self.assertIn("LOCKED", self.autobuild("b", "start", "me/site"))

    def test_only_one_of_many_runs_started_together_gets_the_lock(self):
        processes = [self.process(f"run-{number}", "start", "me/mod") for number in range(8)]
        outputs = [process.communicate()[0] for process in processes]
        self.assertEqual(1, sum(output.startswith("LOCKED") for output in outputs))
        self.assertEqual(7, sum(output.startswith("HELD") for output in outputs))

    def test_lock_of_a_dead_run_is_taken_over(self):
        self.autobuild("a", "start", "me/mod")
        self.assertEqual(["HELD a 0"], self.autobuild("b", "start", "me/mod", "--dead", "someone-else"))
        self.assertIn("LOCKED", self.autobuild("b", "start", "me/mod", "--dead", "a"))
        self.assertEqual(["NOT YOURS"], self.autobuild("a", "release", "me/mod"))
        self.assertEqual(["HELD b 0"], self.autobuild("c", "start", "me/mod"))

    def test_lock_lasts_eight_hours(self):
        self.autobuild("a", "start", "me/mod")
        self.age("me/mod", 7.5)
        self.assertEqual(["HELD a 450"], self.autobuild("b", "start", "me/mod"))
        self.age("me/mod", 8.1)
        self.assertIn("LOCKED", self.autobuild("b", "start", "me/mod"))

    def test_release_frees_the_repo(self):
        self.autobuild("a", "start", "me/mod")
        self.assertEqual(["RELEASED"], self.autobuild("a", "release", "me/mod"))
        self.assertIn("LOCKED", self.autobuild("b", "start", "me/mod"))

    def test_build_places_are_limited_across_repos(self):
        for session, slug in (("a", "me/mod"), ("b", "me/site"), ("c", "me/app"), ("d", "me/tool")):
            self.autobuild(session, "start", slug)
        self.assertEqual(["BUILD"], self.autobuild("a", "build", "me/mod"))
        self.assertEqual(["BUILD"], self.autobuild("b", "build", "me/site"))
        self.assertEqual(["BUILD"], self.autobuild("a", "build", "me/mod"))
        self.assertEqual(["FULL", "HELD a 0", "HELD b 0"], self.autobuild("c", "build", "me/app"))
        self.assertEqual(["BUILD"], self.autobuild("c", "build", "me/app", "--dead", "a"))
        self.autobuild("b", "release", "me/site")
        self.autobuild("a", "release", "me/mod")
        self.assertEqual(["BUILD"], self.autobuild("d", "build", "me/tool"))

    def test_build_needs_the_lock(self):
        self.assertIn("does not hold the lock", self.error("a", "build", "me/mod"))

    def test_ready_lists_only_issues_the_run_may_pick(self):
        self.set_board([
            item(1, labels=["bug", "art"]),
            item(2, assignees=["me"]),
            item(3, assignees=["artist"]),
            item(4, assignees=["stranger"]),
            item(5, assignees=["me", "stranger"]),
            item(6, status="Backlog"),
            item(7, kind="PullRequest"),
            item(8, repo="me/site"),
            {"status": "Ready", "content": {"type": "DraftIssue", "title": "Draft"}},
        ])
        self.assertEqual(
            ["READY 1 [bug,art] Issue 1", "READY 2 [] Issue 2", "READY 3 [] Issue 3"],
            self.autobuild("a", "ready", "me/mod"),
        )

    def test_ready_fails_when_the_board_is_cut_short(self):
        self.set_board([item(1)], total=2)
        self.assertIn("would be missed", self.error("a", "ready", "me/mod"))

    def test_stopped_work_lists_worktrees_of_other_runs_oldest_first(self):
        first, second, mine, unowned = (self.worktree(name) for name in ("first", "second", "mine", "unowned"))
        for age, path in ((200, first), (100, second)):
            stamp = time.time() - age
            os.utime(self.work / "mod/.git/worktrees" / path.name / "gitdir", (stamp, stamp))
        self.assertEqual(["OWNED"], self.autobuild("b", "own", second, "12,13"))
        self.autobuild("a", "own", first, 11)
        self.autobuild("c", "own", mine, 14)
        stopped = [line for line in self.autobuild("c", "start", "me/mod") if line.startswith("STOPPED")]
        self.assertEqual([f"STOPPED a 11 {first}", f"STOPPED b 12,13 {second}"], stopped)

    def test_stopped_work_skips_broken_records_and_missing_folders(self):
        gone, empty, kept = (self.worktree(name) for name in ("gone", "empty", "kept"))
        for path in (gone, kept):
            self.autobuild("a", "own", path, 11)
        (self.work / "mod/.git/worktrees/empty/autobuild-run").write_text("")
        gone.rename(self.work / "moved-away")
        stopped = [line for line in self.autobuild("b", "start", "me/mod") if line.startswith("STOPPED")]
        self.assertEqual([f"STOPPED a 11 {kept}"], stopped)

    def test_start_points_at_the_project_memory(self):
        folder = "".join(letter if letter.isalnum() else "-" for letter in str(self.work / "mod"))
        memory = self.work / ".claude/projects" / folder / "memory/MEMORY.md"
        self.assertNotIn(f"READ {memory}", self.autobuild("a", "start", "me/mod"))
        memory.parent.mkdir(parents=True)
        memory.write_text("notes")
        self.assertIn(f"READ {memory}", self.autobuild("a", "start", "me/mod"))

    def test_own_refuses_a_bad_issue_number(self):
        self.assertIn("not an issue number", self.error("a", "own", self.worktree("tree"), "12 13"))

    def test_own_refuses_a_main_checkout(self):
        self.assertIn("is not a worktree", self.error("a", "own", self.work / "mod", 1))

    def test_a_repo_that_is_not_set_up_is_refused(self):
        self.assertIn("has no board", self.error("a", "start", "me/no-board"))
        self.assertIn("is not in", self.error("a", "start", "me/unlisted"))


if __name__ == "__main__":
    unittest.main()
