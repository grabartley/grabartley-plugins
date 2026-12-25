---
name: gametest
description: Author or modify Fabric GameTest classes for a Fabric mod. Use this skill BEFORE writing or editing any gametest (src/gametest/, or src/main/java/.../gametest/ in older mods), before changing fabric-gametest entrypoints in fabric.mod.json, or before authoring .snbt structure templates. Also use when deciding which gametests a feature needs, when diagnosing flaky gametests or a test that depends on mob AI, a test that waits with `waitAndRun`, `runAtTick` or a polling loop, a gametest CI job that hangs or runs slow, setting up gametest CI, ClassCastException on createMockPlayer, sleep-test timing failures, or "test still in EMPTY_STRUCTURE but placing blocks at (2,1,0)" smells. This skill encodes hard-won patterns from a full audit of a real suite; rules here override defaults.
---

# Writing Fabric GameTests

GameTests run inside a real Minecraft server. They are NOT JUnit. Every method below is verified against Yarn 1.21.1 + Fabric Gametest API v1 (2.0.5+) decompiled sources. If you skip this skill the result will compile, run, and silently spawn entities at world origin where they contaminate other tests.

Examples below use a generic tameable `PetEntity` registered as `ModEntities.PET`; substitute the mod's own entities and blocks.

## Config

Read per the dev-workflow `config` skill:
- Where the repo keeps its gametests: `src/gametest`, a separate mod left out of the shipped jar, with its own `fabric.mod.json`, or `src/main` in older mods. Paths below show `src/main`; use the repo's own.
- `repos.<slug>.minecraft.gametestTemplates`: list of `.snbt` structure template ids the repo ships (e.g. `<modid>:arena`). Resolve `<modid>` from `src/main/resources/fabric.mod.json`.

## Mental Model

A gametest runs inside a structure spawned at a fixed offset from world origin. The TestContext gives you relative-coordinate APIs that resolve into absolute world coordinates inside your structure's footprint. Tests in the same batch run at the same time, side by side in one `ServerWorld`. Batches run one after another in that same world, so they too **share the world clock and the JVM-global static state**. There is no test isolation by default. You have to ask for it.

Each test ends in one of two ways:
1. You call `context.complete()` imperatively (good for short flag-transition checks).
2. You queue end-of-test invariants via `context.addInstantFinalTask(...)` or `context.expectBlockAtEnd(...)` etc.; the framework completes the test for you at the tick limit.

Failing to do either means the test runs until `tickLimit` and is marked timeout.

## Rule 1: NEVER touch `world.spawnEntity` or `world.setBlockState` in a gametest

These accept absolute `BlockPos`. Tests using them with `new BlockPos(0, 1, 0)` spawn entities at world origin, NOT at the structure. Every test then competes for the same patch of world, blocks/entities leak between tests, and failures look like flakes.

Use the relative-coord APIs:

```java
// Spawn an entity at structure-relative (0, 1, 0)
final PetEntity pet = context.spawnEntity(ModEntities.PET, new BlockPos(0, 1, 0));

// Place a block at structure-relative (0, 1, 0)
context.setBlockState(new BlockPos(0, 1, 0), ModBlocks.PET_BED.getDefaultState());

// If a downstream API needs an absolute pos, convert once:
final BlockPos absBedPos = context.getAbsolutePos(new BlockPos(0, 1, 0));
pet.setAssignedBedPos(absBedPos);
```

Consider a CI grep gate for raw `world\.\(spawnEntity\|setBlockState\)` inside the gametest tree so they cannot be reintroduced.

## Rule 2: `EMPTY_STRUCTURE` is 1x1x1. Anything outside it falls into the void.

`FabricGameTest.EMPTY_STRUCTURE` is a single air block at relative (0, 0, 0) with no floor. Entities spawned at (0, 1, 0) collide with whatever block you placed there. Entities spawned at (1, 1, 0), (2, 1, 0), etc. escape the structure. Without a floor below the air block, non-flying entities free-fall into the void within seconds, get marked `removed`, and any subsequent assertion on their state silently lies.

For anything that needs more than one block, ship an `.snbt` template:

```
src/main/resources/data/<modid>/gametest/structure/<name>.snbt
```

Build templates with a bedrock floor and enough room for the behavior under test. A useful pair, proven in practice:
- a small template (about 5x3x5) for placed-block interactions
- an arena template (about 7x4x7) for multi-tick tests

Reference them via `@GameTest(templateName = "<modid>:<name>", ...)` and list the shipped ids in the repo's `gametestTemplates` config. Anytime entities have to tick for more than 20 ticks, use the arena, not `EMPTY_STRUCTURE`. The number of mysteriously-failing tests this prevents is hard to overstate.

A note on template coordinates: relative y1 is the template floor, entities stand at y2; placing an entity at y1 embeds it in the floor.

## Rule 3: `useNightTime()` and `setTime(int)` are one-shot, not pins

`useNightTime()` is just `setTime(13000)`. `setTime` is just `world.setTimeOfDay(int)`. The natural daylight cycle keeps running. By tick 100, time-of-day has advanced 100 from wherever you set it, and any goal reading `world.getTimeOfDay() % 24000` sees the drifted value.

Two ways to fix this:

### (Preferred) Disable the daylight cycle for the batch

The `TestServer` disables `DO_MOB_SPAWNING`, `DO_WEATHER_CYCLE`, `DO_FIRE_TICK`, and sets `RANDOM_TICK_SPEED = 0`. It does NOT disable `DO_DAYLIGHT_CYCLE`. Disable it yourself in a `@BeforeBatch`:

```java
@BeforeBatch(batchId = "sleep-wakes-at-sunrise")
public void freezeDaylightForSleepTests(ServerWorld world) {
  world.getGameRules().get(GameRules.DO_DAYLIGHT_CYCLE).set(false, world.getServer());
}

@AfterBatch(batchId = "sleep-wakes-at-sunrise")
public void restoreDaylightCycle(ServerWorld world) {
  world.getGameRules().get(GameRules.DO_DAYLIGHT_CYCLE).set(true, world.getServer());
}
```

With `DO_DAYLIGHT_CYCLE` off, `world.setTimeOfDay(13000)` actually pins time at 13000 until you change it.

### Tests in the same batch run in PARALLEL and share world time

Each `@GameTest` in a batch runs in its own structure region, but they all share ONE world: same gamerules, same `worldProperties.timeOfDay`. If test A pins night and test B pins day, whichever pin happened most recently wins for ALL tests, and the loser sees the wrong time on its next `world.getTimeOfDay()` read. Goal selectors evaluating mid-test then mutate state on stale assumptions. The race surfaces as ~25% flake on a test that LOOKS standalone.

Symptom: a test that asserts "suppression / sleep state holds for the rest of night" passes locally in isolation, fails ~25% of the time in the full suite, and diagnostic logging shows `world.getTimeOfDay() % 24000 < 13000` mid-window even though the test pinned night.

Fix: give every test its own `batchId`, such as `sleep-stay-asleep`, `sleep-wake-at-sunrise` and `sleep-suppress`, and have each set the state it needs.

### (Fallback) Re-pin time immediately before each assertion

If you can't or don't want a setup method, re-set time right before every read via small `pinNight` / `pinDay` helpers. It's noisier than the batch approach and only works when you control every assertion site. NOTE: this fallback does NOT fix the race between tests of one batch above; goal selectors evaluating between your re-pin calls still see the conflicting value.

## Rule 4: `createMockPlayer` is NOT a `ServerPlayerEntity`

```java
// CRASHES: ClassCastException at runtime
// "class net.minecraft.test.TestContext$1 cannot be cast to class
//  net.minecraft.server.network.ServerPlayerEntity"
ServerPlayerEntity player = (ServerPlayerEntity) context.createMockPlayer(GameMode.SURVIVAL);
```

`createMockPlayer(GameMode)` returns an anonymous `TestContext$1` extending `PlayerEntity`. It has no server connection, no AdvancementTracker, no real inventory routing. Any code reaching for `getAdvancementTracker()`, `Criteria.*.trigger(player, ...)`, server-side inventory updates, or `ServerPlayNetworking.send(player, ...)` will crash or silently no-op.

For that, use:

```java
ServerPlayerEntity player = context.createMockCreativeServerPlayerInWorld();
```

This returns a real `ServerPlayerEntity` whose advancement tracker and server connection are wired enough for most criteria / inventory / packet tests.

If you only need a `PlayerEntity` (for `interactMob`, holding an item, being the closest player to a mob), `createMockPlayer(GameMode)` is fine. Cast carefully.

## Rule 5: Tests sharing static state must reset it per batch

Mods often carry JVM-global static maps mutated by gameplay (session registries, pending-interaction maps, and similar). A test that triggers one leaves state behind for later batches, and for tests running beside it. Production may clear such state on server stop; tests must reset proactively. In a `@BeforeBatch` for any batch that touches the state:

```java
@BeforeBatch(batchId = "play-mode")
public void clearSessionState(ServerWorld world) {
  ModSessions.clearActiveSessions();
  ModBlocks.clearPendingAssignments();
}
```

If clear-helpers don't exist yet, add them (preferred), use `setAccessible(true)` reflection on the static field, or scope the test so the state never gets set.

## Rule 6: Every mob a test spawns has its AI off

This is a hard rule with no exceptions. No test may depend on mob AI: never wait for a goal to start, a target to be picked, a path to be walked, or a mob to wander, sleep, flee or attack on its own. Goal selectors run on random timers and react to whatever is nearby, including other tests' blocks and entities, so a test that depends on AI passes locally and fails on CI.

Turn AI off on every mob as soon as you spawn it, including mobs that are only there as a target or scenery:

```java
final PetEntity pet = context.spawnEntity(ModEntities.PET, new BlockPos(0, 1, 0));
pet.setAiDisabled(true);
```

On 1.21.1, `setAiDisabled(true)` makes `MobEntity.canMoveVoluntarily()` false, which skips `tickNewAi`: the goal and target selectors, navigation, and move, look and jump control. Gravity, `travel`, `move` and block collision still run, so the mob still falls, lands and touches blocks. DataTracker writes, `damage()`, `interactMob` and NBT all still work.

If the code under test spawns mobs of its own, turn their AI off too, for example by finding them with `context.getWorld().getEntitiesByClass(...)` over `context.getTestBox()` right after the call.

To test what a goal does, run it yourself on a mob whose AI is off. Build the goal, or take it from the mob, and call `canStart()`, `start()` and `tick()` in the order the selector would, asserting after each call. To test how a mob reacts to something, call the hook that reacts (Rule 11). Anything a goal decides from plain inputs belongs in a unit test on a pure helper (Rule 10).

### A tamed entity still needs an owner

Code that reads `getOwner()` sees null on a tamed mob with no owner. Wire one up when the code under test needs it:

```java
final ServerPlayerEntity owner = context.createMockCreativeServerPlayerInWorld();
pet.setOwnerUuid(owner.getUuid());
```

## Rule 7: Prefer declarative end-of-test assertions over `runAtTick(tickLimit - 1, ...)`

Fabric's canonical example uses:

```java
context.addInstantFinalTask(() ->
    context.checkBlock(new BlockPos(0, 2, 0), b -> b == Blocks.DIAMOND_BLOCK, "Expect diamond"));
```

The framework runs `addInstantFinalTask` at the end of the test and completes for you. No `complete()` call, no tick math, no race with goal selectors.

Other useful end-of-test helpers from `TestContext`:
- `expectBlockAtEnd(Block, BlockPos)` — final block-id check, declarative
- `expectEntityAtEnd(EntityType, BlockPos)` — final entity-near-pos check
- `expectEntityWithDataEnd(BlockPos, EntityType, Function<E,T>, T)` — final DataTracker check via Function

Use these when you're verifying steady-state. Use `runAtTick` + imperative `assertTrue` when you're verifying a transition mid-test, and follow Rule 13.

## Rule 8: `maxAttempts` does not retry anything under `runGametest`

`@GameTest(maxAttempts = 3, requiredSuccesses = 1)` reads like a flake guard. On the 1.21.1 headless `TestServer` that `runGametest` and CI use, it is not one. A failed first attempt fails the run, whether or not a retry is queued:

- `TestServer.setupServer` builds its `TestSet` by copying `TestRunContext.getStates()` once, at startup.
- When a test fails, `StructureTestListener.onFailed` calls `TestRunContext.retry`, which adds a copy of the state to the context's own list. The `TestSet` listener's `onRetry` does nothing, so the copy never joins the `TestSet`.
- `TestSet.isDone()` compares completed tests against the original count, and `getFailedRequiredTestCount()` counts the failed first attempt. `TestServer.tick` stops the server once the original set is done and reports failure if any required test failed.

So do not use `maxAttempts` or `requiredSuccesses`. When a test races goal selectors, navigation, or tick ordering, make it deterministic instead: turn mob AI off (Rule 6), freeze the world clock (Rule 3), give it its own batch, or wait for the result with one chain of steps (Rule 13). If a test is still flaky, fix it or track it in an issue rather than masking it.

## Rule 9: One assertion theme per test, named after what fails

Bad:

```java
@GameTest
public void wakeUpFromBedClearsSleepingFlag(TestContext context) {
  // ... sets up sleep
  // ... asserts entity is sleeping at tick 50
  // ... wakes entity
  // ... asserts entity is not sleeping
  // ... asserts COMMANDED_TO_SLEEP is cleared
  // ... assumes the world clock is night for 50 ticks straight
}
```

If this fails at "should still be sleeping at tick 50" you don't know whether the sleep flag was wrong or a goal woke the entity. Split it:

```java
@GameTest void startSleepingInBedSetsSleepingFlag(...)           { ... }
@GameTest void startSleepingInBedClearsCommandedToSleepFlag(...) { ... }
@GameTest void wakeUpClearsSleepingFlag(...)                     { ... }
@GameTest void wakeUpKeepsCommandedClearedAfterCommand(...)      { ... }
```

Smaller tests are easier to keep deterministic.

## Rule 10: Unit tests are the base of the testing pyramid, gametests are the top

Unit tests are not optional. They are the base of the pyramid: every piece of logic gets parameterised JUnit tests that call its class's public methods, with dependencies mocked, and cover lots of cases, including edge cases, variants, and error paths.

Gametests are a separate decision at the top of the pyramid. Gametest spins up an integrated server and a real `ServerWorld`, which is expensive, so a suite should have far fewer gametests than unit tests. Gametests cover happy paths: what a player does with the feature in a normal game, in a running world. They do not need to be exhaustive, but together they should be representative of a player's gameplay experience. In general a feature should have very few gametests. Do not spend time adding and refining lots of gametests at the expense of work that adds value to the mod; edge cases and variants belong in unit tests.

Unit tests cover all behaviour that needs no ticking world, such as resolvers, calculators, mappers and state changes on a class with a mocked world. The standards list what a unit test never checks: files and their contents, constants, and anything the compiler enforces. A gametest never checks those either.

These go under `src/test/java/...`. Prefer `@ParameterizedTest` data providers over copy-pasted per-variant test methods.

### Bootstrapping registries for unit tests

For tests of a class that uses the vanilla registries or the mod's own JVM-global static maps, a JUnit 5 extension that touches just enough of Minecraft's static init works well: populate `Registries.SOUND_EVENT` and `Registries.BLOCK` and trigger every registration class's static `Registry.register(...)` calls, then apply it once per test class with `@ExtendWith(...)`. Note the unit-test classpath may need an access widener entry for `RegistryEntry$Reference#setRegistryKey` so `Bootstrap.initialize()` runs in a plain JVM.

### What still has to live in gametest

With `fabric-loader-junit` on the test classpath, unit tests run inside Fabric's class loader, so `Items`, `Blocks`, `EntityType` and entity classes load after `Bootstrap.initialize()`. Test logic that uses them in a unit test. In a repo without it, `Items` and `EntityType` fail to initialise in a plain JVM: add the dependency to the `test` source set rather than moving the test into a gametest.

A gametest is still needed for anything that uses a running world:

- Tag membership (`state.isIn(BlockTags.AXE_MINEABLE)` needs the server's data loaded)
- Spawning an entity, or behaviour that reads or changes its world. A simple entity can be built with a null world in a unit test, and `World` and entities can be mocked
- Goals run by hand on a mob whose AI is off (Rule 6), navigation paths, multi-tick state, anything that needs a real `ServerWorld`

## Rule 11: Assert what the AI would act on

Rule 6 bans tests that depend on mob AI. This rule is how to test an AI-driven feature without it. A test that waits for a villager, mob, or pet to choose to do something is flaky: on CI it times out with "Didn't succeed or fail within N ticks" instead of failing with a message.

Why AI-driven tests fail on CI and pass locally:
- **Tests in a batch sit close together.** The framework places them a few blocks apart, well inside the range a villager searches for a job site or a mob for a target. A villager in one test can claim another test's workstation.
- **Random goal timers.** Job site searches, wandering and target selection fire on random intervals, so the same test takes a different number of ticks each run.
- **Retries hide it.** `maxAttempts` does nothing under `runGametest` (Rule 8).

Assert what the AI would act on, and drive any movement yourself:
- **Jobs and workstations:** assert the block is the profession's workstation, through `profession.acquirableWorkstation().test(PointOfInterestTypes.getTypeForState(state).orElseThrow())`, and that no other job site is in reach. Don't wait for the profession to change.
- **Reaching a place:** ask the navigation for a path with `entity.getNavigation().findPathTo(pos, range)` and check where it ends. It returns null until the mob is on the ground, so wait a few ticks after spawning. `Path.reachesTarget()` is false when the target is a solid block, so check the end node's distance instead.
- **Moving through something:** step the entity yourself with `entity.move(MovementType.SELF, step)` each tick. Collision runs exactly as it does for a walking mob, with no goal selector in the way.
- **A hit, a sighting, or a sound:** call the hook that reacts to it with the entity placed where it needs to be. Don't wait for the mob to decide to act.

An entity that only has to stand inside a block, so that the block's collision fires, needs nothing more: block collision still runs with AI off.

## Rule 12: Never generate many chunks in one tick

A test that builds or loads a lot of world far from the structure, such as whole generated structures through `world.getChunk`, must spread that work across ticks. The server only unloads chunks between ticks. When every test in a batch builds all its world in its first tick, thousands of chunks pile up half generated. The tests can still pass, but on 1.21.1 the server can then get stuck in `MinecraftServer.shutdown` on "Saving worlds", retrying chunk unloads that never finish. On CI that hangs the job until it hits its time limit.

Schedule one piece of work every few ticks, and complete the test after the last one:

```java
int step = 0;
for (final Site site : sites) {
  context.runAtTick((long) step * 5, () -> buildCheckAndRemove(context, site));
  step++;
}
context.runAtTick((long) step * 5, context::complete);
```

To prove a fix, run the batch alone with the heap capped to the CI runner's default (about 1.75 GB on a private-repo runner) and check that the log ends with "All dimensions are saved".

## Rule 13: One chain of waits per test

A scheduled step can run late. `GameTestState` keeps its pending steps in a hash map and walks it once a tick. The walk visits as many entries as the map held when it began. If a step schedules another step during the walk, the added entry can use up a visit, and a step that is due gets missed until a later tick. A polling loop schedules a step every tick, so it can delay any other step waiting beside it. The result is a rare failure that looks like a bug in the mod.

So a step that schedules more steps, polling loops included, must be the only thing pending when it runs. Start the next wait inside the callback of the one before it:

```java
// WRONG: the loop can delay the check until the lamp is already back on
context.waitAndRun(JAM_TICKS - 20, () -> context.assertFalse(lit(context), "Still jammed"));
pollUntil(context, () -> lit(context), context::complete);

// RIGHT: one step pending at a time
context.waitAndRun(JAM_TICKS - 20, () -> {
  context.assertFalse(lit(context), "Still jammed");
  pollUntil(context, () -> lit(context), context::complete);
});
```

Several steps scheduled up front are safe as long as none of them schedules anything while another is pending. `runAtEveryTick` counts as pending until the tick limit. To check something every tick and then poll, schedule the checks in a loop that stops before the tick where the polling starts.

**Shared helpers hide steps.** A helper that calls `runAtEveryTick` or `waitAndRun` leaves steps pending in every test that uses it, so read what each helper schedules before adding a wait beside it. The usual culprit is a helper that ticks a test player, since a `ServerPlayerEntity` with no client never runs `playerTick()` by itself. Tick those players from one `ServerTickEvents.END_SERVER_TICK` listener in the shared test player class, and drop each player once it is removed. That adds no steps to the test. Test steps run earlier in the same server tick, so a player acts on a step's changes in the tick they are made.

When searching a suite for this, follow helpers, static imports and callbacks passed into helpers, not just direct calls in the test class.

Before scheduling anything, ask whether the test needs time to pass at all:

- **How long something takes is a rule, so it belongs in a unit test** that moves the clock itself. The gametest waits for the result and nothing else. Do not add a "not finished yet" check that has to land in a gap of a few ticks.
- **If the effect is immediate, assert it straight after the call**, with no wait.
- **Wait for a result, never for a guessed tick.** Poll for the condition with a limit that fails with a message.

Never fix a late step with a longer wait or a wider limit, and never patch Minecraft's test runner.

## Annotation Reference

The full `@GameTest` annotation fields, decompiled from Yarn 1.21.1:

| Field | Default | Meaning |
|---|---|---|
| `templateName` | (required) | Structure id, e.g. `"<modid>:arena"` or `FabricGameTest.EMPTY_STRUCTURE` |
| `tickLimit` | 100 | Max ticks before timeout |
| `batchId` | `"defaultBatch"` | Batch name. Tests with the same batchId run at the same time, so give each test its own. Use the same name in `@BeforeBatch(batchId = ...)`. |
| `skyAccess` | false | If true, opens the top of the structure (sunlight, sky-spawning rules) |
| `rotation` | 0 | Rotate structure 0/90/180/270° |
| `required` | true | If false, failure does not fail the suite. Use this VERY sparingly |
| `manualOnly` | false | If true, skipped in `runGametest` and only runs via in-game `/test run` |
| `duration` | 0L | Extra setup ticks before user code runs |
| `maxAttempts` | 1 | Retry budget. Ignored by `runGametest` on 1.21.1; see Rule 8 |
| `requiredSuccesses` | 1 | Required passes within `maxAttempts` |

Related annotations:
- `@BeforeBatch(batchId = "X")` on an instance method `(ServerWorld) -> void` — runs once before batch X's tests
- `@AfterBatch(batchId = "X")` on `(ServerWorld) -> void` — runs once after batch X's tests
- `@CustomTestProvider` on a method returning `Collection<TestFunction>` — dynamically generate tests (this is what Mojang docs call `@GameTestGenerator`; Yarn renames it)

## TestContext Method Reference

Stable, useful, decompiled from Yarn 1.21.1. Method signatures with `(BlockPos)` accept structure-relative positions unless noted; signatures with `(int, int, int)` are also relative.

### Coordinates
- `getWorld() -> ServerWorld`
- `getAbsolutePos(BlockPos) -> BlockPos`
- `getRelativePos(BlockPos) -> BlockPos`
- `getAbsolute(Vec3d) -> Vec3d`
- `getRelative(Vec3d) -> Vec3d`
- `getTestBox() -> Box` — bounding box of structure
- `getRotation() -> BlockRotation`
- `forEachRelativePos(Consumer<BlockPos>)`

### Spawning
- `spawnEntity(EntityType<E>, BlockPos) -> E`
- `spawnEntity(EntityType<E>, Vec3d) -> E`
- `spawnEntity(EntityType<E>, int, int, int) -> E`
- `spawnEntity(EntityType<E>, float, float, float) -> E`
- `spawnMob(EntityType<M>, BlockPos) -> M`
- `spawnItem(Item, BlockPos) -> ItemEntity`
- `spawnItem(Item, float, float, float) -> ItemEntity`

### Players
- `createMockPlayer(GameMode) -> PlayerEntity` — NOT a ServerPlayerEntity
- `createMockCreativeServerPlayerInWorld() -> ServerPlayerEntity` — REAL server player, use for advancements/inventory

### Blocks
- `setBlockState(BlockPos, BlockState)` / `setBlockState(BlockPos, Block)`
- `setBlockState(int, int, int, BlockState)` / `setBlockState(int, int, int, Block)`
- `getBlockState(BlockPos) -> BlockState`
- `getBlockEntity(BlockPos) -> T`
- `removeBlock(BlockPos)`

### Time
- `useNightTime()` — one-shot `setTime(13000)`
- `setTime(int)` — one-shot `world.setTimeOfDay(int)`

### Scheduling
- `runAtTick(long absoluteTick, Runnable)` — schedule code at this tick
- `waitAndRun(long relativeTicks, Runnable)` — wait then run
- `runAtEveryTick(Runnable)` — every tick
- `addTask(Runnable)` — queue for next tick
- `getTick() -> long` — current tick

### End-of-test (preferred)
- `addFinalTask(Runnable)` — runs at end of test
- `addInstantFinalTask(Runnable)` — runs immediately at test's natural end
- `addFinalTaskWithDuration(int, Runnable)` — runs at end + ticks
- `expectBlockAtEnd(Block, BlockPos)`
- `expectEntityAtEnd(EntityType, BlockPos)`
- `dontExpectEntityAtEnd(EntityType, BlockPos)`
- `expectEntityWithDataEnd(BlockPos, EntityType<E>, Function<E,T>, T)`

### Imperative assertions
- `assertTrue(boolean, String)` / `assertFalse(boolean, String)` / `assertEquals(N, N, String)`
- `checkBlock(BlockPos, Predicate<Block>, String)`
- `checkBlockState(BlockPos, Predicate<BlockState>, Supplier<String>)`
- `checkBlockEntity(BlockPos, Predicate<T>, Supplier<String>)`
- `expectBlock(Block, BlockPos)` / `dontExpectBlock(Block, BlockPos)`
- `expectEntity(EntityType)` / `dontExpectEntity(EntityType)`
- `expectEntityAt(EntityType, BlockPos)` / `dontExpectEntityAt(EntityType, BlockPos)`
- `expectEntityAround(EntityType, BlockPos, double radius)`
- `expectEntityWithData(BlockPos, EntityType<E>, Function<E,T>, T)`
- `expectEntityHasEffect(LivingEntity, RegistryEntry<StatusEffect>, int amplifier)`

### Lifecycle
- `complete()` — mark test complete (required unless using a `*Final*` or `*AtEnd` pattern)
- `getTick() -> long`

### Interactions
- `useBlock(BlockPos)` / `useBlock(BlockPos, PlayerEntity)` / `useBlock(BlockPos, PlayerEntity, BlockHitResult)`
- `useStackOnBlock(PlayerEntity, ItemStack, BlockPos, Direction)`
- `pushButton(BlockPos)` / `toggleLever(BlockPos)`
- `putAndRemoveRedstoneBlock(BlockPos, long ticksAlive)`
- `startMovingTowards(MobEntity, BlockPos, float speed) -> TimedTaskRunner`
- `setEntityPos(MobEntity, float, float, float)`
- `setBiome(RegistryKey<Biome>)`

### Cleanup
- `killAllEntities()` / `killAllEntities(Class)`

## Proven Patterns

### Pattern: pure DataTracker contract test (no AI needed)

```java
@GameTest(templateName = FabricGameTest.EMPTY_STRUCTURE, tickLimit = 20)
public void collarColorPersistsAcrossWakeUpCycle(TestContext context) {
  final PetEntity pet = context.spawnEntity(ModEntities.PET, new BlockPos(0, 1, 0));
  pet.setAiDisabled(true);
  pet.setTamed(true, true);
  pet.setCollarColor(DyeColor.LIME);

  pet.startSleepingInBed(context.getAbsolutePos(new BlockPos(0, 1, 0)));
  pet.wakeUp();

  context.assertTrue(pet.getCollarColor() == DyeColor.LIME, "Collar color must survive wake cycle");
  context.complete();
}
```

### Pattern: multi-tick test on a real arena

```java
@GameTest(
    templateName = "<modid>:arena",
    batchId = "sleep-stays-in-position",
    tickLimit = 200)
public void commandedSleepPetStaysInPositionAcrossMultipleTicks(TestContext context) {
  final BlockPos relBedPos = new BlockPos(0, 1, 0);
  final BlockPos absBedPos = context.getAbsolutePos(relBedPos);
  context.setBlockState(relBedPos, ModBlocks.PET_BED.getDefaultState());

  final PetEntity pet = context.spawnEntity(ModEntities.PET, relBedPos);
  pet.setAiDisabled(true);
  pet.setTamed(true, true);

  context.runAtTick(10, () -> {
    pet.setAssignedBedPos(absBedPos);
    pet.commandToSleep(absBedPos);
    pet.startSleepingInBed(absBedPos);
  });

  context.runAtTick(100, () -> {
    final double dxz = Math.hypot(
        pet.getX() - (absBedPos.getX() + 0.5),
        pet.getZ() - (absBedPos.getZ() + 0.5));
    context.assertTrue(dxz < 0.05, "Sleeping pet should stay on bed X/Z center, dxz=" + dxz);
    context.complete();
  });
}
```

### Pattern: time-dependent test with batch-wide daylight freeze

```java
public final class SleepBehaviorGameTest implements FabricGameTest {
  @BeforeBatch(batchId = "sleep-wakes-at-sunrise")
  public void freezeDaylight(ServerWorld world) {
    world.getGameRules().get(GameRules.DO_DAYLIGHT_CYCLE).set(false, world.getServer());
  }

  @GameTest(
      templateName = "<modid>:arena",
      batchId = "sleep-wakes-at-sunrise",
      tickLimit = 100)
  public void commandedSleepAutoWakesAtSunrise(TestContext context) {
    // setup ...
    context.runAtTick(10, () -> context.setTime(13000));   // pinned by daylight freeze
    context.runAtTick(50, () -> context.setTime(1000));    // pinned
    context.runAtTick(55, () -> {
      context.assertTrue(!pet.isSleepingInBed(), "Sleeping pet should wake at sunrise");
      context.complete();
    });
  }
}
```

### Pattern: advancement-criterion test needing a real server player

```java
@GameTest(templateName = FabricGameTest.EMPTY_STRUCTURE, tickLimit = 20)
public void tamingUnlocksBestFriend(TestContext context) {
  final ServerPlayerEntity player = context.createMockCreativeServerPlayerInWorld();
  final PetEntity pet = context.spawnEntity(ModEntities.PET, new BlockPos(0, 1, 0));

  Criteria.TAME_ANIMAL.trigger(player, pet);

  final AdvancementEntry bestFriend = context.getWorld().getServer()
      .getAdvancementLoader()
      .get(Identifier.of(MyMod.MOD_ID, "best_friend"));
  context.assertTrue(
      player.getAdvancementTracker().getProgress(bestFriend).isDone(),
      "Taming should unlock best_friend");
  context.complete();
}
```

### Pattern: collapsing per-variant duplication with `@CustomTestProvider`

```java
@CustomTestProvider
public Collection<TestFunction> spawnsCorrectlyPerVariant() {
  return VariantTestData.getAllVariants().stream()
      .map(data -> new TestFunction(
          "spawns-correctly-" + data.variant().serializedId(),
          "entitycoretest.spawnscorrectly." + data.variant().serializedId(),
          FabricGameTest.EMPTY_STRUCTURE,
          /* tickLimit */ 20,
          /* setupTicks */ 0L,
          /* required */ true,
          ctx -> testEntitySpawnsCorrectly(ctx, data)))
      .toList();
}
```

The annotation is `net.minecraft.test.CustomTestProvider` in Yarn 1.21.1. Most Mojang-mapped / Forge tutorials call it `@GameTestGenerator` — same concept, different name.

When several behaviors fan out across the same variant list, factor the `Stream → map → TestFunction → toList` boilerplate into one `generatePerVariant(behavior, tickLimit, body)` helper per class and have each `@CustomTestProvider` delegate to it. Use a class-private `@FunctionalInterface` (`PerVariantBody(TestContext, VariantTestData)`) so generator call sites can pass method references without explicit casts. Keep the test-data type non-generic and construct it from the mod's variant presets.

When the contract differs per variant (e.g. one variant has no sound so the assertion flips to "must NOT play"), branch inside the generator body on the data (`data.expectedSound() == null`) rather than on the variant identity. The null-check stays correct for any future variant and keeps the test-data type as the single source of truth.

## Registration

After authoring any new gametest class, register it in `src/main/resources/fabric.mod.json`:

```json
"fabric-gametest": [
  "com.example.mymod.gametest.ExistingGameTest",
  "com.example.mymod.gametest.YourNewTestClass"
]
```

Unregistered test classes silently do nothing. The `runGametest` task loads only entries listed here.

## Running

```bash
./gradlew runGametest --no-daemon
```

Reports land at `build/gametest-results.xml` (JUnit-style XML). To debug a single class:

```bash
./gradlew runGametest --no-daemon 2>&1 | grep -E "GAME TESTS|required tests|<failure"
```

Run the same task in CI on every PR so the suite gates merges. Guard every CI job so a stuck run can never use hours of runner time:

- Give every job `timeout-minutes: 20`, or more only when the job runs several long steps in a row, such as a release.
- Give the `Run gametests` step its own `timeout-minutes`, shorter than the job's. When a step limit fires the job fails, so `if: failure()` log uploads and test report steps still run. When only the job limit fires, GitHub cancels the job and skips them.
- Add `vmArg "-XX:+ExitOnOutOfMemoryError"` to the `gametest` run config in `build.gradle`. Without it a server that runs out of memory keeps running in a broken state instead of exiting.

## Common Failures and Their Causes

| Failure | Likely cause | Fix |
|---|---|---|
| `TestContext$1 cannot be cast to class ...ServerPlayerEntity` | Used `(ServerPlayerEntity) createMockPlayer(...)` | Use `createMockCreativeServerPlayerInWorld()` |
| "still sleeping" / "auto-sleep" assertion fails sometimes | World clock drifted across the assertion window | Freeze `DO_DAYLIGHT_CYCLE` in `@BeforeBatch` |
| Entity not at expected position after >20 ticks | Entity wandered (AI on) or fell into the void (EMPTY_STRUCTURE has no floor) | Turn its AI off (Rule 6) and use an arena template |
| Sleep flag asserted true after `damage()` call but it's false | An auto-sleep goal re-slept the entity the very next tick | Turn its AI off (Rule 6) |
| A commanded flag asserted true after the action completes | Production intentionally clears it once the action lands | Test the transition (was true, now false) |
| Test passes sometimes, fails sometimes, no obvious cause | Cross-test contamination on world clock or static maps | Give each test its own `batchId`; clear static state in `@BeforeBatch` |
| A block you "removed" is still there, but only for fluids | `removeBlock` sets the pos to its own fluid state, so removing water re-places water | `setBlockState(pos, Blocks.AIR)` |
| A test passes locally and times out on CI waiting for a villager or mob to act | The test waits on NPC AI: random goal timers, or another test's blocks in reach | Turn AI off, assert the condition the AI acts on and drive movement yourself (Rules 6 and 11) |
| A test that waits for background work times out on CI only | The test server runs ticks as fast as it can, so a tick limit can run out while the work is still going | End the test when the work reports it is done, and fail at once if the result is wrong |
| A "still locked" or "not yet" check fails once in many runs | A polling loop ran beside the check and made it run late | One chain of waits, or move the timing to a unit test (Rule 13) |
| An entity is never rained on no matter how you set the weather | The framework roofs every structure with barriers unless the test opts out | `@GameTest(skyAccess = true)`, and remember weather is world state so pin it per batch |
| Every test passes, then the job hangs on "Saving worlds" until its time limit | The tests generated thousands of chunks in a single tick, and shutdown can't unload them | Spread the work across ticks (Rule 12) |

## Skills you should use alongside this one

- `run-tests` — running the gametest suite, looking at reports
- dev-workflow `worktree` + `pr` — when shipping changes to gametests

## Don't

- Don't use `world.spawnEntity`/`world.setBlockState` inside a gametest class.
- Don't cast `createMockPlayer(...)` to `ServerPlayerEntity`.
- Don't rely on `useNightTime()`/`setTime(...)` as persistent pins.
- Don't let any test depend on mob AI. Every mob a test spawns gets `setAiDisabled(true)`; see Rule 6.
- Don't use `maxAttempts` as a flake guard. `runGametest` fails on the first failed attempt; see Rule 8.
- Don't skip unit tests. Every piece of logic gets parameterised JUnit tests under `src/test/java`; see Rule 10.
- Don't write gametests beyond a feature's core happy paths and the occasional edge case or complex interaction that needs one; see Rule 10.
- Don't generate many chunks in one tick; see Rule 12.
- Don't run two waits side by side when either schedules more steps, and don't patch Minecraft's test runner; see Rule 13.
- Don't ship a new gametest class without adding it to `fabric.mod.json`.
