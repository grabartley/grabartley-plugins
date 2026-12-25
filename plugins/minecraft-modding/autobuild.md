# Autobuild for Minecraft mods

Adds to dev-workflow's `autobuild.md`, for a scheduled autobuild run in a repo with a `minecraft` section. Never read this for anything else.

- **QA:** use the `scripted-qa` skill for anything seen or heard in game, with the evidence on the PR before you merge.
- **Art:** use the bbmodel MCP for all modelling and animation, the repo's own skills in `.claude/skills` where they fit, and the `geo-prop` and `item-sprite` skills. Judge every model and texture on contact sheets and at in-game size before merging. The bar is AAA studio quality.
- **Placeholder art:** when an art issue is still open, ship placeholder files at the exact paths, names and sizes it will use, and add a `## Placeholder Files` section to that art issue's body with `gh issue edit --body-file`.
- **Sounds:** look for a fitting existing one first, in vanilla or from a royalty-free source whose licence allows reuse under the mod's own licence, credited with author, link and licence in README.md's `## Credits` section. If there is none, generate it with the ElevenLabs MCP instead of synthesising it yourself. Never generate or synthesise animal or creature sounds: use CC0, CC-BY or public domain recordings and shape them. Convert with the `mp3-to-ogg` skill.
- **Processes:** the ones to watch for are game clients and servers.
- **Dev world:** never touch existing builds or named mobs in it.
