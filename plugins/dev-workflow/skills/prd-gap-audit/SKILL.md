---
name: prd-gap-audit
description: Check every requirement in a repo's product requirements document against the code, and turn each gap into a ticket. Use before a release, before calling a feature done, when the board is empty but the product might not be finished, or when asked what the PRD asks for that the code does not do.
---

# PRD Gap Audit

Closed issues do not prove a feature works. This skill checks the code itself.

## Config

Read per the `config` skill. `<slug>` is the current repo:
- `repos.<slug>.board` and `repos.<slug>.issueFlow`, used through the `create-issue` skill when gaps become tickets.

No new keys. The document is `docs/prd.md`, unless the repo's README links to another path. With no such document, stop and offer the `prd` skill.

## Workflow

1. **Fetch, and audit `origin/main`.** Read files from an up to date checkout or with `git show origin/main:<path>`, so a stale branch is never audited.
2. **List the requirements.**
	```bash
	python3 <this skill>/scripts/coverage.py docs/prd.md --list
	```
	It reads table rows that start with an identifier such as `UI-6`. If the document writes its requirements another way, list them by hand and check coverage by hand against that list.
3. **Split the work.** Up to about 150 requirements go to one read-only agent. Above that, use more agents, up to four, with the sections shared out evenly so that no requirement belongs to two agents.
4. **Brief each agent** as **The Brief** says. Each writes one verdict file to the scratchpad, outside the repo.
5. **Prove coverage.**
	```bash
	python3 <this skill>/scripts/coverage.py docs/prd.md <verdict files>
	```
	It fails if a requirement has no verdict or two, or if a gap does not say what is left. Send anything it lists back to the agent that owned it. Do not fill in a verdict yourself without reading the code.
6. **Confirm each gap yourself.** Read the code behind every PARTIAL and MISSING before anyone acts on it. An agent can miss code that lives in a dependency, a shared library, data files or generated files, and report a built feature as missing.
7. **Decide which side is wrong**, as **Deciding Each Gap** says.
8. **Report** at most 40 lines: gaps in order of how much they hurt the user, each with its requirement and `file:line`, then the count for each verdict, and what was run and what was only read.
9. **Turn gaps into tickets** when the user asked for that, as **Gaps Into Tickets** says. Otherwise offer it.

## The Brief

Give each agent its list of requirements, the path of the document and these rules:

- Check each requirement against the code. Do not trust issue state, the README or a class name.
- Follow real call paths, from what triggers the behaviour to its effect. Gaps hide where something reaches the feature without going through its usual handler: another caller, a framework hook, an import, a scheduled job.
- Check the numbers. A feature with the wrong default, limit or duration is PARTIAL.
- Only call something missing after reading the code that would do it. Look in dependencies, shared libraries and data files too.
- Say what was run. Reading is not running.
- Change nothing in the repo.

Each line of the verdict file is one requirement, with four cells separated by tabs: identifier, verdict, evidence as `file:line`, and what is left to do. The last cell may be empty only for BUILT.

| Verdict | Meaning |
|---|---|
| BUILT | The code does all of it, with the numbers the document gives |
| PARTIAL | Some of it works. The last cell says exactly what does not |
| MISSING | Nothing does it |
| UNVERIFIED | Reading cannot settle it. The last cell says what has to be run |

A requirement the document marks as withdrawn is BUILT, with that line of the document as its evidence.

## Deciding Each Gap

- Where the code is deliberate, and an issue or a decision record says why, fix the document.
- Otherwise the code is wrong. Its fix needs a test that fails without it.
- Where neither is clear, ask the user which one they meant.

An audit changes no code and no document by itself. Fixes ship through the `build` skill.

## Gaps Into Tickets

1. Search open issues for each gap, by identifier and by keyword. Read the body: an issue on the same subject often leaves out the one rule that is missing.
2. If an open issue covers the subject, add the missing rule and its acceptance criterion to that issue.
3. Otherwise create one with the `create-issue` skill. Group gaps that share a cause or would be fixed in one change.
4. Copy the rule and its numbers from the document into the ticket, so nobody building it has to make a product decision.
5. Finish by checking that every PARTIAL and MISSING requirement is owned by an open issue, and that every UNVERIFIED one is owned by an issue or has been run.

## Related Skills

- `prd`, or minecraft-modding `prd` for a Minecraft mod, which write the document this checks
- `create-issue`, for the gaps no issue covers
- `build`, which ships the fixes
- `code-quality-audit`, which judges how the code is written rather than what it does
- For a Minecraft mod, minecraft-modding `gametest` and `scripted-qa` prove behaviour that exists only in a running world
