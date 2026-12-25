# Minecraft mod standards

Only for files in a mod or the shared library, on top of the [general standards](../dev-workflow/standards.md).

## Across mods

- **Use the shared library (`~/dev/minecraft-shared`) for anything it already does, and only through its public API.** No internal imports, mixins into it or copied code. Existing violations are defects to fix, never patterns to copy.
- Nothing generic stays in a mod. If the library lacks it:
  1. Plan first: what the module supports, why that falls short, and the smallest clean API that suits every mod.
  2. Add it with tests and docs. Check every mod and module that uses it, and keep existing APIs, data formats, saves and behaviour working.
  3. Release the library, then build the mod's feature on it.
- Mods stay compatible and consistent with each other. Before building a system, check whether another mod has it, and share its logic.
- References: Dogs Unleashed overall (where it disagrees with these rules, it is probably right), HeistCraft for structures and blocks, Horses Unbridled for GeckoLib mob rigs, Total Storage for build and CI. See how they solved it before designing.
- Check `~/dev/fabric-modding-course` before designing (`modules/NN-*/` covers each area). If it disagrees with these rules, raise it.

## Multiplayer first

Design for a dedicated server with many players. Single player is a server with one client.

- The server owns all state that matters and decides anything a modified client could lie about. Clients receive state for rendering and prediction, never to enforce a rule.
- Ask what happens when two players do the same thing to the same object in the same tick, and test it.
- Players see different things. Tell everyone affected, not just the acting player.
- Client-only code lives in the client source set. A dedicated server starts without loading one client class.

## Settings

- **An operator can set every option from the command line**, with no client mod. Screens share the commands' validation.
- Declare each setting once, with its default and bounds, on the shared `config` module. A mod not on it yet uses an immutable `record` with `DEFAULT_` constants and bounds, as Dogs Unleashed does.
- Save as JSON in the world folder. Load before the server is constructed if a value is needed that early, otherwise at server start.
- Missing file: write defaults. Malformed file: use defaults, log it and keep the broken file. Out of range: clamp on load, refuse on edit.
- Changing a setting needs permission level 2 and syncs to connected clients.

## Code

- **No comments at all** in source, javadoc and access wideners included. Reshape the code or write an ADR. Checkstyle enforces it for Java. Build scripts and property files may keep theirs.
- Logic worth testing has no Minecraft dependency: matchers, filters and decisions work on plain data.
- Shared features hold no code for one device, breed, mob or structure. Those facts live in data.
- Least invasive hook first: data and tags, then events, then overriding a registered object, then mixins.
- **The built jar must work, not only dev**, where names differ. Never put a Minecraft name in a string Loom does not remap (mixin `args`, `@Desc`, reflection): use class literals or MixinExtras expressions (`minVersion` 0.5.0). Never skip or weaken `verifyRemappedNames`. After changing a mixin, access widener or Minecraft name, read the remapped jar with `javap -v` and check every Minecraft name is intermediary.
- Never give a mod interface a method with the same name and parameters as a Minecraft method its implementors inherit. It throws `AbstractMethodError` or runs the wrong body in the built jar.
- Never hand-edit generated data. Change the provider, run `./gradlew runDatagen` and commit the output.

## Tests

- Every new or changed class ships with a parameterised unit test. With `fabric-loader-junit`, vanilla items, blocks and entity classes load in unit tests, but there is no world. Wiring (entrypoints, registration, networking, mixins, renderers) needs none. Any other class with nothing pure in it may rely on gametests alone if the PR says so.
- Gametests cover only the happy path of features that need a running world: block interactions, networking, persistence across reload, several players. Follow the path a player takes. Edge cases belong in unit tests. A new mod keeps gametests in `src/gametest`, outside the shipped jar.
- Gametests share nothing: each has its own batch and sets the state it needs. Never schedule two dependent tasks on the same tick, as their order is not fixed. Damage targets must not take damage from the world, so a husk, not a zombie.
- Never use `maxAttempts` or `requiredSuccesses`. Fix the flake or track it in an issue.
- **Anything that moves items or grants rewards has a test that the world's total is the same before and after**, less anything the feature deletes on purpose. Test a rollback by forcing the failure.
- Prove the core action in the real game before any polish or art. Try anything multiplayer by hand with two clients on a local dedicated server before calling it done.
- A structure PR is ready only when the template audit and an on-foot walkthrough both show zero faults, with the report attached. A fault found later also needs the check that would have caught it.

## Compatibility

- Work with vanilla content wherever possible, and say so where a feature can't.
- Mod Menu, EMI and JEI are optional. The mod runs without them, and no class naming their types loads when they are absent. Never suggest a mod it does not integrate with.
- Players may run Minimal particles or any GUI scale. Geometry and sound carry meaning, particles only decorate.

## Art, sound and text

- The bar is a top Minecraft studio. Make models, animations and textures in Blockbench through the `bbmodel` MCP and export them (`geo-prop`), or as palette text (`item-sprite`). Never hand-edit the files. Finish them on renders outside the game, with the real client as the last check.
- **Never commit a Blockbench project (`.bbmodel`), in any repo.** Projects live in the art folder outside it, as `geo-prop` sets out. Commit only the exported files the game loads: models, geometry, animations and textures. Every repo has `*.bbmodel` in its `.gitignore`, added before any art work starts. No test, script or build step reads a project. If a repo tracks one, copy it to the art folder, then remove it from the repo.
- Vanilla materials use vanilla's own texture files.
- Blocks and items look vanilla in GUI, hand, item frame and on the ground. Copy vanilla's `display` values (`block/block.json`, `block/thin_block.json`, `item/generated.json`, `item/handheld.json`) and only turn the facing. Builtin renderers scale and centre into 0..1, with no pose per mode and no custom arm. Prove it with first- and third-person screenshots beside a held vanilla block.
- Recipes and behaviour follow Minecraft lore.
- Sounds: vanilla first, then real recordings, then ElevenLabs. Animal, creature and natural sounds are never generated. Credit recordings in the README.
- Every string a player sees has a translation key. A lang change lands in every `lang/` file at once. Keep placeholders (`%s`, `%%`, `\n`, `§` codes), leave command syntax untranslated and reuse each file's terms.
- `README.md` is the storefront, not a changelog. Fold changes into the short player-facing pitch, with no section per feature and no implementation detail.
- Never mention AI tools or their use, or the franchises, games and mods behind a design, in any docs or writing.
