---
name: pm-playtest-review
description: Play a Minecraft mod and judge it as a product manager would judge a game, then write the findings up as a review document with questions for the owner. Covers the gameplay loop, balance, models, animation, sound design, polish, and whether it meets the bar of a current AAA game. Use when asked to act as a product manager for a mod, to review how a mod plays, looks and sounds, to ask whether it is fun, balanced or finished, or for a feedback document to review together before making tickets. For finding bugs in one feature use `playtest`, and for proving one change use `scripted-qa`.
---

# PM Playtest Review

Act as the product manager of the mod. Treat it as a game in its own right that happens to be built
inside Minecraft, not as a mod that adds some items. "It works" is the starting point, not the
result. The question is whether a player would enjoy it, and what stops it from being great.

It is a game of its own within the Minecraft universe, so it must also fit seamlessly into Minecraft
lore. Anything that feels like it came from a different world is a finding, however good it is alone.

The output is a review document with findings, questions and prioritised gaps. The owner reads it,
answers, and only then are tickets considered.

**Do not fix code and do not create tickets during this skill.** The findings are for a
conversation first.

## What to judge

Answer every one of these. Each gets a rating (Strong, Good, Weak) and evidence in the document.

| Question | What to look at |
|---|---|
| **Does the gameplay loop play well, or is it boring, clunky or underdeveloped?** | What the player does minute to minute, empty stretches, extra clicks, whether the reward makes them want another go |
| **Is it well balanced?** | Rewards against prices, effort and risk, damage and health, how early strong items arrive, travel distances, whether each choice has a reason to exist |
| **Are the models up to par?** | Silhouette, detail, scale in the hand, first person, third person and in the world, whether the set looks like one artist made it |
| **Are the animations clean?** | Start, middle and end of each action, in first and third person. Note every action with no animation at all |
| **How is the sound design?** | Which actions are silent, which reuse vanilla sounds, what repeats too often, whether distance and importance are right |
| **Does the world react?** | Whether mobs, blocks, the interface and lighting respond in a believable way to what the player just did |
| **Does it fit seamlessly within Minecraft lore?** | Whether its story, mobs, structures, items, names and materials feel like they belong in the Minecraft world, and whether the art and sound sit naturally beside vanilla |
| **Can a new player learn it?** | First use of each block and screen with no outside help, empty screens, errors with no explanation |
| **Is the interface clear?** | Wording, clipped text, readouts that disagree with what is happening |
| **Does it meet the bar of a AAA game released this year?** | One honest yes or no for the whole game, then the few gaps that decide it |

Look at the details as a PM would, not only at whether the basic functionality works. Add rows for
what makes this mod special: companions, building, storage, vehicles, horror, crew play.

## Keep it cheap

The aim is enough play to judge the game, not full coverage. Playtest as much as you need and stop
when more play would not change the findings.

- **Pick 4 to 6 scenes before launching**, per **Plan**. Leave the rest out on purpose and list it
  as not covered.
- **Send whole scenes as one batch** and predict several steps ahead. One command per turn is the
  biggest waste.
- **Read pictures as contact sheets**, 12 to 20 frames in one image. Open a full frame only when a
  detail needs it.
- **Filter sounds.** Never use a filter that matches everything: ambient blocks and mob steps fill
  the context. Start with the mod's own namespace.
- **Read numbers from the data files**, not from play. Loot tables, trades, recipes and weapon stats
  answer most balance questions in one command.
- **Use commands for setup**, such as gear and travel, when the trip is not what is being judged.
  This is the one place this skill relaxes `playtest`'s rule against cheats. Disclose it, and never
  claim anything about progression time that was skipped.
- **Do not chase root causes.** One look at the code to confirm a finding is enough.
- **After three failed tries at one scene, move on** and list it as not covered.
- Do it yourself in one session. Agents that did not see the game cannot judge it.

## Workflow

### 1. Open the document

Create it first so the owner can follow along. Use Claude Docs when it is available, with a
placeholder for each section in **The document**. Otherwise write a markdown file and hand it over.
Share the link once.

### 2. Plan

Read, quickly:

- The README and the product requirements document, for what the game promises
- Open issues on the board (`gh issue list --state open --limit 200 --json number,title`), so known
  work is never reported as a discovery
- Loot tables, trades, recipes and stats, for balance
- `sounds.json`, for sounds that point at `minecraft:` events, and the item and entity data, for
  actions with no sound set at all

Then choose the scenes. A good default set:

1. **First contact.** A new player finds or crafts the first thing with no help.
2. **The core loop**, start to payoff, once.
3. **When it goes wrong.** Get caught, lose the fight, use the wrong item, break the plan.
4. **The show reel.** Every held item in first person, a few in third person, every mob in a row.
5. **The biggest set piece**: the largest structure, boss or machine.
6. **The screens**, each opened as a new player would find it, empty and filled.

### 3. Set up

Use the `playtest` skill's driver and rules, in a throwaway worktree. Never commit the driver.

- Copy the templates, register the driver, compile, then launch in the background.
- Send batches and stop the client with `scripted-qa`'s `scripts/qa.sh`. Build contact sheets with
  its `scripts/sheet.py`.
- `newworld <name> <seed>` makes the world. Keep the master volume just above zero.

### 4. Play

Judge each moment as it happens and write the finding down with its evidence straight away: the
exact message, number or picture name.

**Animation.** Queue `burst <name> <count> <everyTicks>` right before the action. Use every tick for
fast actions such as a shot, and every 4 or 5 ticks for slow ones. Press F5 twice for the front view.
The first four or five
frames show the pose before the action, so take at least 16 for a shot. If no frame differs from the
idle pose, the animation is missing.

```
burst fire 16 1
tap attack
wait 20
burst reload 10 5
key r
wait 60
```

**Sound.** Set `sounds <modid>|<library ids>|hurt|explode`, do the action, and read which events
played. An action that logs nothing is a candidate for silence. Before reporting
it, run `cmd playsound minecraft:block.note_block.bell master @s` with `bell` in the filter to prove
the log is working, then confirm the missing sound in the data.

**Models.** Put each item in the hand with `item replace` and take one frame each. Line the mobs up
with `summon <mob> ~-4 ~ ~1.5 {NoAI:1b,Rotation:[-90f,0f]}` and take one frame of the row. Clear
grass and trees first and set the time to day.

**World reaction.** Do the loudest or rudest thing possible in the middle of the set piece, then
watch what everyone does for ten seconds.

**Feel.** After each scene, write one line on where you were bored, confused or impressed.

Things that waste a run:

- Read the control hints on screen before testing an item. Its use and attack may be swapped.
- `hotbar` counts from 1 and `inv` counts from 0. Check what is held with `world`.
- `facee` can report a target that is behind a pillar or in tall grass. Look at the picture before
  calling a miss a bug.
- `goto` walks in a straight line. Teleport past terrain and disclose it.
- Loop over names in a `bash` script. `zsh` does not split a plain variable into words.
- Copy the pictures you want to keep out of the worktree before removing it, and give each scene its
  own names so a later burst does not overwrite an earlier one.

### 5. Check the findings

- Confirm each finding in code or data once. Say "likely" when the cause is not proven.
- Recount every number and every name in the document against its source.
- Check each gap against the full text of the closest open issue, not only its title.
- Separate faults of the test driver from faults of the game. A character who stood still behind a
  pillar did not have a fair fight.
- Balance seen in one world or one fight is a first impression. Say so.

### 6. Write it up

Fill the document, add two or three pictures that prove the main points, and read it once from top
to bottom.

### 7. Clean up

Stop the client, confirm it is gone, remove the worktree, and confirm the main checkout is clean.

### 8. Hand over

Reply with the link, the verdict, what is good, the biggest gaps, what was not tested, and the one
question that matters most. Create tickets with the dev-workflow `create-issue` skill only after the
owner has answered.

## The document

Plain words and short sentences. The first sentence of each section is its point.

| Section | Contents |
|---|---|
| **Verdict** | Yes or no on the AAA bar in the first sentence, the ratings table, the three biggest gaps |
| **What was played** | Scenes, what was set up by command, and an honest **Not covered** list. Say if sound was judged from logs and animation from still frames |
| **Gameplay loop and balance** | What works, then what does not, each with its number or quoted message |
| **Models, animation and sound** | The same, with pictures. Name the best work in the game as the standard for the rest |
| **Questions for you** | 5 to 8 numbered decisions only the owner can make, each with a recommendation and a short reason |
| **Gaps to consider for tickets** | A table in priority order: gap, and whether it is already on the board (issue number), partly, or new |

A good question changes what gets built: feel before content, how hard the game should be, how
generous rewards are. Never ask what the code, the requirements or the board already answers.

Order gaps by how much a player would notice, not by how easy they are to fix. Praise is part of the
review: the owner needs to know what to protect.

## Checklist

- [ ] Every question in **What to judge** has a rating and evidence
- [ ] The AAA question has a plain yes or no
- [ ] Commands, teleports and skipped progression are disclosed
- [ ] The **Not covered** list is complete
- [ ] Planned work is marked with its issue number, not reported as new
- [ ] Each question has a recommendation
- [ ] No code changed, no tickets created
- [ ] Client stopped, worktree removed, main checkout clean

## Related Skills

- `playtest`, the driver and the rules for driving real inputs
- `scripted-qa`, the batch sender, client stop command and contact sheet script
- `prd`, for what the mod promises
- dev-workflow `create-issue`, once the owner has reviewed the findings
