#!/usr/bin/env python3
"""Judges a plan or a pull request the way the owner would, following owner-check.md."""

import argparse
import base64
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

OWNER_RULES = Path.home() / ".claude/CLAUDE.md"
BRIEF = Path(__file__).resolve().parents[1] / "owner-check.md"
CHATGPT_CODEX = Path("/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex")
GPT_MODEL = "gpt-6.3-astra"
JUDGE_SECONDS = 240
MAX_FAILS = 2
MAX_IMAGES = 16
MAX_DIFF_CHARS = 150_000
MAX_WORDS_CHARS = 12_000
SENSE = ("who_hits_this", "simplest_answer", "cause_or_symptom", "already_exists", "dropped_or_deferred")
LOOKS = ("what_a_user_sees",)
BLOCKER = ("question", "problem", "proof", "instead")
AI_MARKS = re.compile(r"claude\.ai/code/session|Generated with \[?Claude|Co-Authored-By: Claude", re.I)
API_MERGE = re.compile(r"pulls/\d+/merge\b|mergePullRequest|markPullRequestReadyForReview|enablePullRequestAutoMerge")
VALUE_FLAGS = {"-b", "--body", "-F", "--body-file", "-t", "--subject", "-A", "--author-email", "--match-head-commit"}
SEPARATORS = ";&|()\n"


class CheckError(Exception):
    pass


def run(*command, **options):
    result = subprocess.run([str(part) for part in command], capture_output=True, text=True, **options)
    if result.returncode != 0:
        raise CheckError(f"{' '.join(map(str, command[:4]))} failed: {(result.stderr.strip() or result.stdout.strip())[-500:]}")
    return result.stdout


def object_schema(properties):
    return {"type": "object", "additionalProperties": False, "required": list(properties), "properties": properties}


def verdict_schema(questions):
    text = {"type": "string"}
    blocker = {name: text for name in BLOCKER}
    blocker["question"] = {"type": "string", "enum": list(questions)}
    blockers = {"type": "array", "maxItems": 3, "items": object_schema(blocker)}
    verdict = {"type": "string", "enum": ["pass", "fail"]}
    return object_schema({**{name: text for name in questions}, "blockers": blockers, "verdict": verdict})


def config_path():
    default = Path.home() / ".grabartley-plugins" / "config.json"
    return Path(os.environ.get("GRABARTLEY_PLUGINS_CONFIG") or default).expanduser()


class Projects:
    def __init__(self):
        try:
            config = json.loads(config_path().read_text())
        except FileNotFoundError:
            config = {}
        except ValueError as error:
            raise CheckError(f"cannot read {config_path()}: {error}")
        self.slugs = list(config.get("repos", {}))
        self.dev_dir = Path(config.get("github", {}).get("devDir", "~/dev")).expanduser()

    def folder(self, slug):
        return self.dev_dir / slug.split("/")[1]

    def others(self, slug):
        return [self.folder(other) for other in self.slugs if other != slug and self.folder(other).is_dir()]


class OwnerWords:
    """What the owner typed in a session, straight from its transcript."""

    def __init__(self, transcript):
        self.messages = []
        if transcript and Path(transcript).is_file():
            with open(transcript, errors="ignore") as lines:
                for line in lines:
                    if '"kind":"human"' in line:
                        self.read(json.loads(line))

    def read(self, entry):
        queued = entry.get("attachment") or {}
        message = queued if queued.get("type") == "queued_command" else entry
        if (message.get("origin") or {}).get("kind") != "human":
            return
        content = message.get("prompt") or (entry.get("message") or {}).get("content") or ""
        if isinstance(content, list):
            content = "\n".join(part.get("text", "") for part in content if part.get("type") == "text")
        text = re.sub(r"<system-reminder.*?</system-reminder>", "", content, flags=re.S).strip()
        if text:
            self.messages.append((entry.get("timestamp", ""), text))

    def last_time(self):
        return max((sent for sent, _ in self.messages), default="")

    def text(self):
        return "\n---\n".join(text for _, text in self.messages)[-MAX_WORDS_CHARS:] or "None. Go by the ticket."


def session_transcript():
    session = os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    return next((Path.home() / ".claude/projects").glob(f"*/{session}.jsonl"), None) if session else None


def ask_gpt(prompt, questions, folder, images, work):
    codex = CHATGPT_CODEX if CHATGPT_CODEX.is_file() else shutil.which("codex")
    if not codex:
        raise CheckError("Codex is not installed")
    schema, answer = work / f"{questions[0]}-schema.json", work / f"{questions[0]}-answer.json"
    schema.write_text(json.dumps(verdict_schema(questions)))
    command = [codex, "exec", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check", "-s", "read-only"]
    command += ["-m", GPT_MODEL, "-c", "model_reasoning_effort=medium", "-c", "approval_policy=never"]
    command += ["-C", folder, "--output-schema", schema, "-o", answer]
    for image in images:
        command += ["-i", image]
    run(*command, "-", input=prompt, timeout=JUDGE_SECONDS)
    return json.loads(answer.read_text())


def ask_opus(prompt, questions, folder, images, work):
    if images:
        prompt += "\n\n## Images to open\n" + "\n".join(map(str, images))
    command = ["claude", "-p", "--safe-mode", "--model", "opus", "--no-session-persistence", "--output-format", "json"]
    command += ["--tools", "Read,Grep,Glob", "--allowedTools", "Read,Grep,Glob", "--permission-mode", "dontAsk"]
    command += ["--json-schema", json.dumps(verdict_schema(questions)), "--add-dir", work, Projects().dev_dir]
    env = {name: value for name, value in os.environ.items() if not name.startswith("CLAUDE")}
    return json.loads(run(*command, input=prompt, cwd=folder, env=env, timeout=JUDGE_SECONDS))["structured_output"]


def ask(prompt, questions, folder, images, work):
    problems = []
    for name, answer in (("GPT", ask_gpt), ("Opus, because GPT could not run", ask_opus)):
        try:
            return {**answer(prompt, questions, folder, images, work), "judge": name}
        except (CheckError, OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
            problems.append(f"{name}: {error}")
    raise CheckError("no judge could run. " + " ".join(problems))


def judge(slug, projects, sections, folder, work, shown="", images=()):
    """Asks about sense, and about looks when there are images, at the same time."""
    rules = OWNER_RULES.read_text() if OWNER_RULES.is_file() else "None."
    others = "\n".join(map(str, projects.others(slug)))
    known = [("The owner's standing rules for all work", rules), ("The owner's other repos, read only", others), *sections]
    parts = [(SENSE, "Sense", known, ())]
    if images:
        parts.append((LOOKS, "Looks", [("Images, in order, and what the author says", shown)], images))
    with ThreadPoolExecutor() as pool:
        asked = [
            pool.submit(ask, build_prompt(part, material), questions, folder, pictures, work)
            for questions, part, material, pictures in parts
        ]
        return [answer.result() for answer in asked]


def build_prompt(part, material):
    brief = f"{BRIEF.read_text()}\n# Your part\n\nAnswer only the {part} section. Someone else has the other one.\n\n# Material"
    return "\n\n".join([brief, *(f"## {title}\n{text}" for title, text in material)])


def passed(answers):
    return all(answer["verdict"] == "pass" and not answer["blockers"] for answer in answers)


def report(answers):
    judges = ", ".join(dict.fromkeys(answer["judge"] for answer in answers))
    lines = [f"Owner check: {'PASS' if passed(answers) else 'FAIL'} (judged by {judges})"]
    for answer in answers:
        for blocker in answer["blockers"]:
            lines.append(f"- {blocker['question']}: {blocker['problem']} Proof: {blocker['proof']} Instead: {blocker['instead']}")
        if answer["verdict"] == "fail" and not answer["blockers"]:
            lines += [f"- {name}: {answer[name]}" for name in SENSE + LOOKS if name in answer]
    return "\n".join(lines)


class PullRequest:
    FIELDS = "number,url,title,body,headRefOid,baseRefName,closingIssuesReferences,commits"

    def __init__(self, selector, slug, folder):
        command = ["gh", "pr", "view", *([selector] if selector else []), *(["--repo", slug] if slug else [])]
        self.data = json.loads(run(*command, "--json", self.FIELDS, cwd=folder))
        self.slug = "/".join(self.data["url"].split("/")[3:5])
        self.number = self.data["number"]

    def state(self):
        parts = (self.data["headRefOid"], self.data["title"], self.data["body"])
        return hashlib.sha256("\n".join(parts).encode()).hexdigest()

    def has_ai_marks(self):
        commits = [f"{commit['messageHeadline']}\n{commit['messageBody']}" for commit in self.data["commits"]]
        return any(AI_MARKS.search(text) for text in (self.data["title"], self.data["body"], *commits))

    def tickets(self):
        texts = []
        for issue in self.data["closingIssuesReferences"]:
            ticket = json.loads(run("gh", "issue", "view", issue["url"], "--json", "title,body"))
            texts.append(f"{ticket['title']}\n{ticket['body']}")
        return "\n---\n".join(texts) or "None linked."

    def check_out(self, clone, work):
        """Copies the change out of the clone, so no checkout or branch is touched."""
        head = self.data["headRefOid"]
        run("git", "-C", clone, "fetch", "-q", "origin", f"refs/pull/{self.number}/head", self.data["baseRefName"])
        base = run("gh", "api", f"repos/{self.slug}/compare/{self.data['baseRefName']}...{head}", "--jq", ".merge_base_commit.sha").strip()
        folder, archive = work / "change", work / "change.tar"
        folder.mkdir()
        run("git", "-C", clone, "archive", "-o", archive, head)
        run("tar", "-xf", archive, "-C", folder)
        diff = run("git", "-C", clone, "diff", base, head, errors="replace")
        (work / "change.diff").write_text(diff)
        return folder, diff

    def images(self, work):
        """The first screenshots the description shows."""
        pattern = r"https://(?:github\.com/([^/\s]+/[^/\s]+)/(?:blob|raw)|raw\.githubusercontent\.com/([^/\s]+/[^/\s]+))/([^/\s]+)/([^\s?#)\"'>]+\.(?:png|jpe?g|webp))"
        saved = []
        for viewed, raw, ref, name in list(dict.fromkeys(re.findall(pattern, self.data["body"], re.I)))[:MAX_IMAGES]:
            path = work / f"image-{len(saved) + 1}-{Path(name).name}"
            blob = run("gh", "api", f"repos/{viewed or raw}/contents/{name}?ref={ref}", "--jq", ".git_url").strip()
            path.write_bytes(base64.b64decode(run("gh", "api", blob, "--jq", ".content")))
            saved.append(path)
        return saved


def judge_pull_request(pull, words, projects):
    clone = projects.folder(pull.slug)
    if not clone.is_dir():
        raise CheckError(f"{clone} is not cloned")
    with tempfile.TemporaryDirectory(prefix="owner-check-") as temporary:
        work = Path(temporary).resolve()
        folder, diff = pull.check_out(clone, work)
        images = pull.images(work)
        shown = "\n".join(f"Image {index}: {path.name}" for index, path in enumerate(images, 1))
        if len(diff) > MAX_DIFF_CHARS:
            diff = f"{diff[:MAX_DIFF_CHARS]}\n[Cut here. The rest is in {work / 'change.diff'}]"
        sections = [
            ("What the owner typed in this session. Some may be about other work", words.text()),
            ("Ticket", pull.tickets()),
            ("The author's description", f"{pull.data['title']}\n{pull.data['body']}"),
            ("Diff", diff),
        ]
        return judge(pull.slug, projects, sections, folder, work, f"{pull.data['title']}\n{pull.data['body']}\n\n{shown}", images)


class Record:
    """The last verdict on one pull request, and how many times it has failed since the owner last spoke."""

    def __init__(self, pull):
        name = f"{pull.slug.replace('/', '-')}-{pull.number}.json"
        self.path = config_path().with_name("owner-checks") / name
        self.data = json.loads(self.path.read_text()) if self.path.is_file() else {"fails": [], "state": "", "report": "", "passed": False}

    def fails_since(self, spoken):
        return [failed for failed in self.data["fails"] if failed > spoken]

    def save(self, state, answers):
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        fails = [] if passed(answers) else self.data["fails"] + [now]
        self.data = {"fails": fails, "state": state, "report": report(answers), "passed": passed(answers)}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, indent=2))


def blocked_reason(pull, transcript, projects):
    """Why this pull request may not go ahead, or None when the owner check passed."""
    if pull.has_ai_marks():
        return "The PR or a commit carries a session link or AI attribution. Remove it, then try again."
    record, words = Record(pull), OwnerWords(transcript)
    if record.data["state"] == pull.state() and record.data["passed"]:
        return None
    fails = record.fails_since(words.last_time())
    if len(fails) < MAX_FAILS and not (fails and record.data["state"] == pull.state()):
        record.save(pull.state(), judge_pull_request(pull, words, projects))
        if record.data["passed"]:
            return None
        fails = record.fails_since(words.last_time())
    if len(fails) >= MAX_FAILS:
        advice = "It failed twice, so stop here. Leave the PR a draft and tell the owner why in one line. Only the owner can overrule this, by merging it on GitHub."
    else:
        advice = "Fix the real problem, not the wording, then push and try again. One try is left."
    return f"{record.data['report']}\n{advice}"


def segments(command):
    """The simple commands in a shell command, with heredoc text left out."""
    command = re.sub(r"<<-?\s*(['\"]?)(\w+)\1([^\n]*)\n.*?\n\s*\2(?=\n|$)", r"\3", command, flags=re.S)
    command = command.replace("\\\n", " ")
    lexer = shlex.shlex(command, posix=True, punctuation_chars=SEPARATORS)
    lexer.whitespace, lexer.whitespace_split, lexer.commenters = " \t\r", True, ""
    current = []
    for token in lexer:
        if token and set(token) <= set(SEPARATORS):
            yield current
            current = []
        else:
            current.append(token)
    yield current


def nested_commands(tokens):
    for index, token in enumerate(tokens[:-1]):
        if Path(token).name in ("bash", "sh", "zsh") and re.fullmatch(r"-\w*c", tokens[index + 1]) and index + 2 < len(tokens):
            yield tokens[index + 2]
        elif token == "eval":
            yield " ".join(tokens[index + 1:])
    for token in tokens:
        yield from re.findall(r"\$\((.+)\)", token, re.S)


def gated_calls(command, folder):
    """Each `gh pr ready` or `gh pr merge` in a shell command, as (selector, slug, folder)."""
    for tokens in segments(command):
        for nested in nested_commands(tokens):
            yield from gated_calls(nested, folder)
        if tokens[:1] == ["cd"] and len(tokens) > 1:
            folder = str(Path(folder, os.path.expanduser(tokens[1])))
        start = next((index for index, token in enumerate(tokens) if Path(token).name == "gh"), None)
        if start is None:
            continue
        slug, plain, flags = None, [], set()
        rest = iter(tokens[start + 1:])
        for token in rest:
            if token in ("-R", "--repo"):
                slug = next(rest, None)
            elif token.startswith("--repo=") or (token.startswith("-R") and len(token) > 2):
                slug = token.split("=", 1)[1] if "=" in token else token[2:]
            elif token in VALUE_FLAGS:
                next(rest, None)
            elif token.startswith("-"):
                flags.add(token)
            elif not re.match(r"\d*[<>]", token):
                plain.append(token)
        if plain[:1] == ["pr"] and plain[1:2] in (["ready"], ["merge"]) and not flags & {"--undo", "--disable-auto", "--help", "-h"}:
            yield (plain[2] if len(plain) > 2 else None, slug, folder)


def lock(event):
    command = event.get("tool_input", {}).get("command", "")
    if "gh" not in command:
        return None
    if API_MERGE.search(command) and re.search(r"\bgh\s+api\b", command):
        return "Use `gh pr ready` or `gh pr merge`, so the owner check runs."
    if not re.search(r"\b(ready|merge)\b", command):
        return None
    try:
        calls = list(gated_calls(command, event["cwd"]))
    except ValueError:
        calls = [("$unreadable", None, event["cwd"])] if re.search(r"\bgh\s+pr\s+(ready|merge)\b", command) else []
    if not calls:
        return None
    if len(calls) > 1 or re.search(r"\bgit\b.*\bpush\b|\bgh\s+pr\s+edit\b", command) or any("$" in f"{call[0]}{call[1]}" for call in calls):
        return "Run `gh pr ready` or `gh pr merge` in a command of its own, for one PR, with the number and --repo written out."
    projects = Projects()
    pull = PullRequest(*calls[0])
    return blocked_reason(pull, event.get("transcript_path"), projects) if pull.slug in projects.slugs else None


def run_lock():
    try:
        reason = lock(json.load(sys.stdin))
    except Exception as error:
        reason = f"The owner check could not run, so this is refused: {error}"
    if reason:
        decision = {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": reason}
        print(json.dumps({"hookSpecificOutput": decision}))


def check_plan(slug, issue):
    ticket = json.loads(run("gh", "issue", "view", issue, "--repo", slug, "--json", "title,body"))
    projects, words = Projects(), OwnerWords(session_transcript())
    sections = [
        ("What the owner typed in this session. Some may be about other work", words.text()),
        ("Ticket", f"{ticket['title']}\n{ticket['body']}"),
        ("Plan", sys.stdin.read()),
    ]
    with tempfile.TemporaryDirectory(prefix="owner-check-") as temporary:
        print(report(judge(slug, projects, sections, projects.folder(slug), Path(temporary).resolve())))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("lock", help="hook: refuse gh pr ready and gh pr merge until the PR passes")
    plan = commands.add_parser("plan", help="judge the plan on standard input before any code is written")
    plan.add_argument("slug")
    plan.add_argument("issue")
    args = parser.parse_args()
    if args.command == "lock":
        run_lock()
    else:
        check_plan(args.slug, args.issue)


if __name__ == "__main__":
    try:
        main()
    except CheckError as error:
        sys.exit(f"ERROR {error}")
