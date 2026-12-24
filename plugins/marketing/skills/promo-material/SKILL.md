---
name: promo-material
description: Make promotional videos, GIFs and images for any software or product, such as a mod, plugin, game, app or library, including native TikTok posts, YouTube videos at 1440p or 1080p, Shorts, thumbnails and demos of features. Includes Old School RuneScape scenes made from the game's real maps and characters. Videos are 3D animation unless the user asks for something else, such as in-game footage. Use when asked for a promo, trailer, launch film, teaser, demo, showcase, TikTok, Short, GIF, banner, thumbnail or any other marketing visual.
---

# Promo Material

**You are the creative director.** The idea, the setting, the light, the camera, the pacing and the sound are your decisions, and creative direction matters more than anything else here. Have a point of view, make bold choices on purpose, and give every piece different ones. Hold the work to the standard of someone whose name is on it. The user's own requirements always win.

When you hand any part of this to another agent, tell it that it is the creative director of that part, and give it the treatment.

Every piece is written in code and rendered frame by frame, using the product's real assets, with its own voiceover, music and sound.

**Every video is clean, professional 3D animation, unless the user says otherwise.** This covers TikToks and videos that show how a feature works. Build the scenes from the product's real models and textures, light them, and animate them. Never use in-game footage or a screen recording unless the user asks for footage. A request for a gameplay video, a demo or an influencer-style post is not a request for footage: animate the gameplay in 3D.

`studio/` is the workshop: a renderer, a sound kit and a build script that checks what it makes.

## What to make

Take the kind, size, length, count and style from the request, and follow every requirement the user gives over anything below. Ask one question with these options only when the request does not say what kind of material it wants:

| Option | Default |
|---|---|
| Video | One film of about 25 s, 1920x1080 at 60 fps, with voiceover, original music and sound effects |
| TikTok | 9:16 at 1080x1920, 12 to 20 s, one post unless more are asked for, each with its own idea |
| Demo | About 30 s of one feature in use, in 3D animation, 1920x1080 at 60 fps |
| Recorded footage | Only when the user asks for footage: about 30 s, 1920x1080 at 60 fps, one feature |
| GIF | A 2 to 5 s loop, 800 px wide, 25 fps, under 10 MB |
| Image | 1920x1080 PNG |

A YouTube video is 1440p when asked for, 1080p otherwise. Defaults cover production only. They never decide the concept, look, pacing or music.

## 1. Learn the product

Always research the product in depth before thinking of an idea. The README is where this starts, not where it ends:

- Read the full docs, requirements, changelog and the real assets: models, textures, sounds, screenshots, logo.
- Read the code or data behind anything the piece may show, so you know exactly what happens, in what order, and what it looks like.
- Read the words the product itself uses, such as its dialogue, names, item text and error messages.
- Find what people do with it and how they feel about it: issues, reviews, comments, or using it yourself.

List the facts the piece may state, each with where it came from. Claim nothing else. Check licences on anything the product does not own, and add any disclaimer a platform or trademark owner requires.

Look for what is surprising, funny or beautiful about it, and for the situations it puts people in: what they want, what goes wrong, who gets in the way. That is the raw material for the idea. The facts are for you. They are never the script.

## 2. Find a new idea

Do this for every piece, including each post in a batch. Read [references/direction.md](references/direction.md).

1. Find earlier work: every `studio/films/*/treatment.md` under `<devDir>/*/.claude/tmp/promo/*/` (`github.devDir` from the `config` skill, default `~/dev`) and `~/Desktop/*/`, and any earlier videos the user points to.
2. Write three concepts that differ in kind, not in wording. Each names its hook, format, visual world or location, camera, pacing and sound.
3. Drop any concept that shares its hook, format or visual world with earlier work, or that would fit another product just as well.
4. Pick the strongest and write its treatment: the concept in two sentences, those choices, the script, and a shot list with times. Write the script by "Write the script" in [direction.md](references/direction.md). Mention the pick to the user in a line and carry on. Wait for an answer only if they asked to choose. Save it as `films/<film>/treatment.md` once the studio is set up, so the next piece can avoid it.

`studio/films/example` shows how the tools work. Never reuse its shots, colours, words or music.

## 3. Set up

Work in `<repo>/.claude/tmp/promo/<name>/`, once `git check-ignore` confirms the path is ignored. With no repo, use `~/Desktop/<name>/`. Copy `studio/` into it and run `npm install`. It needs Node 20 or newer, Chrome, ffmpeg, and Python 3 with numpy.

Check now that a voice is available, because the script's timing depends on it. Use a connected voice generator, such as ElevenLabs. Otherwise use `voice.py`, which needs the user's `GEMINI_API_KEY` in the environment. Never search other apps' settings for a key. With neither, tell the user, set `"voice": false` in `script.json`, and carry the words in captions.

Read [references/studio.md](references/studio.md) before writing a film. For TikTok, Shorts or YouTube, also read [references/platforms.md](references/platforms.md). Only when the user asked for footage, also read [references/gameplay.md](references/gameplay.md).

### Old School RuneScape only

Skip this unless the piece is Old School RuneScape animation, such as for a RuneLite plugin or a video about the game. Then read [references/osrs.md](references/osrs.md) before planning shots. The studio already exports the game's real maps, characters, emotes and chat-heads, finds clear camera spots, and has light, sky, grass and water that suit them, so no research into the game's files or look is needed.

## 4. Build

1. Check the script against "Write the script" in [direction.md](references/direction.md) once more, since a weak script cannot be saved by the render. Put the lines in `films/<film>/script.json`, make several voice takes, and cut the best one. Let the voice's real timing set the cuts.
2. Write `film.js`. Look at sheets of still frames early and often, before any full render.
3. Write `score.py` from nothing for this piece: its own tempo, key, instruments and structure.
4. Render a draft, do your own review as below, then render the outputs. After a fix, build again: only the shots that changed are rendered. After a fix to a model or a shared file, build every output, so covers and thumbnails get it too.

## 5. Review

The work goes through two reviews: yours, then one by someone who has never seen it. Nothing reaches the user until it passes both.

### Your review

Review as the creative director, not the person who built it. Look at the sheets as someone who has never heard of the product, then fix the three weakest moments. Repeat until none is embarrassing.

- **The first three seconds get the hardest look.** They are where these films tend to be weakest. Show the most striking thing in the first second, moving and in full colour. Any set-up is over by three seconds.
- Read the script on its own, start to finish. If it lists or explains features, or could be pasted into a README, rewrite it.
- If it is meant to be funny, play it at full speed and check the timing of every joke. Cut any joke that does not land or makes you wince.
- Each shot says one thing and is readable without sound.
- Words never cover the subject, and the subject never leaves the frame.
- Every setting is designed for this piece. A plain backdrop, an empty field or a default scene is a fail, unless being bare is the idea.
- Nothing pops, clips, floats, or sits still for no reason. Check at full size that everything standing touches the ground, and that everything held is a believable size and gripped by the hand.
- It would be hard to mistake this for the last piece you made.

`build.mjs` must print PASS for every output. It checks size, length, sound, file size, black frames, text outside the safe area, and that every spoken line is in the video. `mix.py` checks loudness and that every line stands clear of the music. Fix the film when a check fails, not the check.

### The fresh review

You cannot judge your own work fairly, because by the end you are looking for reasons it is finished. So start a new agent to review the final files. Do this for every film, image, thumbnail and GIF, and never use a fork, which knows everything you know.

1. Give it [references/reviewer.md](references/reviewer.md) to follow word for word, the full-size files under plain names such as `a.jpg`, the user's own words, three or more real examples of the same kind of work, and reference pictures of each character and object as the product itself shows it, with nothing you changed or added. Say nothing about your idea, your fixes, your doubts or how far along it is.
2. **Any FAIL blocks that file.** Fix every fault it found, and any note that makes the piece better, then review again with another new agent. Never argue a fault away, and never pass one on to the user as a weak point.
3. After three fails, the approach is wrong. Start that piece again another way, or drop it. When only one of two pieces passes, hand over one and say the other did not make it.

If you cannot start another agent, follow the same file yourself on crops of the full-size work, and tell the user that nobody else checked it.

## 6. Hand over

Send only files that passed the fresh review, with a smaller copy if one is over the 30 MB that phones accept. Run `heard.py` on that copy too. For a post, include `post.md` with its title or caption, description, tags and credits. Say in a few lines what the idea was, what was checked, anything that was dropped, and that the sound was measured and not heard. Keep the work folder so changes are quick.

## Rules

- Never list features, in the voiceover, the captions or the shots. Every script is a narrative written on purpose, and the features are seen happening inside it. Never reword a README or docs into a script.
- Show only what the product really does. Never fake a feature, review, number or quote.
- Never show the user something with a fault you know about. Fix it or leave it out.
- Do not generate pictures or footage with an AI model unless the user asks. The product's own assets are the point.
- Ask before downloading music, footage or fonts, giving the name, source, licence and size. Credit them in `post.md`.
- Never post, upload or publish anything. The user does that.
