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
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from plugin_tools import Config, ScriptError, config_path, run

OWNER_RULES = Path.home() / ".claude/CLAUDE.md"
BRIEF = Path(__file__).resolve().parents[1] / "owner-check.md"
CHATGPT_CODEX = Path("/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex")
GPT_MODEL = "gpt-6.3-astra"
STARTED = time.monotonic()
CHECK_SECONDS = 420
JUDGE_SECONDS = 240
MAX_FAILS = 2
ALONE = "Run `gh pr ready` or `gh pr merge` in a command of its own, for one PR, with the number and --repo written out."
MAX_DIFF_CHARS = 150_000
MAX_WORDS_CHARS = 40_000
SENSE = ("who_hits_this", "simplest_answer", "cause_or_symptom", "already_exists", "dropped_or_deferred")
LOOKS = ("what_a_user_sees",)
BLOCKER = ("question", "problem", "proof", "instead")
AI_MARKS = re.compile(r"claude\.ai/code/session|^\W*Generated with \[?Claude|^Co-Authored-By: Claude", re.I | re.M)
API_MERGE = re.compile(r"repos/([^/]+/[^/]+)/pulls/\d+/merge(?:\?|$)")
GRAPHQL_MERGE = re.compile(r"mergePullRequest|markPullRequestReadyForReview|enablePullRequestAutoMerge")
UPLOADED_IMAGE = re.compile(r"(?:!\[[^\]]*\]\(|<img[^>]+src=[\"'])https://github\.com/user-attachments/")
SHELLS = ("bash", "sh", "zsh")
VALUE_FLAGS = {"-b", "--body", "-F", "--body-file", "-t", "--subject", "-A", "--author-email", "--match-head-commit"}
SEPARATORS = ";&|()`\n"


def start(*command, seconds=CHECK_SECONDS, **options):
    return run(*command, deadline=min(STARTED + CHECK_SECONDS, time.monotonic() + seconds), **options)


def object_schema(properties):
    return {"type": "object", "additionalProperties": False, "required": list(properties), "properties": properties}


def verdict_schema(questions):
    text = {"type": "string"}
    blocker = {name: text for name in BLOCKER}
    blocker["question"] = {"type": "string", "enum": list(questions)}
    blockers = {"type": "array", "maxItems": 3, "items": object_schema(blocker)}
    verdict = {"type": "string", "enum": ["pass", "fail"]}
    return object_schema({**{name: text for name in questions}, "blockers": blockers, "verdict": verdict})


class OwnerWords:
    """What the owner typed in a session, straight from its transcript."""

    def __init__(self, transcript):
        self.messages = []
        if transcript and Path(transcript).is_file():
            with open(transcript, errors="ignore") as lines:
                for line in lines:
                    if '"kind":"human"' in line and line.endswith("\n"):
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
        return "\n---\n".join(text for _, text in self.messages) or "None. Go by the ticket."


def fit(text, limit, path):
    """Keeps the whole text in a file, and cuts the middle out of what goes in the prompt when it is too long."""
    path.write_text(text)
    if len(text) <= limit:
        return text
    return f"{text[:limit // 2]}\n[The middle is cut here. Read the whole text in {path}]\n{text[-limit // 2:]}"


def session_transcript():
    session = os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    return next((Path.home() / ".claude/config").glob(f"*/{session}.jsonl"), None) if session else None


def ask_gpt(prompt, questions, folder, images, work):
    codex = CHATGPT_CODEX if CHATGPT_CODEX.is_file() else shutil.which("codex")
    if not codex:
        raise ScriptError("Codex is not installed")
    schema, answer = work / f"{questions[0]}-schema.json", work / f"{questions[0]}-answer.json"
    schema.write_text(json.dumps(verdict_schema(questions)))
    command = [codex, "exec", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check", "-s", "read-only"]
    command += ["-m", GPT_MODEL, "-c", "model_reasoning_effort=medium", "-c", "approval_policy=never"]
    command += ["-C", folder, "--output-schema", schema, "-o", answer]
    for image in images:
        command += ["-i", image]
    start(*command, "-", input=prompt, seconds=JUDGE_SECONDS)
    return json.loads(answer.read_text())


def ask_opus(prompt, questions, folder, images, work):
    if images:
        prompt += "\n\n## Images to open\n" + "\n".join(map(str, images))
    command = ["claude", "-p", "--safe-mode", "--model", "opus", "--no-session-persistence", "--output-format", "json"]
    command += ["--tools", "Read,Grep,Glob", "--allowedTools", "Read,Grep,Glob", "--permission-mode", "dontAsk"]
    command += ["--json-schema", json.dumps(verdict_schema(questions)), "--add-dir", work, Config().dev_dir]
    env = {name: value for name, value in os.environ.items() if not name.startswith("CLAUDE")}
    return json.loads(start(*command, input=prompt, cwd=folder, env=env, seconds=JUDGE_SECONDS))["structured_output"]


def ask(prompt, questions, folder, images, work):
    problems = []
    for name, answer in (("GPT", ask_gpt), ("Opus, because GPT could not run", ask_opus)):
        try:
            verdict = answer(prompt, questions, folder, images, work)
            if not isinstance(verdict, dict):
                raise ScriptError("gave no verdict")
            return {**verdict, "judge": name}
        except (ScriptError, OSError, ValueError, KeyError) as error:
            problems.append(f"{name}: {error}")
    raise ScriptError("no judge could run. " + " ".join(problems))


def judge(slug, config, sections, folder, work, shown="", images=()):
    """Asks about sense, and about looks when there are images, at the same time."""
    rules = OWNER_RULES.read_text() if OWNER_RULES.is_file() else "None."
    others = "\n".join(map(str, (config.folder(other) for other in config.repos if other != slug and config.folder(other).is_dir())))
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
        command = ["gh", "pr", "view", *([selector] if selector else []), *(["--repo", slug] if selector else [])]
        self.data = json.loads(start(*command, "--json", self.FIELDS, cwd=folder))
        self.slug = slug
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
            ticket = json.loads(start("gh", "issue", "view", issue["url"], "--json", "title,body"))
            texts.append(f"{ticket['title']}\n{ticket['body']}")
        return "\n---\n".join(texts) or "None linked."

    def check_out(self, clone, work):
        """Copies the change out of the clone, so no checkout or branch is touched."""
        head = self.data["headRefOid"]
        start("git", "-C", clone, "fetch", "-q", "origin", f"refs/pull/{self.number}/head", self.data["baseRefName"])
        base = start("gh", "api", f"repos/{self.slug}/compare/{self.data['baseRefName']}...{head}", "--jq", ".merge_base_commit.sha").strip()
        folder, archive = work / "change", work / "change.tar"
        folder.mkdir()
        start("git", "-C", clone, "archive", "-o", archive, head)
        start("tar", "-xf", archive, "-C", folder)
        diff = start("git", "-C", clone, "diff", base, head, errors="replace")
        return folder, diff

    def images(self, work):
        """The screenshots the description shows."""
        if UPLOADED_IMAGE.search(self.data["body"]):
            raise ScriptError("it cannot open images uploaded on the GitHub page. Link them from a repo instead")
        pattern = r"https://(?:github\.com/([^/\s]+/[^/\s]+)/(?:blob|raw)|raw\.githubusercontent\.com/([^/\s]+/[^/\s]+))/([^/\s]+)/([^\s?#)\"'>]+\.(?:png|jpe?g|webp))"
        saved = []
        for viewed, raw, ref, name in list(dict.fromkeys(re.findall(pattern, self.data["body"], re.I))):
            path = work / f"image-{len(saved) + 1}-{Path(name).name}"
            blob = start("gh", "api", f"repos/{viewed or raw}/contents/{name}?ref={ref}", "--jq", ".git_url").strip()
            path.write_bytes(base64.b64decode(start("gh", "api", blob, "--jq", ".content")))
            saved.append(path)
        return saved


def judge_pull_request(pull, words, config, earlier=""):
    clone = config.folder(pull.slug)
    if not clone.is_dir():
        raise ScriptError(f"{clone} is not cloned")
    with tempfile.TemporaryDirectory(prefix="owner-check-") as temporary:
        work = Path(temporary).resolve()
        folder, diff = pull.check_out(clone, work)
        images = pull.images(work)
        shown = "\n".join(f"Image {index}: {path.name}" for index, path in enumerate(images, 1))
        sections = [
            ("What the owner typed in this session. Some may be about other work", fit(words.text(), MAX_WORDS_CHARS, work / "owner-words.txt")),
            ("Ticket", pull.tickets()),
            ("What the last check of this pull request said", earlier or "This is the first check."),
            ("The author's description", f"{pull.data['title']}\n{pull.data['body']}"),
            ("Diff", fit(diff, MAX_DIFF_CHARS, work / "change.diff")),
        ]
        return judge(pull.slug, config, sections, folder, work, f"{pull.data['title']}\n{pull.data['body']}\n\n{shown}", images)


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
        unfinished = self.path.with_suffix(".tmp")
        unfinished.write_text(json.dumps(self.data, indent=2))
        os.replace(unfinished, self.path)


def blocked_reason(pull, transcript, config):
    """Why this pull request may not go ahead, or None when the owner check passed."""
    if pull.has_ai_marks():
        return "The PR or a commit carries a session link or AI attribution. Remove it, then try again."
    record, words = Record(pull), OwnerWords(transcript)
    if record.data["state"] == pull.state() and record.data["passed"]:
        return None
    fails = record.fails_since(words.last_time())
    if len(fails) < MAX_FAILS and not (fails and record.data["state"] == pull.state()):
        record.save(pull.state(), judge_pull_request(pull, words, config, record.data["report"]))
        if record.data["passed"]:
            return None
        fails = record.fails_since(words.last_time())
    if len(fails) >= MAX_FAILS:
        advice = "It failed twice, so stop here. Leave the PR a draft and tell the owner why in one line. Only the owner can overrule this, by merging it on GitHub."
    else:
        advice = "Fix the real problem, not the wording, then push and try again. One try is left."
    return f"{record.data['report']}\n{advice}"


def without_comments(command):
    quoted = r"'[^']*'|\"(?:\\.|[^\"\\])*\"|\\."
    return re.sub(rf"({quoted})|(?<![^\s;&|()])#[^\n]*", lambda match: match[1] or "", command, flags=re.S)


def without_heredocs(command):
    """Leaves out heredoc text, except when a shell reads it as commands."""
    shells = re.compile(rf"(?:^|[\s;&|(])(?:{'|'.join(SHELLS)})\b[^\n;&|]*$")

    def replace(match):
        body = f"\n{match[4]}" if shells.search(command[:match.start()].rsplit("\n", 1)[-1]) else ""
        return match[3] + body

    return re.sub(r"<<-?\s*(['\"]?)(\w+)\1([^\n]*)\n(.*?)\n?[ \t]*\2(?=\n|$)", replace, command, flags=re.S)


def segments(command):
    """The simple commands in a shell command."""
    lexer = shlex.shlex(without_comments(without_heredocs(command)).replace("\\\n", " "), posix=True, punctuation_chars=SEPARATORS)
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
    names = [Path(token).name for token in tokens]
    for index, name in enumerate(names):
        if name in SHELLS:
            yield from (tokens[at + 1] for at in range(index + 1, len(tokens) - 1) if re.fullmatch(r"-\w*c", tokens[at]))
        elif name == "eval":
            yield " ".join(tokens[index + 1:])
    for token in tokens:
        yield from (inner or quoted for inner, quoted in re.findall(r"\$\((.+)\)|`([^`]+)`", token, re.S))


class GhCall:
    """One `gh` command: its plain words, its flags, the repo it names and the folder it runs in."""

    def __init__(self, before, after, folder, slug):
        self.piped = any(Path(token).name == "xargs" for token in before)
        self.folder, self.slug, self.words, self.flags, self.tokens = folder, slug, [], set(), after
        rest = iter(after)
        for token in rest:
            if token in ("-R", "--repo"):
                self.slug = next(rest, None)
            elif token.startswith("--repo=") or (token.startswith("-R") and len(token) > 2):
                self.slug = token.split("=", 1)[1] if "=" in token else token[2:]
            elif token in VALUE_FLAGS:
                next(rest, None)
            elif token.startswith("-"):
                self.flags.add(token)
            elif not re.match(r"\d*[<>]", token):
                self.words.append(token)
        self.selector = self.words[2] if len(self.words) > 2 else None
        url = re.match(r"https://github\.com/([^/]+/[^/]+)/pull/(\d+)", self.selector or "")
        if url:
            self.slug, self.selector = url[1], url[2]

    def is_gated(self):
        return self.words[:1] == ["pr"] and self.words[1:2] in (["ready"], ["merge"]) and not self.flags & {"--undo", "--disable-auto", "--help", "-h"}

    def is_api_merge(self, config):
        if self.words[:1] != ["api"]:
            return False
        if "graphql" in self.words:
            return any(GRAPHQL_MERGE.search(token) for token in self.tokens)
        endpoint = next(filter(None, map(API_MERGE.search, self.words)), None)
        return bool(endpoint) and endpoint[1] in config.repos and any("PUT" in token.upper() for token in self.tokens)

    def is_clear(self):
        named = f"{self.selector}{self.slug}" if self.slug else f"{self.selector}{self.folder}"
        return not self.piped and not set("$`") & set(named)

    def find_slug(self):
        """The repo it acts on, or None when that cannot be told without running it."""
        if self.slug or not self.is_clear():
            return None if set("$`") & set(self.slug or "$") else self.slug
        remote = start("git", "-C", self.folder, "remote", "get-url", "origin")
        return "/".join(re.split(r"[:/]", re.sub(r"(\.git)?/?$", "", remote))[-2:])


class ShellCommand:
    """Every `gh` call in a shell command, and whether it also changes a pull request."""

    def __init__(self, command, folder):
        self.calls, self.pushes = [], False
        self.read(command, folder)

    def read(self, command, folder):
        slug = None
        for tokens in segments(command):
            for nested in nested_commands(tokens):
                self.read(nested, folder)
            if tokens[:1] == ["cd"] and len(tokens) > 1:
                folder = str(Path(folder, os.path.expanduser(tokens[1])))
            slug = next((token[8:] for token in tokens if token.startswith("GH_REPO=")), slug)
            names = [Path(token).name for token in tokens]
            self.pushes |= names[:1] == ["git"] and "push" in tokens
            if "gh" in names:
                at = names.index("gh")
                call = GhCall(tokens[:at], tokens[at + 1:], folder, slug)
                self.calls.append(call)
                self.pushes |= call.words[:2] == ["pr", "edit"]


def lock(event):
    text = event.get("tool_input", {}).get("command", "")
    if "gh" not in text or not re.search(r"ready|merge", text, re.I):
        return None
    try:
        command = ShellCommand(text, event["cwd"])
    except ValueError:
        return ALONE if re.search(r"\bgh\b[^\n]*\bpr\s+(ready|merge)\b", text) else None
    config = Config()
    if any(call.is_api_merge(config) for call in command.calls):
        return "Use `gh pr ready` or `gh pr merge`, so the owner check runs."
    slugs = [(call, call.find_slug()) for call in command.calls if call.is_gated()]
    gated = [(call, slug) for call, slug in slugs if slug is None or slug in config.repos]
    if not gated:
        return None
    call, slug = gated[0]
    if len(gated) > 1 or command.pushes or slug is None or not call.is_clear():
        return ALONE
    if "--auto" in call.flags:
        return "Merge without --auto once CI is green. Commits pushed while it waits would never be checked."
    folder = event["cwd"] if call.selector else call.folder
    return blocked_reason(PullRequest(call.selector, slug, folder), event.get("transcript_path"), config)


def run_lock():
    try:
        reason = lock(json.load(sys.stdin))
    except Exception as error:
        reason = f"The owner check could not run, so this is refused: {error}"
    if reason:
        decision = {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": reason}
        print(json.dumps({"hookSpecificOutput": decision}))


def check_plan(slug, issue):
    ticket = json.loads(start("gh", "issue", "view", issue, "--repo", slug, "--json", "title,body"))
    config, words = Config(), OwnerWords(session_transcript())
    with tempfile.TemporaryDirectory(prefix="owner-check-") as temporary:
        work = Path(temporary).resolve()
        sections = [
            ("What the owner typed in this session. Some may be about other work", fit(words.text(), MAX_WORDS_CHARS, work / "owner-words.txt")),
            ("Ticket", f"{ticket['title']}\n{ticket['body']}"),
            ("Plan", sys.stdin.read()),
        ]
        print(report(judge(slug, config, sections, config.folder(slug), work)))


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
    except ScriptError as error:
        sys.exit(f"ERROR {error}")
