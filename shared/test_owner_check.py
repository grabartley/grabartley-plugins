#!/usr/bin/env python3
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "plugins/dev-workflow/scripts"))
import owner_check

FAKE_GH = """#!/bin/bash
case "$1 $2" in
	"pr view") cat "$FAKE_WORK/pull.json" ;;
	"issue view") echo '{"title": "Lantern", "body": "TICKET BODY"}' ;;
	"api repos/me/mod/compare"*) echo "$FAKE_BASE" ;;
	"api repos/me/mod/contents/pr-7/shot.png?ref=images") echo blob ;;
	"api blob") echo aW1hZ2U= ;;
	*) exit 1 ;;
esac
"""
FAKE_JUDGE = """#!/bin/bash
echo "$*" >> "$FAKE_WORK/codex.args"
cat > "$FAKE_WORK/codex.prompt"
echo run >> "$FAKE_WORK/codex.runs"
[[ -f "$FAKE_WORK/codex.json" ]] || { echo "usage limit" >&2; exit 1; }
while [[ $# -gt 0 ]]; do
	[[ "$1" == "-o" ]] && { cp "$FAKE_WORK/codex.json" "$2"; exit; }
	shift
done
"""
FAKE_SONNET = """#!/bin/bash
cat > /dev/null
cat "$FAKE_WORK/sonnet.json"
"""
BLOCKER = {"question": "simplest_answer", "problem": "Far too big.", "proof": "a.txt", "instead": "Delete it."}


def verdict(*blockers):
    answers = {name: "Looked." for name in owner_check.SENSE}
    return {**answers, "blockers": list(blockers), "verdict": "fail" if blockers else "pass"}


class OwnerCheckTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.work = Path(work.name).resolve()
        for name, script in (("gh", FAKE_GH), ("codex", FAKE_JUDGE), ("claude", FAKE_SONNET)):
            path = self.work / "bin" / name
            path.parent.mkdir(exist_ok=True)
            path.write_text(script)
            path.chmod(0o755)
        (self.work / "config.json").write_text(json.dumps({"github": {"devDir": str(self.work)}, "repos": {"me/mod": {}}}))
        self.transcript = self.work / "transcript.jsonl"
        self.transcript.write_text("")
        base = self.make_clone()
        env = {
            "PATH": f"{self.work / 'bin'}:{os.environ['PATH']}",
            "GRABARTLEY_PLUGINS_CONFIG": str(self.work / "config.json"),
            "FAKE_WORK": str(self.work),
            "FAKE_BASE": base,
        }
        for patch in (mock.patch.dict(os.environ, env), mock.patch.object(owner_check, "CHATGPT_CODEX", self.work / "missing")):
            patch.start()
            self.addCleanup(patch.stop)
        self.set_pull()
        self.gpt_says(verdict())

    def git(self, *args):
        command = ["git", "-C", self.work / "mod", "-c", "user.name=test", "-c", "user.email=test@example.com", *args]
        return subprocess.run(list(map(str, command)), check=True, capture_output=True, text=True).stdout.strip()

    def make_clone(self):
        subprocess.run(["git", "init", "-q", "-b", "main", str(self.work / "mod")], check=True)
        self.git("commit", "-q", "--allow-empty", "-m", "start")
        base = self.git("rev-parse", "HEAD")
        self.git("checkout", "-q", "-b", "change")
        (self.work / "mod/a.txt").write_text("ADDED LINE\n")
        self.git("add", "a.txt")
        self.git("commit", "-q", "-m", "change")
        self.head = self.git("rev-parse", "HEAD")
        self.git("update-ref", "refs/pull/7/head", self.head)
        self.git("checkout", "-q", "main")
        self.git("remote", "add", "origin", self.work / "mod")
        return base

    def set_pull(self, body="PULL BODY", commit="change"):
        pull = {
            "number": 7,
            "url": "https://github.com/me/mod/pull/7",
            "title": "feat: lantern",
            "body": body,
            "headRefOid": self.head,
            "baseRefName": "main",
            "closingIssuesReferences": [{"url": "https://github.com/me/mod/issues/3"}],
            "commits": [{"messageHeadline": commit, "messageBody": ""}],
        }
        (self.work / "pull.json").write_text(json.dumps(pull))

    def gpt_says(self, answer):
        (self.work / "codex.json").write_text(json.dumps(answer))

    def gpt_is_down(self):
        (self.work / "codex.json").unlink()

    def owner_types(self, text, sent):
        entry = {"type": "user", "origin": {"kind": "human"}, "timestamp": sent, "message": {"content": text}}
        with open(self.transcript, "a") as transcript:
            transcript.write(json.dumps(entry, separators=(",", ":")) + "\n")

    def runs(self):
        path = self.work / "codex.runs"
        return len(path.read_text().splitlines()) if path.exists() else 0

    def prompt(self):
        return (self.work / "codex.prompt").read_text()

    def lock(self, command="gh pr ready 7 --repo me/mod"):
        event = {"tool_input": {"command": command}, "cwd": str(self.work / "mod"), "transcript_path": str(self.transcript)}
        output = io.StringIO()
        with mock.patch("sys.stdin", io.StringIO(json.dumps(event))), contextlib.redirect_stdout(output):
            owner_check.run_lock()
        if not output.getvalue():
            return None
        decision = json.loads(output.getvalue())["hookSpecificOutput"]
        self.assertEqual("deny", decision["permissionDecision"])
        return decision["permissionDecisionReason"]

    def test_a_pass_lets_the_pull_request_through_and_is_not_judged_again(self):
        self.assertIsNone(self.lock())
        self.assertIsNone(self.lock("gh pr merge 7 --repo me/mod --squash"))
        self.assertEqual(1, self.runs())

    def test_a_changed_description_is_judged_again(self):
        self.lock()
        self.set_pull(body="ANOTHER BODY")
        self.lock()
        self.assertEqual(2, self.runs())

    def test_the_judge_sees_the_change_the_ticket_and_what_the_owner_typed(self):
        self.owner_types("OWNER WORDS", "2026-01-01T00:00:00Z")
        with open(self.transcript, "a") as transcript:
            transcript.write('{"type":"user","message":{"content":"AGENT WORDS"}}\n')
        self.lock()
        for expected in ("ADDED LINE", "TICKET BODY", "PULL BODY", "OWNER WORDS"):
            self.assertIn(expected, self.prompt())
        self.assertNotIn("AGENT WORDS", self.prompt())

    def test_a_long_session_keeps_its_first_and_last_words_and_the_rest_in_a_file(self):
        self.owner_types("FIRST WORDS", "2026-01-01T00:00:00Z")
        self.owner_types("x" * owner_check.MAX_WORDS_CHARS, "2026-01-01T00:01:00Z")
        self.owner_types("LAST WORDS", "2026-01-01T00:02:00Z")
        self.lock()
        for expected in ("FIRST WORDS", "LAST WORDS", "owner-words.txt"):
            self.assertIn(expected, self.prompt())

    def test_images_get_a_look_of_their_own(self):
        self.set_pull(body='<img src="https://github.com/me/mod/blob/images/pr-7/shot.png?raw=true" width="420">')
        self.lock()
        calls = (self.work / "codex.args").read_text().splitlines()
        self.assertEqual([0, 1], sorted(call.count("shot.png") for call in calls))

    def test_an_image_that_does_not_load_is_refused(self):
        self.set_pull(body="![shot](https://github.com/me/mod/blob/images/pr-7/gone.png?raw=true)")
        self.assertIn("could not run", self.lock())
        self.assertEqual(0, self.runs())

    def test_an_image_uploaded_on_the_page_is_refused(self):
        self.set_pull(body="![shot](https://github.com/user-attachments/assets/1)")
        self.assertIn("Link them from a repo", self.lock())

    def test_judging_leaves_the_clone_on_its_branch(self):
        self.lock()
        self.assertEqual("main", self.git("rev-parse", "--abbrev-ref", "HEAD"))
        self.assertEqual("", self.git("status", "--porcelain"))

    def test_a_blocker_refuses_and_an_unchanged_retry_is_not_judged_again(self):
        self.gpt_says(verdict(BLOCKER))
        reason = self.lock()
        for expected in ("Far too big.", "Delete it.", "One try is left"):
            self.assertIn(expected, reason)
        self.assertIn("Far too big.", self.lock())
        self.assertEqual(1, self.runs())

    def test_a_pass_that_lists_a_blocker_is_refused(self):
        self.gpt_says({**verdict(BLOCKER), "verdict": "pass"})
        self.assertIn("Far too big.", self.lock())

    def test_the_judge_is_told_what_it_said_last_time(self):
        self.gpt_says(verdict(BLOCKER))
        self.lock()
        self.assertNotIn("Far too big.", self.prompt())
        self.set_pull(body="SECOND TRY")
        self.lock()
        self.assertIn("Far too big.", self.prompt())

    def test_two_failures_stop_the_work_until_the_owner_speaks(self):
        self.gpt_says(verdict(BLOCKER))
        self.lock()
        self.set_pull(body="SECOND TRY")
        self.assertIn("It failed twice", self.lock())
        self.set_pull(body="THIRD TRY")
        self.gpt_says(verdict())
        self.assertIn("It failed twice", self.lock())
        self.assertEqual(2, self.runs())
        self.owner_types("Try again", "2999-01-01T00:00:00Z")
        self.assertIsNone(self.lock())

    def test_sonnet_judges_when_gpt_is_down(self):
        self.gpt_is_down()
        (self.work / "sonnet.json").write_text(json.dumps({"structured_output": verdict(BLOCKER)}))
        reason = self.lock()
        self.assertIn("judged by Sonnet", reason)
        self.assertIn("Far too big.", reason)

    def test_no_verdict_means_no_merge(self):
        self.gpt_is_down()
        self.assertIn("could not run", self.lock())

    def test_ai_marks_are_refused_without_a_judge(self):
        for fields in ({"body": "https://claude.ai/code/session_1"}, {"commit": "Co-Authored-By: Claude <a@b.c>"}):
            with self.subTest(fields):
                self.set_pull(**fields)
                self.assertIn("AI attribution", self.lock())
        self.assertEqual(0, self.runs())

    def test_a_description_that_only_talks_about_attribution_is_judged(self):
        self.set_pull(body="Refuses a commit that ends with `Co-Authored-By: Claude`.")
        self.assertIsNone(self.lock())

    def test_a_repo_outside_the_config_file_is_left_alone(self):
        self.assertIsNone(self.lock("gh pr merge 7 --repo someone/else"))
        self.assertEqual(0, self.runs())

    def test_a_merge_written_any_other_way_is_refused_with_the_form_to_use(self):
        commands = (
            "gh pr merge",
            "gh pr merge 7",
            "git push && gh pr merge 7 --repo me/mod",
            "gh pr merge 7 --repo me/mod; gh pr merge 8 --repo me/mod",
            "gh pr merge $n --repo me/mod",
            "# don't squash\ngh pr merge 7 --repo me/mod",
            "bash -c 'gh pr merge 7 --repo me/mod'",
            "echo 7 | xargs gh pr merge --repo me/mod",
            "GH_REPO=me/mod gh pr merge 7",
            "out=$(gh pr merge 7 --repo me/mod)",
            "gh api -X PUT repos/me/mod/pulls/7/merge",
            "gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'",
        )
        for command in commands:
            with self.subTest(command):
                self.assertIn("Run it alone", self.lock(command))
        self.assertEqual(0, self.runs())

    def test_merging_later_is_refused(self):
        self.assertIn("without --auto", self.lock("gh pr merge 7 --repo me/mod --auto"))

    def test_other_commands_are_left_alone(self):
        commands = (
            "ls",
            "gh pr view 7",
            "gh pr ready 7 --repo me/mod --undo",
            "gh api repos/me/mod/pulls/7/merge",
            "git commit -m 'docs: how gh pr merge works'",
            "grep -rn 'gh pr ready' .",
        )
        for command in commands:
            with self.subTest(command):
                self.assertIsNone(self.lock(command))
        self.assertEqual(0, self.runs())

    def test_a_check_that_runs_out_of_time_is_refused(self):
        with mock.patch.object(owner_check, "CHECK_SECONDS", -1000):
            self.assertIn("took too long", self.lock())

    def test_a_plan_is_judged_with_what_the_owner_typed_in_this_session(self):
        self.owner_types("OWNER WORDS", "2026-01-01T00:00:00Z")
        project = self.work / ".claude/projects/mod"
        project.mkdir(parents=True)
        self.transcript.rename(project / "session-1.jsonl")
        env = {"HOME": str(self.work), "CLAUDE_CODE_SESSION_ID": "session-1"}
        with mock.patch.dict(os.environ, env), mock.patch("sys.stdin", io.StringIO("THE PLAN")), contextlib.redirect_stdout(io.StringIO()):
            owner_check.check_plan("me/mod", "3")
        self.assertIn("OWNER WORDS", self.prompt())

    def test_a_plan_is_judged_against_its_ticket(self):
        self.gpt_says(verdict(BLOCKER))
        output = io.StringIO()
        with mock.patch("sys.stdin", io.StringIO("THE PLAN")), contextlib.redirect_stdout(output):
            owner_check.check_plan("me/mod", "3")
        self.assertIn("Owner check: FAIL", output.getvalue())
        self.assertIn("Delete it.", output.getvalue())
        for expected in ("THE PLAN", "TICKET BODY"):
            self.assertIn(expected, self.prompt())


if __name__ == "__main__":
    unittest.main()
