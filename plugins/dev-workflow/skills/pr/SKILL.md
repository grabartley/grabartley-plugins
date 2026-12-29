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
	- Attach screenshots whenever the change has a visible surface (UI, screen layout, in-game rendering, overlay, config panel). Capture the relevant state where the change is visible and either drag the file into the GitHub PR description after creation or upload it through the GitHub web UI; reference the resulting `user-attachments` URL in the body next to the paragraph it illustrates. Skip screenshots only when the change has no rendered output.
	- Wrap class names, commands, and identifiers in backticks inside the markdown file, not inline shell args.
	- Always include a closing reference like `Closes #<issue-number>` so the PR Development section is linked to the issue being worked on.
7. Once the PR is merged, always delete the worktree and its local branch: `git worktree remove ./.claude/worktrees/<prefix>-<branch-name>`, then `git branch -D <branch-name>`. Use `--force` on the remove only when `git status` in the worktree shows no tracked changes and the leftovers are untracked copies such as a dev `run/` directory.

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
