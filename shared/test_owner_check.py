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
	"pr view") echo "$*" >> "$FAKE_WORK/views"; cat "$FAKE_WORK/pull.json" ;;
	"issue view") echo '{"title": "Lantern", "body": "TICKET BODY"}' ;;
	"api repos/me/mod/compare"*) echo "$FAKE_BASE" ;;
	"api repos/me/mod/contents/pr-7/shot.png?ref=images") echo blob ;;
	"api blob") echo aW1hZ2U= ;;
	*) exit 1 ;;
esac
"""
FAKE_JUDGE = """#!/bin/bash
name=$(basename "$0")
echo "$*" >> "$FAKE_WORK/$name.args"
cat > "$FAKE_WORK/$name.prompt"
echo run >> "$FAKE_WORK/$name.runs"
[[ -f "$FAKE_WORK/$name.json" ]] || { echo "usage limit" >&2; exit 1; }
while [[ $# -gt 0 ]]; do
	[[ "$1" == "-o" ]] && { cp "$FAKE_WORK/$name.json" "$2"; exit; }
	shift
done
cat "$FAKE_WORK/$name.json"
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
        for name, script in (("gh", FAKE_GH), ("codex", FAKE_JUDGE), ("claude", FAKE_JUDGE)):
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

    def runs(self, name="codex"):
        path = self.work / f"{name}.runs"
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

    def test_opus_judges_when_gpt_is_down(self):
        self.gpt_is_down()
        (self.work / "claude.json").write_text(json.dumps({"structured_output": verdict(BLOCKER)}))
        self.assertIn("judged by Opus", self.lock())

    def test_no_judge_means_no_merge(self):
        self.gpt_is_down()
        self.assertIn("could not run", self.lock())
        self.assertEqual(1, self.runs("claude"))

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
        commands = (
            "gh pr merge 7 --repo someone/else",
            "git push && gh pr ready 7 -R someone/else",
            "gh pr merge https://github.com/someone/else/pull/7",
            "gh api -X PUT repos/someone/else/pulls/7/merge",
        )
        for command in commands:
            with self.subTest(command):
                self.assertIsNone(self.lock(command))
        self.assertEqual(0, self.runs())

    def test_the_repo_comes_from_the_folder_when_the_command_names_none(self):
        self.git("remote", "set-url", "origin", "git@github.com:someone/else.git")
        self.assertIsNone(self.lock("gh pr merge 7"))
        self.assertEqual(0, self.runs())

    def test_every_way_of_writing_the_command_is_judged(self):
        commands = (
            "git status && gh pr merge 7 -R me/mod --squash",
            "echo start\ngh pr ready 7 -R me/mod | tail -1",
            "bash -e -c 'gh pr merge 7 -R me/mod'",
            "bash <<'EOF'\ngh pr merge 7 -R me/mod\nEOF",
            'echo "$(gh pr merge 7 -R me/mod)"',
            "out=`gh pr merge 7 -R me/mod`",
            "# don't squash\ngh pr merge 7 -R me/mod\n# it's done",
            "gh pr merge 7 -R me/mod # don't squash",
            "GH_REPO=me/mod gh pr merge 7",
            'cd "$SOMEWHERE" && gh pr merge 7 --repo me/mod',
            "gh pr merge 7 -R me/mod --subject 'fix: git push hook'",
            "GH_TOKEN=x /usr/local/bin/gh pr merge https://github.com/me/mod/pull/7 -b 'done'",
        )
        self.gpt_says(verdict(BLOCKER))
        for command in commands:
            with self.subTest(command):
                self.assertIn("Far too big.", self.lock(command))
        self.assertIn("--repo me/mod", (self.work / "views").read_text().splitlines()[-1])

    def test_other_commands_are_left_alone(self):
        commands = (
            "ls",
            "gh pr ready 7 --undo -R me/mod",
            "gh pr view 7",
            "# gh pr ready 7 comes later\nls",
            "git commit -m 'docs: how gh pr merge works'",
            "git commit -m 'docs: gh api -X PUT repos/me/mod/pulls/7/merge is refused'",
            "grep -rn 'gh api.*mergePullRequest' .",
            "gh api repos/me/mod/pulls/7/merge",
            "cat <<'EOF' > note\ngh pr merge 7\nEOF",
        )
        for command in commands:
            with self.subTest(command):
                self.assertIsNone(self.lock(command))
        self.assertEqual(0, self.runs())

    def test_commands_that_could_dodge_the_check_are_refused(self):
        commands = (
            "for n in 7 8; do gh pr merge $n -R me/mod; done",
            "gh pr merge 7 -R me/mod; gh pr merge 8 -R me/mod",
            "git push && gh pr merge 7 -R me/mod",
            "echo 7 | xargs gh pr merge -R me/mod",
            'gh pr merge 7 -R "$REPO"',
            'cd "$SOMEWHERE" && gh pr merge 7',
            "gh pr merge 7 --subject 'unclosed",
            "gh pr merge 7 -R me/mod --auto",
            "gh api -X PUT repos/me/mod/pulls/7/merge",
            "gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'",
        )
        for command in commands:
            with self.subTest(command):
                self.assertIsNotNone(self.lock(command))
        self.assertEqual(0, self.runs())

    def test_a_check_that_runs_out_of_time_is_refused(self):
        with mock.patch.object(owner_check, "CHECK_SECONDS", -1000):
            self.assertIn("took too long", self.lock())

    def test_a_plan_is_judged_against_its_ticket(self):
        self.gpt_says(verdict(BLOCKER))
        output = io.StringIO()
        with mock.patch("sys.stdin", io.StringIO("THE PLAN")), contextlib.redirect_stdout(output):
            owner_check.check_plan("me/mod", "3")
        self.assertIn("Owner check: FAIL (judged by GPT)", output.getvalue())
        self.assertIn("Delete it.", output.getvalue())
        for expected in ("THE PLAN", "TICKET BODY"):
            self.assertIn(expected, self.prompt())


if __name__ == "__main__":
    unittest.main()
