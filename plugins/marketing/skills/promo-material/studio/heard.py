"""Check that every spoken line is really in a finished video: python3 heard.py <film> <video> [<from> <to>].

Give <from> and <to> when the video shows only that part of the film, in seconds.
"""
import json
import os
import pathlib
import sys

import numpy as np

from voice import RATE, load, require_cut

SLACK = RATE // 10
CLEAR = 0.5


def speech_band(samples):
    spectrum, pitch = np.fft.rfft(samples), np.fft.rfftfreq(len(samples), 1 / RATE)
    spectrum[(pitch < 200) | (pitch > 5000)] = 0
    return np.fft.irfft(spectrum, len(samples))


def match(line, around):
    """How closely the best-fitting moment of a stretch of sound follows a line, from 0 to 1."""
    size = len(around) + len(line)
    fit = np.fft.irfft(np.fft.rfft(around, size) * np.conj(np.fft.rfft(line, size)), size)[: 2 * SLACK]
    shift = int(fit.argmax())
    loudness = np.linalg.norm(line) * np.linalg.norm(around[shift : shift + len(line)])
    return float(fit[shift] / loudness) if loudness else 0.0


if __name__ == "__main__":
    if len(sys.argv) not in (3, 5):
        sys.exit(__doc__)
    film, video = sys.argv[1], str(pathlib.Path(sys.argv[2]).resolve())
    start, end = map(float, sys.argv[3:]) if len(sys.argv) == 5 else (0, float("inf"))
    os.chdir(pathlib.Path(__file__).resolve().parent / "films" / film)
    if not require_cut(film):
        sys.exit()
    spoken = speech_band(load("vo/cut.wav"))
    finished = speech_band(np.pad(load(video), (SLACK, len(spoken) + 2 * SLACK)))
    missing = []
    for name, cue in json.loads(pathlib.Path("cues.json").read_text()).items():
        if cue["at"] < start or cue["end"] > end:
            continue
        first, last, offset = int(cue["at"] * RATE), int(cue["end"] * RATE), int(start * RATE)
        found = match(spoken[first:last], finished[first - offset : last - offset + 2 * SLACK])
        print(f"  {name:12} matches its recording {found:.2f}")
        if found < CLEAR:
            missing.append(name)
    if missing:
        sys.exit(f"not heard in the video: {', '.join(missing)}")
