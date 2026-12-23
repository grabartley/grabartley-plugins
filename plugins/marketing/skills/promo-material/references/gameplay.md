# Recorded footage

Use this only when the user asked for in-game footage or a screen recording. Every other video, demos included, is 3D animation.

A demo shows a real feature working, recorded from the real product, with the same care for idea, sound and cutting as any other film. The recording is the star, and drawn shots may support it: a title, a diagram, a close-up of an item.

## Plan

Read the feature's issue or docs, then choose three to six things it does that a viewer can see. Plan a shot for each: what happens, where, and why it is fun to watch. Open on the best moment and explain it afterwards. Vary how demos are built: a challenge, a chain reaction, a comparison, one escalating scene or a small story all work better than a tour of features.

## Direct the scene

You are the creative director, so the place, the light and the action are yours to stage. The place is part of the story. A feature on a flat, empty field at noon looks like a test, however good the feature is. Design the scene before recording, as you would a film set, and write it into `treatment.md`:

- **Why here?** Pick the place where this feature matters most or looks most surprising: a drawbridge belongs on a castle under attack, a lantern in a cave, a sled on a mountain pass at dawn. Search the world for a striking real spot before building one.
- **What is going on?** Give the scene a small situation with something at stake, so the feature solves a problem, causes one or gets a laugh. Things should already be happening when the shot starts.
- **Depth.** Put something close to the lens, the subject in the middle, and a view behind it. Break up flat ground and straight walls with height, plants, paths, clutter and signs of use.
- **Light and weather.** Choose the hour and the sky for the mood: low sun, torchlight, fog, rain, snow, moonlight. Make the subject the brightest or most colourful thing in the frame.
- **Life.** Add movement that is not the feature: animals, villagers, smoke, water, falling leaves, a passing cart. Keep it from pulling the eye off the subject.
- **Colour.** Choose blocks, skins and props as one palette that sets the subject apart.
- **Camera with intent.** Low angles make things big, foreground passing the lens gives speed, a slow reveal gives scale. Find a composition for every shot, and do not point at everything from head height.

Change the place, hour, weather or situation from one demo to the next, and within a longer one. For an app or website, the same thinking applies: fill it with believable, characterful sample content that tells a story, never empty states or placeholder text.

Before the full take, record two seconds of each set-up and look at one large still. Ask whether someone would stop scrolling for that picture with no caption. If not, redesign the scene, not only the camera.

## Record

Record at the size of the output, and record vertical separately. Never crop it from landscape. Turn off menus, pop-ups and the product's own music.

- **Fabric mod**: use the recorder below. It moves a real camera, reports any repeated frame, and logs every sound.
- **Another game, app or website**: script the product if it can be scripted, or record the screen with the tools at hand. Hide personal details, notifications and other windows.
- **Footage from the user**: use it as it is.

Check each take with one sheet before cutting:

```bash
ffmpeg -i take.mp4 -vf fps=1,scale=320:-2,tile=8x4 -frames:v 1 sheet.png
```

### The Fabric recorder

1. Make a throwaway worktree with the `dev-workflow:worktree` skill and copy `run/` into it. Commit nothing from it, and remove it at the end.
2. Copy `<skill>/recorders/minecraft/DemoRecorder.java` into the client source folder, fix its package, and call `DemoRecorder.register();` from the client initializer. It is written for 1.21.1 with Yarn names, so adjust it for other versions.
3. Fill in the constants, `buildStage()` and `script()`. `PLACE`, `TIME`, `RAIN` and `BIOME` set the location and mood. `cut` starts a shot, `key` eases the camera to a new pose, and `at` runs an action on a game tick (20 per second). Keep the subject within 16 blocks of the camera, or its sounds are never sent. Commands such as `summon` run through `command()`, and the game log shows any that fail, so read it after the first short take.
4. In `run/options.txt` set `pauseOnLostFocus:false`, `onboardAccessibility:false`, `soundCategory_music:0.0` and `bobView:false`. Set `overrideWidth` and `overrideHeight` to the output size, halved on a high-density screen: the log prints the real size as `[DEMO] recording`. `fov` is stored as (degrees - 70) / 40, so `-0.5` is 50 degrees. Lower values make subjects larger and calmer.
5. Turn off recipe viewers. Before each take, restore a clean copy of the save, because a take leaves the player where the camera stopped.
6. Run `./gradlew runClient` in the background until the log says `[DEMO] DONE`. A take needs about five times its own length. If it reports many repeated frames, lower `TICK_RATE`.
7. Rebuild the take's sound, which also prints when each sound plays. Use `--skip` for strays such as a distant minecart:

```bash
python3 <skill>/recorders/minecraft/game_sound.py <takes>/take.mp4 --sounds <modid>=<repo>/src/main/resources/assets/<modid>/sounds
```

Two traps: mobs that must stay put need AI off, and a tall mob in the way stops a closing block before it visibly moves, so use a short one.

## Cut

Name takes in `promo.json`, then play them in a film:

```json
"footage": { "gate": "../takes/gate.mp4", "slowmo": { "file": "../takes/slow.mp4", "fps": 120 } }
```

```js
const clip = (await footage('gate')).fill(hud.w, hud.h);
overlay.add(clip);
return t => {
  Object.assign(state, { vignette: 0, rolloff: 0 });
  clip.at(track(t, [2, 14.0], [3, 18.0, ease.linear], [5, 20.0, ease.linear])).look(0.5, 0.4, 1.2);
};
```

- `at()` takes the time in the take, so `track()` sets the speed: this example runs at 4x for a second, then at 1x. `look(x, y, zoom)` crops in, and animating it gives punches and drifts.
- Jump to another part of a take, or to another take, with a new `shot()`. A jump inside a shot blurs across the cut.
- `card(clip)` puts footage on a panel in the 3D world, such as a phone or a monitor.
- Show the feature itself at about its real speed, because its feel is part of the pitch. Speed through the walk up to it, and cut dead time completely.
- Cut on the beat, on movement, or on a sound. The sound list from the recorder gives exact times.
- Keep a take's own sound at real speed: `effects.add(s.recording("../../../takes/gate.mp4", 18, 20), 3)`. Under a sped-up part, use music or a swoosh. Paths in `score.py` start from the film's folder.
- For slow motion, raise the recorder's `FPS` and give the clip the same `fps`.
- Save shake, zooms and big hits for one or two real impacts.
