# grabartley-plugins

A Claude Code plugin marketplace carrying reusable development workflow skills. One repo, multiple plugins, one shared config file so the same skills work for any developer and any repo.

## Install

Add the marketplace once:

```
/plugin marketplace add grabartley/grabartley-plugins
```

Install the plugins you want:

```
/plugin install dev-workflow@grabartley-plugins
/plugin install minecraft-modding@grabartley-plugins
/plugin install runelite-dev@grabartley-plugins
/plugin install marketing@grabartley-plugins
```

To auto-enable plugins for everyone in a specific repo, commit this to that repo's `.claude/settings.json`:

```json
{
	"extraKnownMarketplaces": {
		"grabartley-plugins": {
			"source": { "source": "github", "repo": "grabartley/grabartley-plugins" },
			"autoUpdate": true
		}
	},
	"enabledPlugins": {
		"dev-workflow@grabartley-plugins": true,
		"minecraft-modding@grabartley-plugins": true
	}
}
```

## Configure

Skills read one config file: `~/.grabartley-plugins/config.json` (override the path with the `GRABARTLEY_PLUGINS_CONFIG` environment variable). Bootstrap it from the example:

```bash
mkdir -p ~/.grabartley-plugins
cp config.example.json ~/.grabartley-plugins/config.json
```

Then fill in your GitHub owner and one `repos` entry per repo you work in: project board ids, build commands, worktree settings, and domain settings. The `/dev-workflow:setup-config` command walks through this, and the `config` skill in dev-workflow documents every key and the fallback rules. Skills degrade gracefully when a value is missing: board moves are skipped and reported rather than failing the workflow.

## Coding standards

Three plugins carry a `standards.md`, and a hook adds it to the context of every session and subagent, including after a compact:

| File | Used in |
|---|---|
| [`dev-workflow/standards.md`](plugins/dev-workflow/standards.md) | every repo listed in the config file |
| [`minecraft-modding/standards.md`](plugins/minecraft-modding/standards.md) | repos with a `minecraft` section |
| [`runelite-dev/standards.md`](plugins/runelite-dev/standards.md) | repos with a `runelite` section |

The folder a session starts in decides which files it gets. A session that starts outside a repo, or in a repo the config file does not list, gets none.

These files are the only copy of the rules. A repo keeps only the rules unique to it. All three standards hooks link to `shared/inject-standards.sh`, and `shared/test-inject-standards.sh` checks them and the size limit.

## Owner check

A second AI, from a different company, judges work the way the owner would. [`dev-workflow/owner-check.md`](plugins/dev-workflow/owner-check.md) is its whole brief. It asks whether the work is needed, simple, fixes the real cause, repeats something that exists, drops anything, and looks right in the screenshots. Code quality belongs to `pr-local-review`, so neither repeats the other.

- `build` sends it the plan before any code is written.
- A hook refuses `gh pr ready` and `gh pr merge` until the pull request passes, in every repo the config file lists. An unchanged pull request is not judged twice. After two fails it stays refused until the owner types something in the session, or merges it on GitHub. It sees shell commands only, so a merge or auto-merge set through an app or another tool is not checked.

It runs GPT through the [Codex CLI](https://github.com/openai/codex), signed in with a ChatGPT plan, and falls back to Claude Opus through the `claude` command, which needs its own sign-in (`claude auth login`), apart from the desktop app's. With neither, the pull request is refused. It sends the judge the diff, the ticket, the screenshots the description links from a GitHub repo, `~/.claude/CLAUDE.md` and what the owner typed in the session. Verdicts are kept in `~/.grabartley-plugins/owner-checks`.

## Scheduled autobuild

[`dev-workflow/autobuild.md`](plugins/dev-workflow/autobuild.md) tells a scheduled task how to pick the most important Ready issue in a repo, build it, merge it and tidy up. It is a plain file, not a skill, so other sessions never pick it over `build`. [`minecraft-modding/autobuild.md`](plugins/minecraft-modding/autobuild.md) adds the rules for mods.

Each repo has its own scheduled task, with this as the whole prompt:

```
Read ~/.claude/plugins/marketplaces/grabartley-plugins/plugins/dev-workflow/autobuild.md and follow it for your-github-login/your-repo.
```

Only the repo name differs between tasks. Every instruction goes in the shared files, never in one task's prompt. Set the task's working folder to the repo's clone: a task made by Claude starts in the folder of the session that made it.

The repo needs CI, a clone in `github.devDir`, and a config entry with a `board`. `scripts/autobuild.py` keeps two runs out of the same repo and limits how many repos build at once. The `autobuild` keys in the config file set that limit and any rules for one repo.

## Plugins

### dev-workflow

General development workflow, usable in any repo.

| Skill | What it does |
|---|---|
| `config` | The shared config file: location, schema, fallback rules |
| `worktree` | Fresh git worktree from latest main for isolated work |
| `pr` | Validation, commit, push, and PR creation with strict description conventions |
| `create-issue` | GitHub issues with project board sync, optional epics and asset labels |
| `build` | End-to-end feature flow: issue, worktree, implement, validate, draft PR, review gate, QA handoff |
| `code-quality-audit` | Audit a whole repo against its code standards, fix every finding with no change in behaviour, and ship it as one tested PR through `build` |
| `pr-local-review` | Read-only review of a PR from the local clone against SOLID, DRY, KISS, correctness, docs, and dead code, producing a paste-ready punch list |
| `prd` | Turn a concept, a set of requirements, or an issue backlog into a product requirements document for any software product, refined with the user and shipped into the repo |
| `prd-gap-audit` | Check every requirement in the PRD against the code, and turn each gap into a ticket |
| `strip-comments` | Remove every comment from a codebase with a literal-aware lexer and a mechanical proof that only comments were removed |
| `update-skill` | Update marketplace skills or the coding standards on a worktree, PR, squash merge, refresh local plugins |

Skills are invoked directly (for example `/build` or `/update-skill` in a session with the plugin enabled). The one command is `/dev-workflow:setup-config`, which has no skill counterpart: it bootstraps the config file.

### minecraft-modding

Fabric mod development on Minecraft 1.21.1 era tooling. Layers on top of dev-workflow.

| Skill | What it does |
|---|---|
| `prd` | Act as the product manager for a mod: design each feature in full, with real numbers, and write or update its product requirements document |
| `gametest` | Fabric GameTest authoring patterns: coordinates, batches, time pinning, mock players, flake diagnosis |
| `scripted-qa` | Prove one known change by running a predetermined scenario in the real game, singleplayer or a local server with several clients, capture and verify screenshots, publish evidence to the PR |
| `playtest` | Play the game live as a player would, real inputs only, deciding each step from what the last one returned, and report what a player would hit |
| `pm-playtest-review` | Play a mod and judge it as a game, the way a product manager would: loop, balance, models, animation, sound and polish, written up as a review document with questions and prioritised gaps |
| `geo-prop` | Author GeckoLib props as Blockbench projects through the bbmodel MCP, with its renderer as the look loop |
| `multiblock` | Build a block larger than 1x1x1 and prove its model lands on the cells it owns |
| `item-sprite` | Author flat 16x16 sprites as palette-mapped text in scratch, shipping only the PNG |
| `run-game-client` | Launch the dev client for manual testing |
| `run-tests` | Unit tests, game tests, and the pre-push workflow |
| `mp3-to-ogg` | Convert audio assets for resource packs |
| `readme` | Write a mod README for players, then turn the merged README into paste-ready Modrinth and CurseForge descriptions |

### runelite-dev

RuneLite plugin development. Layers on top of dev-workflow.

| Skill | What it does |
|---|---|
| `run-game-client` | Dev client launch with Jagex account login and provider key setup |
| `run-tests` | Unit tests plus the Plugin Hub Java 11 main-source constraint |
| `publish-version` | Full release: dispatch release workflow, resolve the tag SHA, open the Plugin Hub update PR |

### marketing

Promotional material for any software or product.

| Skill | What it does |
|---|---|
| `promo-material` | Direct and make videos, GIFs and images from a product's real assets, including TikTok posts, YouTube videos and feature demos, in 3D animation with voiceover, music and sound. Can film real Old School RuneScape places and characters |

## Contributing changes

Use the `update-skill` skill: it edits skills on a worktree, opens a PR, squash merges, and refreshes the local plugin installation. Keep skill text repo-agnostic; anything repo-specific belongs in the config file, documented in the `config` skill and `config.example.json`.
