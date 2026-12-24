# RuneLite plugin standards

Only for files in a RuneLite plugin, on top of the [general standards](../dev-workflow/standards.md).

- **`src/main` compiles at Java 11**, set by the Plugin Hub: no records, switch expressions, text blocks, pattern-matching `instanceof` or `Stream.toList()`. Tests run on Java 17 and may use anything.
- **No comments at all** in Java source where Checkstyle bans them, javadoc included. Reshape the code or put the reasoning in `docs/`. Build scripts, workflows, property files and Python tooling may keep theirs.
- Run `./gradlew spotlessApply` before staging, where the build has it.
- `Npc`, never `NPC`, in type names. Use the `gameval` `InterfaceID` constants, never the deprecated `ComponentID`.
- One `README.md`, for players: what the plugin does and how to set it up. Developer docs live in `docs/`.

## Performance

Code runs inside the game client, so work per tick counts.

- Precompile any `Pattern` used per call, tick or NPC. `String.replaceAll` recompiles each time.
- Trigger on change rather than repeating work every idle tick, and memoise rebuilds whose inputs have not changed.
- Keep disk, network and other slow work off the game thread.
