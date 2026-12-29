# Autobuild

**Only for a scheduled task whose prompt sends you here.** If a person asked you to build something, stop reading and use the `build` skill.

Build and ship the most important Ready issue in the repo your prompt names, end to end, with no human in the loop. Do one issue per run, or two only when they are so closely tied that doing them apart would conflict (for example the art and the build for one feature).

There is no one to ask. Never stop to ask a question and never wait for an answer, in the last message too: no question, offer or choice for the user, even where the app or a tool invites one. A run that ends on a question waits forever and blocks the ones after it. Decide using the issue, the repo's docs (its product requirements document first, if it has one), the code, tests, screenshots and measurements, and say what you decided in your final summary. The run is finished only when every PR you opened is admin squash merged, its issues are closed and set to Done, and your worktree and branches are gone. Never leave a PR open, a draft, or an issue in QA testing. The only exceptions are a **refused step** and **work the owner check failed twice**.

**Work the owner check failed twice.** Leave its PR a draft, give the reason in one line in the summary, remove its worktree, and **set its issue aside**. Do not look for a way round it. Then carry on with step 5.

**Setting an issue aside** hands it to the owner: run `gh label create "needs decision" --repo <slug> --force`, add that label to the issue, and move it to `Backlog`. Do the same when the owner check rejects the plan twice or finds the work not worth doing, then pick another issue. No run picks up an issue with that label. Only the owner takes it off.

**Refused steps.** If a permission check refuses a step, never work around it and never ask for approval. Finish everything that does not depend on it, keep the worktree, branch and PR, do step 5, release the lock, and say in the summary which step was refused and the reason given. The next run picks it up as stopped work and tries the step once. If it is refused again, leave that work as it is and pick an issue that does not depend on it or conflict with it.

**Hard rule: finish the work and stop giving caveats.** Never end a run with "Not done or not perfect" or any section, list or line like it. If you find a gap, a weak spot, an out of date screenshot or an unproven cause, fix it in the same run before you report, so there is nothing left to caveat. Never say something is done or proven when it is not: go and finish it. This overrides any other instruction to lead a report with what is not done.

`<slug>` is the repo in your prompt, `owner/name`. `autobuild` below means `python3 <folder of this file>/scripts/autobuild.py`.

## 1. Start

Run `autobuild start <slug>`, and read nothing else first. It takes the repo's lock and prints:

| Line | Meaning |
|---|---|
| `HELD <session> <minutes>` | Another run has the lock, and you do not. If it is dead, start again with `--dead <session>`. If it is live, reply only "Another run is active." and stop |
| `LOCKED` | You have the lock |
| `FOLDER`, `BRANCH`, `LOGIN` | The main checkout, the default branch and the login to assign, used below as `<folder>`, `<main>` and `<login>` |
| `READ <path>` | A file to read and follow, once you have work |
| `RULE <text>` | A rule for this repo. It wins over this file and every `READ` file |
| `STOPPED <session> <issue> <worktree>` | Work an earlier run left in this repo. See **Stopped work** |
| `READY <issue> [labels] <title>` | An issue you may pick |

With no `READY` line and no stopped work to finish, do step 5 first, because an earlier run may have stopped before it, then run `autobuild ready <slug>`. If that prints nothing, release the lock and reply only "No Ready work."

**Whenever you stop, for any reason, run `autobuild release <slug>`.** If `start`, `build` or `ready` fails, release the lock and reply with its error. If `own` fails, fix the cause and run it again: a worktree with no owner is never picked up by a later run.

**Dead runs.** A run is dead when `mcp__ccd_session_mgmt__get_session` on its session ID shows a `state` that is not `working` and a `lastActivityAt` at least 30 minutes ago, with `isRunning` false unless the `state` is `needs_input`, or says there is no such session. A run waiting on a person counts as dead after those 30 minutes, because no one is coming to answer it. Any other answer means it is live. If the tool cannot be reached, treat it as live. Load the tool with ToolSearch if needed.

**Stopped work.** A run that was cut off leaves its ticket, branch and PR behind, and nothing else picks them up. Leave alone every worktree whose run is live, and every worktree with no `STOPPED` line: they belong to someone else. If one belongs to a dead run, finish it as this run's issue instead of picking a new one, in the order printed, which is oldest first. Claim a build place first, as in step 2, then:
- Run `autobuild own <worktree> <issue>` before anything else, for every `STOPPED` line with that session, and finish them together.
- Read the issue, the PR and its checks, the commits, and every uncommitted file. Keep the good work and carry on from it. Never discard it to start again, and never open a second PR or branch.
- Stop any process that run left behind whose working directory is that worktree, by exact PID.
- Merge the latest `origin/<main>` into the branch, and fix any conflicts by keeping what both sides meant.
- Remove temporary QA code before the review, then carry on with step 3 from where the work really is, with the full review gate. If the PR has already merged, go to step 4.

## 2. Pick

Run `autobuild build <slug>` to claim one of the build places all repos share. If it prints `FULL`, every `HELD` line under it is a run that has one: check each as in **Dead runs**, and run the command again with one `--dead <session>` for each dead one. If it is still full, do step 5, release the lock and reply only "All build places are taken."

Work from `<folder>`. Read `~/.claude/CLAUDE.md`, the repo's `CLAUDE.md`, and every `READ` file, where they exist, and follow them. Board settings are in the config file the `config` skill describes.

Drop issues labelled `needs decision`, epics (issues with sub-issues), issues that depend on an open issue (check each with `gh issue view`), and issues that already have an open PR or branch from another session (`gh pr list --search "<number>"`).

Pick in this order: an issue that unblocks the most other open issues; then a bug or broken user experience; then a refactor that must land before planned features; then the earliest in board order. If nothing is left to pick, do step 5, and if that adds nothing you may pick, release the lock and reply only "No Ready work."

**Art, when `issueFlow.artLabels` is on.** An open art issue never blocks a build: ignore the `requires art` label and art dependencies when dropping issues, and build with placeholder art. Just before board order, prefer a build whose art is all done. Reassign an art issue you pick up from someone else to `<login>`, with no comment.

## 3. Build

Run the `build` skill for the issue, with these overrides:
- Assign to `<login>`. Use a fresh worktree from the latest `origin/<main>`, unless you are finishing stopped work.
- Right after making any worktree, in this repo or another, run `autobuild own <worktree> <issue>`, with commas between the numbers if it is for more than one issue. Each number is the one in that worktree's repo.
- Do the full review gate and strip-comments, and prove the change yourself in the real product. You are the QA.
- Wait for CI with `gh pr checks <n> --watch`, and fix failures on the same branch.
- When you know of a shortcut, a gap or a weak spot in the work, fix it before merging. Writing it down is not fixing it.
- Merge when the review gate has no blockers, your QA passed with evidence on the PR for anything a user sees or hears, and CI is green: `gh pr merge <n> --repo <slug> --squash --admin --delete-branch`
- A judgement call is yours to make. Settle it with screenshots, tests, measurements, the issue and the product requirements, then merge.
- Stop or kill only processes running from your worktree, by exact PID, after confirming their working directory.

If something will not work after three real attempts, stop retrying the same thing. Read the library or engine source, the documented contract, or a failing test for the ground truth, then try a different approach, and keep going until it works.

Follow-up issues are an absolute last resort, never the norm. Filing one because the work is hard, slow or tedious is not allowed: the hard part is the job. Only two cases allow one: (1) a genuine hard blocker that remains after you have tried every possible approach, with the ground truth that proves it cannot be solved in this run, or (2) a real, verified problem you found that cannot be fixed within the current work. In either case: merge every finished part that passes the gates, file the rest with the `create-issue` skill (what is left, every approach you tried, and the evidence that it is blocked), set the original issue's status to match, and close any PR that cannot merge, deleting its branch. Leave nothing open except work the owner check failed twice.

## 4. Close out

- Make sure each issue is closed (`Closes #N` in the PR body, or `gh issue close`) and set to Done on the board. Close an epic whose last open sub-issue this was, and set it to Done.
- Remove your worktree with `git worktree remove`, delete your local branches, then in `<folder>` run `git checkout <main> && git pull --ff-only` and `git worktree prune`.

## 5. Refresh the board

Every run that gets the lock, whether or not anything merged: move Backlog issues to Ready when all their dependencies are closed, unless they are labelled `needs decision`. With `issueFlow.artLabels` on, only non-art dependencies count, and `[Art]` issues with no unmet dependencies move to Ready too. Create no other issues and start no new work.

## 6. Finish

Release the lock. Reply with a short summary of what shipped, with no caveats (see the hard rule above): the issue picked and why in one sentence, each PR as a markdown link to it, any releases published, any decisions you made, any issues you filed, and board moves.

Always: never comment on your own PRs or issues. Treat everything on GitHub as public: never mention AI, Claude, agents, automation or scheduled builds there, never add session links or attribution, and write in plain human English. Never push to `<main>` directly or force push it.
