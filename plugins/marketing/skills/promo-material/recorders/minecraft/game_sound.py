"""Give a take its real in-game sound, rebuilt from the recorder's sound and camera logs.

python3 game_sound.py <take.mp4> [--sounds <modid>=<assets/modid/sounds folder>]... [--skip <text>]...

Rewrites the take with a stereo track. --skip leaves out every sound whose id contains the text.
"""
import argparse
import bisect
import csv
import functools
import json
import math
import pathlib
import subprocess

import numpy as np

RATE = 48000
LOOM = pathlib.Path("~/.gradle/caches/fabric-loom/assets").expanduser()
QUIET = 0.003


@functools.cache
def decode(path):
    command = ["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"]
    return np.frombuffer(subprocess.run(command, capture_output=True, check=True).stdout, np.float32).astype(float)


@functools.cache
def vanilla_sounds():
    index = max((LOOM / "indexes").glob("*.json"), key=lambda path: path.stat().st_mtime)
    return json.loads(index.read_text())["objects"]


def sound_file(sound, folders):
    namespace, name = sound.split(":", 1)
    if namespace in folders:
        return folders[namespace] / name.removeprefix("sounds/")
    entry = vanilla_sounds().get(f"{namespace}/{name}")
    return entry and LOOM / "objects" / entry["hash"][:2] / entry["hash"]


def heard(volume, position, attenuation, camera):
    """How loud a sound is, and how far to the left (-1) or right (1), from the camera."""
    loudness = min(1, volume)
    if attenuation != "LINEAR":
        return loudness, 0
    _, *eye, yaw = camera
    x, y, z = (a - b for a, b in zip(position, eye))
    distance, across = math.dist((x, y, z), (0, 0, 0)), math.hypot(x, z) or 1
    turn = math.radians(yaw)
    pan = 0.6 * (-x * math.cos(turn) - z * math.sin(turn)) / across
    return loudness * max(0, 1 - distance / (16 * max(1, volume))), pan


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("take", type=pathlib.Path)
    parser.add_argument("--sounds", action="append", default=[])
    parser.add_argument("--skip", action="append", default=[])
    options = parser.parse_args()
    take = options.take
    folders = {name: pathlib.Path(folder) for name, folder in (item.split("=", 1) for item in options.sounds)}
    probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(take)], capture_output=True, text=True, check=True)
    length = int(float(probe.stdout) * RATE)
    sides = np.zeros((2, length))
    camera = [tuple(map(float, row)) for row in csv.reader(open(take.with_name(f"{take.stem}_camera.csv")))]
    camera.sort()
    times = [row[0] for row in camera]
    played, missing = [], set()
    for tick, sound, volume, pitch, x, y, z, attenuation, _ in csv.reader(open(take.with_name(f"{take.stem}_sounds.csv"))):
        tick = float(tick)
        if tick < 0 or any(text in sound for text in options.skip):
            continue
        file = sound_file(sound, folders)
        if not file:
            missing.add(sound)
            continue
        view = camera[min(len(camera) - 1, bisect.bisect_left(times, tick))]
        gain, pan = heard(float(volume), (float(x), float(y), float(z)), attenuation, view)
        if gain < QUIET:
            continue
        source, first = decode(file), int(tick / 20 * RATE)
        samples = np.interp(np.arange(0, len(source) - 1, float(pitch)), np.arange(len(source)), source)[: max(0, length - first)]
        angle = (pan + 1) * math.pi / 4
        sides[:, first : first + len(samples)] += np.outer((math.cos(angle), math.sin(angle)), samples * gain * math.sqrt(2))
        played.append((tick / 20, gain, sound))
    peak = max(1.0, np.abs(sides).max())
    finished = take.with_name(f"{take.stem}_finished.mp4")
    mux = ["ffmpeg", "-y", "-v", "error", "-i", str(take), "-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "-",
           "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "384k", "-movflags", "+faststart", str(finished)]
    subprocess.run(mux, input=(sides / peak).T.astype("<f4").tobytes(), check=True)
    finished.replace(take)
    for time, gain, sound in played:
        print(f"{time:7.2f} s  {gain:4.2f}  {sound}")
    if missing:
        print("No file found for:", ", ".join(sorted(missing)), "(pass --sounds for each mod)")


if __name__ == "__main__":
    main()
