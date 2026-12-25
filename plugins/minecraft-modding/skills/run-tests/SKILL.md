---
name: run-tests
description: Run and write tests for a Fabric Minecraft mod (unit tests, game tests, manual testing). Use when asked to test, run tests, write tests, or verify changes in a Fabric mod repo.
---

# Run Tests

Run unit tests, game tests, and manual tests for the mod.

## Config

Read per the dev-workflow `config` skill:
- `commands.format` / `commands.test` / `commands.compile`, defaults below
- `javaVersion`, default 21

## Quick Commands

```bash
# Apply code formatting
./gradlew spotlessApply

# Run selected unit tests
./gradlew test --tests <fully.qualified.ClassTest>

# Compile every source set, no tests
./gradlew assemble testClasses

# Manual testing
./gradlew runClient
```

## Test Types

| Test Type | Location | Run Command |
|-----------|----------|-------------|
| Unit Tests (JUnit 5) | `src/test/java/` | `./gradlew test --tests <fully.qualified.ClassTest>` |
| Game Tests | `src/gametest/`, or `src/main/java/.../gametest/` in older mods | CI only |
| Manual Tests | In-game client | `./gradlew runClient` |

## Java Toolchain

Ensure the configured Java version is active:
- **jenv**: `jenv local <version>`
- **SDKMAN**: `sdk use java <version>-amzn`

## Writing Tests

**Unit Test Example:**
```java
@ParameterizedTest
@CsvSource({"0, 20", "5, 25", "40, 40"})
void healthGrowsWithLevelUpToTheCap(final int level, final int expected) {
	final LevelSource levels = mock(LevelSource.class);
	when(levels.level()).thenReturn(level);

	assertEquals(expected, new PetHealth(levels).max());
}
```

**Game Test Example:**
```java
@GameTest(templateName = FabricGameTest.EMPTY_STRUCTURE)
public void entitySpawns(final TestContext context) {
	// Spawn and test entity behavior
	context.complete();
}
```

> **Before writing any gametest, invoke the `gametest` skill.** The framework
> has many sharp edges (relative vs world coordinates, time-of-day drift,
> `createMockPlayer` not returning a `ServerPlayerEntity`, `EMPTY_STRUCTURE`
> having no floor) that have cost real PRs. The `gametest`
> skill encodes the patterns that actually work for Yarn 1.21.1 + Fabric
> Gametest API v1 (2.0.5+) and is the authoritative reference.

## Test Workflow

Hard rule: never run the full unit or game test suite locally. CI runs both on every push. This follows the local checks in the dev-workflow `pr` skill. Before pushing:

1. `./gradlew spotlessApply`
2. `./gradlew test --tests <fully.qualified.ClassTest>` for each test class the change adds or changes, and for the tests of each class it changes
3. `./gradlew assemble testClasses`
4. `./gradlew runClient` for a manual check when behaviour changed

Fabric's game test runner for 1.21.1 cannot run a subset, so game tests run in CI only. Run a full suite locally only when the user asks for it.

## Related Skills

- `gametest`, required before authoring or editing any gametest
- `scripted-qa`, for verifying visible surfaces in the live client
