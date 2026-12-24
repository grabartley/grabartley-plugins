# The studio

```
studio/
  promo.json            assets folder, font, brand, footage and the list of outputs
  films/<film>/
    script.json         length, voice direction and spoken lines with their times
    film.js             the shots
    score.py            music and sound effects
```

Add a folder under `films/` for each film. Delete `films/example` and its output once your own exists.

## Commands

Run these from `studio/`:

```bash
python3 voice.py <film> speak 4                 # four takes in films/<film>/vo/
python3 voice.py <film> cut vo/take2.wav        # split a take into lines and place them
python3 mix.py <film>                           # write mix.wav and check it
python3 heard.py <film> <video>                 # check every line is in a video
node build.mjs --only <output> --sheet 0,0.5,1  # still frames in sheet.png, with the safe area in red
node build.mjs --only <output> --draft          # a fast, rough render in its own -draft file
node build.mjs [--only <output>,<output>]       # final render, then PASS or FAIL
node build.mjs --only <output> --mux            # new sound on the last final render
```

A 25 s film takes several minutes, so run it in the background.

A build renders only the shots that look different from the last time that output was rendered. It draws every frame roughly first and compares it with the last render, so it notices any edit: to a film, a helper, a model, a texture or a line's timing. A shot that moves to another time counts as changed. A build that was stopped carries on where it left off. Editing `engine.js`, `stage.js`, `fingerprint.js` or `render.mjs`, or the output's size, `fps`, `samples`, `grain` or `margins`, renders everything again. Drafts and finals keep separate frames. To force a full render, delete `.work/<output>`.

One film renders at a time on the computer, because two at once slow each other down. A build in any studio folder waits its turn and says what it is waiting for. Still frames and `--mux` never wait.

`cut` accepts a take from any voice generator. If a line is split in the wrong place, give it `"source": [start, end]` in `script.json`. If a line runs a little too long, `"pace": 1.1` speeds it up without changing its pitch. Every line is brought to about the same loudness.

`mix.py` stops if the lines in `script.json` changed after the last `cut`, so read what `cut` prints before mixing. For a film with captions and no voiceover, set `"voice": false` in `script.json`. The lines still give captions their times.

The final build runs `heard.py` on every video with sound. It compares each line with its recording and fails if one is missing. Run it yourself on any copy made outside the build, such as a smaller one for a phone.

## Outputs

Each entry in `outputs` needs `name`, `film`, `file` and either a `preset` ([platforms.md](platforms.md)) or `type`, `width` and `height`.

| Key | Meaning |
|---|---|
| `type` | `video` (.mp4), `gif` or `image` (.png, .jpg, .webp) |
| `from`, `to` | Part of the film to use, in seconds |
| `at` | The moment an image shows |
| `fps` | 60 for video, 25 for GIF (10, 20, 25 or 50) |
| `maxMB` | The largest file allowed. Lowers the quality of .mp4, .gif, .jpg and .webp until it fits, and fails the rest |
| `transparent` | No background. Video must then be .webm or .mov |
| `audio`, `loop` | Set to `false` for a silent video, or a GIF that plays once |
| `samples` | Frames blended into each one: 24 for motion, 96 for images. More is smoother |
| `margins` | Safe area as `[top, right, bottom, left]`, where the short side of the frame is 1080 |

For a small GIF, use flat backgrounds, few colours and a still camera. Make the last frame lead into the first.

## Films

`film.js` exports a function that receives the stage and calls `shot(from, to, build)` for each shot. `build(world, overlay)` adds objects once and returns `t => { ... }`, which poses everything for that moment. Shots must join up exactly.

- `world` is an ordinary three.js scene, so any geometry, material, shader or loader works. `overlay` is flat, measured in units where the short side is 1080, with 0,0 in the centre.
- Text outside the safe area fails the build. Pass `bleed: true` to `text()` for decoration meant to run off the frame, never for words people need to read.
- Pose everything from `t` alone. Never use `Math.random`, clocks or values kept from the last frame: frames render out of order on several browsers. Use `random(seed)`.
- `state` holds the camera and light for the frame: `eye`, `look`, `fov`, `lens` (blur away from the focus), `focusDistance`, `roll`, `sun`, `softness`, `key`, `sky`, `ambient`, their colours, `shadow` (half-width of the shadowed area around `focus`), `vignette`, `fade`, `rolloff`, and the finishing touches `bloom` (glow around parts brighter than `bloomFrom`), `saturation`, `contrast` and `exposure`. It resets on every frame.
- `state.look` lands in the middle of the safe area. `safe` gives that area's `left`, `right`, `top`, `bottom`, `x`, `y`, `w` and `h`; `hud` gives the whole frame.
- `engine.background()` and `engine.wipe()` paint behind the world. For any other backdrop, build it in the scene.
- `choose(landscape, portrait)` picks a value by the shape of the frame, `cue(name)` is when a spoken line starts, and `line(name)` gives its `text`, `at`, `end` and when the `next` line starts.
- `engine.js` has easing, `track()` for keyframes and `random()`. Use `ease.linear` in `track()` for constant speed.

`kit.js` has shortcuts to use or ignore: `text`, `captions`, `drawing` (paint a canvas), `card`, `cursor`, `floor`, `block`, `voxels`, `Rope`, `Burst`, `footage`, `image` and `gltfModel`. `bedrock.js` loads Bedrock and GeckoLib models: `play([clip, seconds, weight], ...)` layers clips, and a clip written with Molang must be posed by hand through `bones`. Files in the `assets` folder load from `/assets/...`.

Change the font for the product: point `font.file` at a font file, and set `family` to match.

## Sound

`score.py` places sounds on `music`, `drums` and `effects` tracks, then calls `master()`. `synth.py` has a few instruments and effects as a start; write others with numpy when the style needs them. `load()` reads a single sound, such as one of the product's own, and `recording()` reads part of a song or a take in stereo. `beats()` finds a song's tempo and first beat.

`master()` lowers everything under the voice, sets the loudness to -14 LUFS, and fails if a line is hard to hear. Fix that by leaving space in the music under the words before turning anything down.

## Problems

- **The file is over the limit.** Set `maxMB`. Fine moving texture costs the most, so calm the background first.
- **Colours look dull on screens or logos.** Set `state.rolloff = 0` and `state.vignette = 0` for that shot. By default bright areas are softened as a camera would.
- **A model has a bright line where it meets the floor.** Set `shadowSide: THREE.FrontSide` on its material.
- **Shadows end in a straight line.** Raise `state.shadow` or move `state.focus` to the subject.
- **A voice service is busy.** Follow what its error says about trying again, and tell the user before switching to another one.
