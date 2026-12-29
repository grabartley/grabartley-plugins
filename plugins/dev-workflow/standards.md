# Coding standards

**LAZY WORK, SHORTCUTS, HACKS AND HALF-FINISHED JOBS ARE NOT ACCEPTED HERE, SO DO IT PROPERLY THE FIRST TIME AND NEVER SAY IT IS DONE UNTIL YOU HAVE CHECKED THE REAL RESULT AGAINST EVERYTHING THAT WAS ASKED FOR.**

A platform or repo rule wins where it differs.

## Classes and modules

- **One class, one concern, kept whole.** A concern is a whole topic, not a single check, calculation or step. New logic goes in the class that owns it.
- Make a new class only when the logic has its own state or lifecycle, changes for different reasons, is shared with no natural owner, or the framework needs it. Wanting to test a method is not a reason.
- 700 lines is a ceiling, not a target, tests included. Split by concern into classes that make sense on their own, never loose helpers. An oversized test class usually needs shared fixtures.

## Design

- **DRY.** Each rule, constant, config check and data mapping has one source of truth that every caller uses. Look for an existing helper first. Never keep copies in sync by hand.
- **KISS.** No config, abstraction or generality before something needs it. Delete an interface with only one implementation, unless it is a published API.
- Enums for closed sets, never compared strings. Named constants, never magic values.
- No swallowed errors, boolean parameters that switch behaviour, god classes or escaping mutable state.
- No dead code. Prove something is unused with a repo-wide search before deleting it.
- A refactor changes no behaviour.

## Comments

Comment only what is non-standard, non-obvious or a subtle gotcha the code can't show. Say why, never what.

## Tests

- New behaviour ships with unit tests in the same PR. Docs-only and config-only changes are exempt.
- **A unit test calls the public methods of its class, with its dependencies mocked, and checks what they do.** No other kind is allowed. Never test that a file exists, what a source, asset, data or config file contains, what a constant equals, or anything the compiler already checks.
- Integration tests are welcome where the repo supports them and they fit.
- **One unit test file per class or module, named after it, in the matching folder:** `Foo` is tested in `FooTest`, or the language's own form (`foo.test.ts`, `test_foo.py`). If that gets too big, add a second whose name still starts with the class, like `FooSavingTest`. Never name one after anything that is not the class under test.
- Deterministic: no race conditions, wall-clock limits, sleeps, or dependence on timing, machine speed or run order. Set file timestamps explicitly.
- **Never bend a failing test until it passes:** no moved positions, tuned numbers, longer waits, wider limits, skipped cases or added guards. Decide from evidence whether the code or the test is wrong. Wrong code: fix the code. Wrong test: state what it must prove, why its shape can't, what else already covers it and whether to split or simplify it, then rewrite it as the simplest test of only that.
- **Never check something against the assumption or formula under test.** That is circular. Use an independent source of truth, and say so when a check was circular.
- Share fixtures, never copy setup. Assert a floor, not an exact count, for data that can be regenerated.

## Working

- After three attempts at one fix, or three review passes over the same code, stop. Say what is still unknown, question the approach, and find ground truth (the library source, its documented contract, a failing test) before a fourth.
- Use `gh` for GitHub.
- For a sound effect, find a fitting existing one first. If there is none, generate it with the ElevenLabs MCP, never synthesise it yourself.

## Docs and writing

- A change updates every doc it makes wrong, in the same PR.
- The reasoning behind a design decision goes in `docs/adr/`, or `docs/` where there is none, never in a comment or commit message.
- Docs, issues, PRs, commits and comments use plain human English: short sentences saying what the thing does. No AI-sounding copy, slogan openers, taglines, cute contrasts, or jargon where an everyday word works.
- Names, log messages, notices and docs describe the final state, never how it got there: no "previously", "legacy", "new", "now supports", "as before" or "backward-compatible", and no migration or rollout story.
- In markdown, link issues and PRs, never a bare `#123`, except in a PR body's `Closes #123`. In code, never mention them.
- Never put a Claude session link anywhere.
