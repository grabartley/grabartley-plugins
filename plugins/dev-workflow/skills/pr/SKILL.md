---
name: pr
description: Create a PR using a git worktree branched from latest main. Use for final validation, commit, push, and PR flow.
---

# PR

Use this skill for final validation, commit, push, and PR creation.
This skill is used directly by humans and also as a handoff step from the build skill.

## Config

Read per the `config` skill:
- `commands.format` / `commands.test` / `commands.compile`, defaults: `./gradlew spotlessApply`, `./gradlew test {tests}`, `./gradlew assemble testClasses`. In `commands.test`, `{tests}` stands for the selected tests in the form the runner takes them; for Gradle that is one `--tests <fully.qualified.ClassTest>` per class
- `javaVersion`, activate before running gradle (`jenv local <v>` or `sdk use java <v>-amzn`)
- `issueFlow.prTemplate`: when true, the PR body follows `.github/PULL_REQUEST_TEMPLATE.md` headings (for example `What` / `Why` / `How` / `Testing` / `Reference`), with the issue link under the final heading
- `repos.<slug>.minecraft.imagesBranch`, default `images`: `<imagesBranch>` below, the orphan branch that holds screenshots, in any kind of repo
- `<slug>` below means the current repo, resolved as in the `config` skill, and `<main>` its default branch

## Local Checks

Hard rule: never run a full test suite locally. CI runs every test on every push. Locally, run only these, in order:

1. `commands.format`.
2. `commands.test`, with `{tests}` set to the tests this branch adds or changes plus the tests of every class it changes. Skip it when the branch touches neither tests nor tested code.
3. `commands.compile`, which compiles every source set and runs no tests.

Suites that cannot run a subset, such as Fabric game tests, run in CI only. When CI fails, rerun only the failing tests locally while fixing them. Run a full suite locally only when the user asks for it.

## Workflow

1. Run the `worktree` skill first to create and enter a fresh worktree.
2. Stage: `git add <files>`
3. Run the local checks above.
4. Commit: `git commit -m "<type>: <short lowercase descriptive present tense message>"`
	- Types: feat, fix, refactor, test, docs, chore
5. Push: `git push origin <branch-name>`
6. Create PR with a body file to preserve markdown formatting and avoid shell interpolation issues:
	- Write body markdown to a temp file (example: `.claude/tmp/pr-body.md`) and include real newlines.
	- Create PR: `gh pr create --repo <slug> --base <main> --head <branch-name> --title "<title>" --body-file .claude/tmp/pr-body.md`
	- Add `--draft` when the `build` skill is driving this flow, its review gate marks the PR ready later.
	- If updating an existing PR body, use: `gh pr edit <pr-number> --repo <slug> --body-file .claude/tmp/pr-body.md`
	- Title: `<type>: <description>` (same style as commit message)
	- Body: lead with concise prose describing the FINAL STATE of the branch as it differs from `main`. Write in present tense as if the change has already landed. Group related behaviour into a few tight paragraphs. Reference specific files inline only when the path is essential context; otherwise leave file enumeration to the diff.
	- Prose is the backbone of the description, but structured elements like tables are encouraged when they explain a complex part of the change more clearly than a paragraph would. Reach for a table to lay out things like a status-transition matrix, config option to behaviour mappings, before-and-after behaviour for several cases, or option-to-default pairs. Keep the prose carrying the narrative and let the table clarify one dense piece.
	- The goal of the next rule is to describe what the merged code does under `main`, not what changed between revisions on this branch. Treat it as a tone test, not a literal word blocklist: these verbs are fine in genuine present-tense final-state copy (for example "the controller recalculates its path on owner movement"). Only rewrite when a sentence describes the journey instead of the destination.
	- Journey phrasing to avoid when it describes how the branch evolved rather than the final state: "no longer", "now does", "restored", "refreshed", "renamed from", "previously", "fixed", "updated", "moved from X to Y", "added a", "the bug where". If a sentence describes how the branch differs from an earlier point on the same branch instead of describing what the merged code does, rewrite or delete it. Anything you addressed mid-development that has no observable effect vs `main` does not belong in the body.
	- Never enumerate file changes, classes being added, or method renames, in prose, lists, or tables. Reviewers see that in the Files Changed tab already. Tables are for explaining behaviour and concepts, not for cataloguing the diff.
	- Never include automated-test breakdowns ("X tests pass", "Y new tests added"). CI runs the suite. At most, one sentence on the *kinds* of tests added (unit tests for a controller, etc.) when that's actually useful context.
	- Keep it concise. Do not waffle. If a paragraph can be cut without losing reviewer-relevant signal, cut it.
	- Attach screenshots whenever the change has a visible surface (UI, screen layout, in-game rendering, overlay, config panel). Capture the state where the change is visible, publish it as in Screenshots below, and embed it next to the paragraph it illustrates. The owner check cannot open images uploaded on the GitHub page. Skip screenshots only when the change has no rendered output.
	- Wrap class names, commands, and identifiers in backticks inside the markdown file, not inline shell args.
	- Always include a closing reference like `Closes #<issue-number>` so the PR Development section is linked to the issue being worked on.
7. Once the PR is merged, always delete the worktree and its local branch: `git worktree remove ./.claude/worktrees/<prefix>-<branch-name>`, then `git branch -D <branch-name>`. Use `--force` on the remove only when `git status` in the worktree shows no tracked changes and the leftovers are untracked copies such as a dev `run/` directory.

## Screenshots

GitHub's `user-attachments` uploads are not available via `gh`, so the evidence lives on the
dedicated orphan `<imagesBranch>` branch, stored by PR number. NEVER commit screenshots to the PR
branch or main; binary evidence must not enter main's history.

NEVER force-push or delete the `<imagesBranch>` branch: every PR description across the repo
hot-links its evidence from this branch, so rewriting its history breaks images on every past PR at
once. Always add on top with normal commits; to replace a PR's evidence, overwrite the
files in its `pr-<number>/` directory in a new commit, which only ever affects that one PR.

1. Downscale the keeper screenshots: `sips -Z 1000 <screenshots> --out <staging-dir>/`
2. Check out the `<imagesBranch>` branch in a temporary worktree
   (`git worktree add <tmp-path> <imagesBranch>`; if the branch does not exist yet, create it
   orphan with `git worktree add --orphan -b <imagesBranch> <tmp-path>`), copy the screenshots
   into `pr-<number>/`, commit with `--no-verify` (any gradle-based pre-commit hook cannot run on
   the codeless orphan branch), push `origin <imagesBranch>`, then `git worktree remove` the temp
   path.
3. Embed them in the PR body next to the paragraph each illustrates, then
   `gh pr edit <num> --body-file ...`. **Which URL form depends on whether the repo is public**:

   | Repo | Embed as |
   |---|---|
   | Public | `https://raw.githubusercontent.com/<slug>/<imagesBranch>/pr-<number>/<name>.png` |
   | Private | `https://github.com/<slug>/blob/<imagesBranch>/pr-<number>/<name>.png?raw=true` |

   GitHub renders both hosts' URLs verbatim rather than through its Camo proxy, so the viewer's
   own browser credentials decide whether the image loads. `raw.githubusercontent.com` never
   receives a github.com session cookie, so on a private repo it 404s and every image in the body
   is broken. The `blob/...?raw=true` form is on github.com, so the session authenticates and
   GitHub redirects to the signed asset. That form keeps working unchanged once the repo goes
   public, so prefer it whenever there is any doubt.

   **`?raw=true` is not optional and is the single most common way this breaks.** Strip it and
   the URL is a GitHub *page* rather than image bytes, so the body renders a broken image on a
   public repo and a private one alike. The suffix goes on every `src`, including inside `<img>`
   tags and table cells.

   Note that a token-authenticated `curl` is NOT a valid test of either form, because the two
   hosts accept different credentials: `raw.githubusercontent.com` accepts a bearer token but not
   a cookie, and the `blob` endpoint accepts a cookie but not a token, so each will appear broken
   when probed the wrong way. Both also 404 unauthenticated on a private repo, so a red `curl`
   proves nothing either way.
4. **Verify the body that shipped, never a sample URL.** Checking one hand-written URL through
   `gh api /markdown` proves only that the form is sound; it says nothing about what the generated
   body actually contains, and a body built from a base string that omits the suffix passes that
   check while every image is broken. Read the live PR back and assert on it:

   ```bash
   # every src must carry ?raw=true, so this must print 0
   gh pr view <number> --repo <slug> --json body --jq .body \
     | grep -oE 'src="[^"]+"' | grep -vc 'raw=true'

   # every referenced file must exist on the images branch, so this must print nothing
   gh pr view <number> --repo <slug> --json body --jq .body \
     | grep -oE 'pr-<number>/[^"?]+\.png' | sort -u > /tmp/referenced.txt
   git ls-tree -r origin/<imagesBranch> --name-only | grep '^pr-<number>/' | sort > /tmp/present.txt
   comm -23 /tmp/referenced.txt /tmp/present.txt
   ```

   Those two commands are the only proof that matters: the first catches a dropped suffix, the
   second catches a typo or a file that never pushed. Run them after every `gh pr edit`, including
   edits that only touch prose.

   The embed syntax is never the culprit, so do not go looking there. `![](url)`, a bare
   `<img src>`, and an `<img>` inside a table cell all emit an identical `src` through GitHub's
   renderer; confirm with `gh api -X POST /markdown -f mode=gfm -f context=<slug> -f text='...'`
   if in doubt.
5. If a later run replaces the screenshots, overwrite the same file names in `pr-<number>/` and
   push again; the URLs track the images branch head, so the body only needs editing when the
   prose changes.
6. Use `<img src="...?raw=true" width="420">` rather than markdown image syntax when placing
   several shots side by side in a table, which is how a multi-client run is best read: one column
   per participant, one row per phase. Generating those tags from a loop or a format string is
   exactly where the `?raw=true` suffix gets dropped, so put it in the template itself rather than
   appending it per call site.

## Conventions

- Always branch from latest `main`, never from other branches
- Use a fresh worktree per PR, don't reuse worktrees across branches
- Branch names: kebab-case (e.g. `fix-mob-collision`, `add-voice-cache`)
- Commit messages: `<type>: <lowercase description>`, no period at end
- Types: feat, fix, refactor, test, docs, chore
- PR descriptions: prose-led, present-tense description of the final state vs `main`. Tables and other structured elements are encouraged for explaining complex parts more clearly than prose alone. No journey language. Never enumerate file changes in any form. No automated-test pass-counts. Cut anything that doesn't help the reviewer.
- PR titles and descriptions must be written as public-facing text when the repo is public
- The local checks must pass before every commit; the full suite runs in CI
- Run the format command before staging so CI formatting checks stay green
- No emoji in commit messages or PR titles
- No AI attribution of any kind: no Co-Authored-By trailers, no session links, no "generated with" lines, in commits or PR bodies

## Related Skills

- `worktree`, used first for fresh branch and isolated directory setup
- `config`, for how repo settings are resolved

## Build Skill Integration

- When invoked from build, create the PR as a draft. Build's review gate runs `pr-local-review` in an Opus subagent, addresses the findings, runs automated QA, and only then marks the PR ready with `gh pr ready`.
- If invoked after build work, confirm the linked issue is in `QA testing` before final handoff.
- Once the PR is merged, move the linked issue to `Done`. The merge is the QA sign-off.
