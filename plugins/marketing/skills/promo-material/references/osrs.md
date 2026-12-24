# Old School RuneScape

Use this only for Old School RuneScape animation: a RuneLite plugin, a video about the game, or a thumbnail in its style. It covers real maps, real characters and their emotes, lit like a modern 3D film.

Everything comes from the game files RuneLite keeps on this computer in `~/.runelite/jagexcache/oldschool/LIVE`. The exporter only reads them. If the folder is missing, ask the user to start RuneLite once.

## 1. Export maps and characters

The exporter needs Java 17 or newer and a Gradle wrapper. Any repo with a `gradlew` will do. List what the film needs in `studio/osrs-export/jobs.txt`:

```
# map <name> <centre x> <centre y> <radius>
map lumbridge 3222 3218 72
# npc <name> <id> [body clips] [chat-head clips]
npc hans 3105
npc bentnoze 669 - talk=580,happy=581,angry=582,laugh=583
# player <name> <identity kits> <worn items or -> [body clips]
player hero 0,10,18,26,33,36,42 1333
```

Then run, from `studio/`:

```bash
CACHE=~/.runelite/jagexcache/oldschool/LIVE
<a repo>/gradlew -q -p osrs-export run --args="$CACHE find Hans"              # look up NPC ids
<a repo>/gradlew -q -p osrs-export run --args="$CACHE ../assets osrs-export/jobs.txt"
```

Set `assets` in `promo.json` to the same folder. Textures are found and written on their own. A map takes a few seconds and a character well under one. Map files are large, 50 to 150 MB each, so keep them in the ignored work folder.

- **Coordinates** are the game's tile numbers. The wiki gives them on the map of each NPC and place.
- **Radius**: 52 to 72 tiles covers a town and its skyline. Fog hides the edge.
- **Ids**: one character often has several. Prefer one that `find` does not mark as having no chat-head.
- **Clips** are `name=<sequence id>`. `stand` and `walk` are always included. The exporter says when a clip was made for another kind of body.

Ordinary people get all of these without asking:

| Body | Chat-head |
|---|---|
| `run` 824, `wave` 863, `yes` 855, `no` 856, `think` 857, `bow` 858, `angry` 859, `cry` 860, `laugh` 861, `cheer` 862, `dance` 866, `panic` 2105 | `talk` 588, `happy` 567, `shock` 571, `scared` 596, `laugh` 605, `sad` 610, `angry` 614 |

Goblin heads use 580 to 583, as in the example above, and troll heads use `talk=708`. For anything else, find the sequence id with the `osrs` MCP server if it is connected.

Each NPC with a chat-head also gets `<name>-head`, the talking head from the dialogue box, as an actor of its own.

## 2. Find a clear camera

Never guess where to put the camera. Walls, trees and stalls get in the way almost every time. This tests sight lines against the real map and ranks the clear ones, in under a second:

```bash
node osrs-views.mjs lumbridge 3222 3218                               # a person
node osrs-views.mjs troll 2915 3620 --distance 7 --tall 3.5           # something big
node osrs-views.mjs hunter 1555 3035 --reach 6                        # look further from the spot
```

It prints where to stand, the camera's `turn` and how far the view opens behind. `turn` is where the camera stands: 0 is south of the subject, 90 is east. Look at stills of two or three before choosing, because it cannot tell a beautiful view from a dull one.

These were rendered and look good:

| Place | Map centre, radius | Character (id) | Stand | Turn |
|---|---|---|---|---|
| Lumbridge Castle | 3222 3218 72 | Hans (3105) | 3222 3219 | 255 |
| Al Kharid | 3300 3195 60 | Ali Morrisane (3533) | 3302 3211 | 0 |
| Varrock Palace garden | 3225 3465 64 | Queen Ellamaria (1390) | 3231 3477 | 15 |
| Troll Arena | 2915 3620 52 | Dad (4130), distance 7 | 2915 3618 | 45 |
| Hunter Guild | 1555 3045 56 | Apatura (13120) | 1554 3040 | 60 |
| Tai Bwo Wannai | 2795 3080 52 | Trufitus (4625) | 2804 3086 | 210 |
| Darkmeyer, with `night` | 3610 3360 60 | Vanescula (3740) | 3609 3352 | 285 |

## 3. Film it

```js
import { Actor, Place, day, prepare, setTime, sky, sunBehind } from '../../osrs.js';

export default async function film(stage) {
  prepare(stage);
  const town = await Place.load('lumbridge');
  stage.shot(0, 4, async world => {
    const spot = town.at(3222, 3219), hans = await Actor.load('hans');
    world.add(town.group, sky(), hans.group);
    town.scatter(spot, 26);
    return t => {
      setTime(t);
      const turn = 255 + t * 4;
      hans.pose('wave', t).place(spot, 255);
      Object.assign(stage.state, day, town.orbit(spot, { turn, distance: 3.4, height: 1 }), {
        fov: 45, sun: sunBehind(turn), focus: spot, shadow: 30,
      });
    };
  });
}
```

- **People** are about 1.6 tiles tall. A close shot is 3.4 tiles away, 1 tile up, at `fov` 45. The low, wide camera is what makes the world feel big. For flying over a town, use 25 to 60 tiles away and up, with `shadow` 60 to 90.
- **`orbit`** places the camera around a spot and keeps it above the ground. For a camera path of your own, check `town.height(x, z)`, because steps and banks are often higher than the subject.
- **`sunBehind(turn)`** follows the camera so faces are always lit. A fixed sun leaves half the shots in shade.
- **`day` and `night`** are light settings for `stage.state`. `night` goes with `sky(bloodSky)` or a sky of your own colours. Set `fog.color.value` to match the bottom of the sky.
- **`scatter`** grows grass on green ground and pebbles on paths, in the ground's own colours. It is most of the difference between a game screenshot and a film. Use a radius of 20 to 30 around the subject. It adds to the map, so call it once for each spot.
- **Chat-heads** are about 1 tile tall and face the camera at turn 0. For a dialogue box, stand the head at `(0, 0, 0)` with the camera at `(0, 0.3, 3)` looking at `(0, 0.2, 0)`, `fov` 35.
- **A map in several shots**: load it once, call `world.add(place.group)` inside the function the shot returns, and it moves to whichever shot is drawing.
- **`pose`** loops. Blend with `pose(['stand', t], ['wave', t, weight])`, and pass `true` as the fourth value to hold the last frame. `length('wave')` gives a clip's seconds. Offset the time for each member of a crowd so they do not move together.
- **Roofs** hide interiors. `Place.load(name, { skip: (x, y, z) => ... })` leaves out triangles by scene position.
- **`extend`** adds a shader effect of the film's own to the whole world and the sky.
- Use the game's fonts from the RuneLite repo, `runescape.ttf`, `runescape_bold.ttf` and `runescape_small.ttf`, for anything that copies the game's screen.

## 4. Check

- Compare one still with the real place. Nothing should be missing, floating or mirrored.
- Look at two stills of each character half a second apart, to see that it moves.
- Models change with game updates, so export again if the user says something looks out of date.
- **Dialogue** must be the character's real words. Copy them from the wiki's `Transcript:` pages.

## Credit

Jagex allows fan videos under its [Fan Content Policy](https://legal.jagex.com/docs/policies/fan-content-policy). Read the current version before finishing. Put its notice in the video's description:

> Created using intellectual property belonging to Jagex Limited under the terms of Jagex's Fan Content Policy. This content is not endorsed by or affiliated with Jagex.

Do not use the Jagex or game logos, or the game's music and recorded voices. Tell the user if the piece promotes something for sale.
