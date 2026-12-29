---
name: build
description: Build or implement a feature end to end, optionally from a GitHub issue. Use when asked to build, implement, or ship scoped work and keep project board status updated.
---

# Build

## Config

Read per the `config` skill. `<slug>` is the current repo and `<main>` its default branch:
- `repos.<slug>.board.statusOptions` for the status names used below. No board config means skip board moves and say so.
- The GitHub login of the developer running build, resolved with `gh api user --jq .login`. Never guess it and never reuse a login from an earlier session.
- `repos.<slug>.issueFlow.ciGreenBeforeQa`: when true, move to `QA testing` only after CI has completed green; when false, after CI is running.
- `commands.*` and `javaVersion` for validation runs.

## Critical Rules

1. Always tie build work to a GitHub issue.
2. Run the `worktree` skill first before any issue moves, coding, or validation.
3. Before claiming an issue, check that nobody is already working on it. Parallel sessions often run as the same GitHub login, so an assignee check alone cannot tell them apart. Stop and report, rather than starting, if any of these turn up:
	- an open or recently merged PR that references the issue: `gh pr list --repo <slug> --state all --search "<number>" --json number,title,state,headRefName`
	- a local worktree or branch, or a remote branch, that looks like it is for the same work: `git worktree list`, `git branch -a`
	- the issue already sitting in `In progress` or a later status on the board, or already closed
	If a check is unclear, for example a branch name that might or might not match, ask the user before starting.
4. Assign the issue to the developer running build before any status move, any code, and any validation. Run `gh issue edit <number> --repo <slug> --add-assignee <login>` with the login from `gh api user --jq .login`. If the issue is already assigned to someone else, stop and report it rather than reassigning it.
5. Verify the issue is still assigned to that developer immediately before every status change, with `gh issue view <number> --repo <slug> --json assignees`. If the assignment is gone, restore it and confirm it landed before making the status change. An issue never moves across the board while it is unassigned or assigned to someone else.
6. Keep issue project status in sync during execution.
7. Any new behavioral code change must include extensive unit tests in the same PR. Do not ship untested code. Docs-only or config-only changes (for example `README.md`, `.gitignore`, or workflow and skill files) are exempt.
8. Follow the coding standards injected at the start of the session. They decide how classes are split and how unit tests are named.
9. Check for domain plugins before coding. If the repo has the `minecraft-modding` plugin enabled and the change touches gametest code or entrypoints, invoke its `gametest` skill BEFORE writing code. If the change has a visible or interactive surface, its `scripted-qa` skill is a hard requirement before manual QA handoff, run at the point the review gate specifies. Reach for its `playtest` skill instead when the question is how the feature plays rather than whether one change works: before a release, when the surface can only be reached by progressing through the game, or when asked to explore rather than to prove. If the repo has the `runelite-dev` plugin enabled, respect its Java 11 main-source constraint (see its `run-tests` skill).
10. Run the `pr` skill as part of build after validation passes, opening the PR as a draft (`gh pr create --draft ...`).
11. The review gate below is mandatory. A draft PR never becomes ready for review while it has open blockers from that gate.
12. Automated QA runs only after the review gate is clear, so evidence is captured once against final code.
13. Move the issue to `QA testing` only after the PR is marked ready for review and the `ciGreenBeforeQa` condition is met. If CI fails, keep the issue in `In progress`, fix the failures on the same branch, and re-validate before transitioning.
14. After the PR is ready and the `QA testing` transition lands, always provide a detailed manual QA checklist to the developer. The checklist covers what automated validation could not; items already verified automatically are listed as pre-verified with a pointer to the evidence.
15. If PR code changes after the PR is opened, check whether the PR description still matches the current branch state, and update it if needed so it reflects the final state only.
16. Leave the issue in `QA testing` until the PR is merged. The merge is the QA sign-off: once it lands, verify the assignment, move the issue to `Done`, and delete the worktree and its local branch. Never leave either step to the developer. The work is not done until the CI run on `<main>` for the merge commit has completed green: watch it with `gh run list --repo <slug> --branch <main> --commit <merge-sha>` and `gh run watch`. If it fails, fix it on a new branch. If it runs well past its usual time, rule 20 applies: cancel it with `gh run cancel`, find out why, and fix that too.
17. Every code change must also update any docs it invalidates. Audit `README.md`, in-repo docs, and the linked issue body before committing; ship doc edits in the same PR as the code change. When the repo's plugin has a `readme` skill (Minecraft mods have one in minecraft-modding), every `README.md` edit follows it.
18. If QA finds issues after handoff, re-enter the build flow for the same issue: move it back to `In progress`, continue on the existing branch and PR, and pass back through the review gate before marking it ready again. Do not open a new issue for the same scope.
19. No pull request becomes ready for review while the branch still carries comments the standards do not allow. Where the standards ban comments outright, the review gate strips them, and the `strip-comments` skill's verification is what proves only comments went.
20. Never wait blindly on a long job: a local background command, a simulation or benchmark, a game client, or a CI run. Before you start waiting, find how long it usually takes from its last successful runs (logs, CI history, earlier reports), and say that number. While it runs, check it is healthy at least every few minutes: its output is still moving and its rate of progress is not falling. Once it passes twice its usual time, or its progress stalls or keeps slowing, stop it, kill every process it started, and find the root cause from its logs and code before running it again. Fix that cause properly, in its own PR if it lies outside this issue, and make the job fail loudly next time (a time limit, progress output) rather than run on silently. Report the overrun plainly in your next message: what ran, its usual time, how long it was left, and what you changed.

## Workflow

1. Run the `worktree` skill to create a fresh isolated branch worktree, then perform all implementation and validation work inside that worktree.
2. Capture scope from the request.
3. If an issue number or URL is provided, read it first with gh:
	- `gh issue view <number> --repo <slug>`
	- Extract acceptance criteria, constraints, and references.
4. If no issue is provided, run the `create-issue` skill to create one before coding. Use the created issue as the tracking artifact for all subsequent status moves.
5. Run the duplicate work check in Critical Rule 3. Stop and report if the issue is already being worked on.
6. Work out the plan, then have it checked before claiming the issue. Skip the check only for a one-line fix with one obvious answer:
	```bash
	python3 "${CLAUDE_PLUGIN_ROOT}/scripts/owner_check.py" plan <slug> <issue> <<'PLAN'
	<what you will change, where, and why it is the simplest proper answer>
	PLAN
	```
	It takes about a minute. On a fail, fix the plan itself, never just its wording, and check it again. If it fails twice, or the work is not worth doing, remove the worktree and its branch, leave the issue where it is, and report why.
7. Assign the issue to the developer who called build and confirm the assignment landed.
8. Verify the assignment, then move the issue to `In progress`.
9. Implement the feature.
10. Invoke the `pr` skill for its local checks, commit, push, and draft PR creation. The local checks cover only the tests the change touches; CI runs the full suite.
11. Run the review gate below: review, fix, then automated QA, then mark the PR ready for review.
12. Wait on CI per the `ciGreenBeforeQa` setting and report status.
13. Verify the assignment, then move the issue to `QA testing` when CI is satisfied and the PR is ready for human verification.
14. Provide a detailed manual QA checklist that the developer can run step by step.
15. Once the PR is merged, verify the assignment, move the issue to `Done`, and delete the worktree and its local branch. Then check that the CI run on `<main>` for the merge commit completes green, per Critical Rule 16.

## Review Gate

Runs between opening the draft PR and marking it ready for review. Every step, in order.

1. **Review.** Spawn a subagent on the latest Opus model whose only task is to invoke the `pr-local-review` skill against this PR number and return its punch list. Keep it in a subagent so the diff is read cold rather than by the agent that wrote it. That review is read-only: it never changes the branch the build worktree sits on.
2. **Triage.** Fix every blocker. Also take every suggestion that is cheap and clearly right; note which suggestions were skipped and why in the handoff report.
3. **Fix on the same branch and worktree**, then re-run the local checks from the `pr` skill, and update the PR body if the final state moved. Run them against the worktree path explicitly, since a `cd` elsewhere earlier in the flow leaves the shell's working directory outside it.
4. **Confirm every fix reached the PR.** After pushing, check that the PR's head commit matches the worktree's, so a commit made on the wrong branch cannot pass as shipped.
5. **Re-run the gate** when the fixes changed design or behaviour. Stop once a review returns no blockers.
6. **Remove the comments the standards do not allow.** Where comments are allowed for a real gotcha, delete by hand only the ones this branch added that fall short of that. Where the standards ban comments outright, run the `strip-comments` skill over the files this branch touched, not the whole repo: the point here is that the implementation left no comments behind, and a repo-wide pass would bury the change under an unrelated rewrite. Follow that skill's verification step rather than trusting the strip, then re-run the local checks from the `pr` skill and push. On a repo that already carries no comments this is a no-op and costs one command.
7. **Then run automated QA**, for example `scripted-qa` from the `minecraft-modding` plugin for a visible surface. Running it earlier means capturing evidence for code that is about to change, and stripping comments is a change. `scripted-qa` is the one that belongs in a build: it proves this change with evidence the PR can carry. `playtest` answers a different question and is not a substitute for it, so run that separately when a release or an exploratory pass is what was asked for, and report its findings as issues rather than as PR evidence.
8. **Mark the PR ready**: `gh pr ready <number> --repo <slug>`, alone and written exactly like that. A hook runs the owner check first, and does the same for `gh pr merge`. It takes about a minute, and nothing when it has already passed the same commit and description. It judges whether the work makes sense and looks right, never the code quality that step 1 covers.
	- When it refuses, fix the real problem it names, then try again.
	- After two refusals, stop. Leave the PR a draft and tell the developer why in one line. Never look for a way round it.

## Board Status Policy

- Use these exact status values from the configured project board:
	- `Backlog`: issue created, not started
	- `Ready`: scoped and ready to start
	- `In progress`: active implementation
	- `QA testing`: implementation complete, awaiting human validation
	- `Done`: the PR is merged, which is the QA sign-off

- Required transitions for build flow:
	- Start work: assign the issue to the developer running build, then set to `In progress`
	- After the PR is ready for review and QA handoff: set to `QA testing`
	- Re-entry after QA finds issues: set back to `In progress`
	- After the PR is merged: set to `Done`, then delete the worktree and its local branch

- Every transition above is gated on the assignment check in Critical Rule 5. Read the issue's assignees, confirm the developer running build is among them, and only then write the status field.

## Related Skills

- `worktree`, required first step for isolated branch setup
- `create-issue`, used when build work starts without an existing GitHub issue
- `pr`, required for commit, push, and draft PR creation during build flow
- `pr-local-review`, the mandatory code review, run in an Opus subagent against the draft PR
- `strip-comments`, run in the review gate where the standards ban comments
- `config`, for how repo settings are resolved
- Domain plugins layer on top: `minecraft-modding` adds `gametest`, `scripted-qa`, `playtest`, `run-game-client`; `runelite-dev` adds its client runner and release flow
