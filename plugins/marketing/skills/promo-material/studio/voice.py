"""Make voice takes, then cut one take into its lines and place them on the timeline.

python3 voice.py <film> speak [takes]   needs GEMINI_API_KEY, adds vo/take1.wav, take2.wav and so on
python3 voice.py <film> cut <take>      reads any audio file, writes vo/cut.wav, vo/cut.json and cues.json

Everything is read from and written to films/<film>/, so take paths start there.
"""
import base64
import json
import os
import pathlib
import subprocess
import sys
import urllib.error
import urllib.request
import wave

import numpy as np

RATE = 48000
WINDOW = RATE // 100
MODEL = os.environ.get("GEMINI_TTS_MODEL", "gemini-3.8-flash-tts")


def write(path, samples, rate=RATE):
    with wave.open(str(path), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(rate)
        file.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())


def speak(script, takes):
    key = os.environ.get("GEMINI_API_KEY") or sys.exit("Set GEMINI_API_KEY first")
    body = {
        "contents": [{"parts": [{"text": "\n\n".join(line["text"] for line in script["lines"]), "speech_metadata": {"style": script["style"]}}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": script["voice"]}}},
            "responseFormat": {"audio": {"mimeType": "AUDIO_L16"}},
        },
    }
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"
    pathlib.Path("vo").mkdir(exist_ok=True)
    earlier = [int(path.stem[4:]) for path in pathlib.Path("vo").glob("take*.wav") if path.stem[4:].isdigit()]
    first = max(earlier, default=0) + 1
    for take in range(first, first + takes):
        request = urllib.request.Request(url, json.dumps(body).encode(), {"x-goog-api-key": key, "Content-Type": "application/json"})
        try:
            reply = json.load(urllib.request.urlopen(request, timeout=120))
        except urllib.error.HTTPError as error:
            sys.exit(f"Voice request failed with {error.code}: {error.read().decode()[:400]}")
        parts = reply["candidates"][0]["content"]["parts"]
        pcm = b"".join(base64.b64decode(part["inlineData"]["data"]) for part in parts if "inlineData" in part)
        write(f"vo/take{take}.wav", np.frombuffer(pcm, "<i2") / 32768, 24000)
        print(f"vo/take{take}.wav {len(pcm) / 48000:.1f} s")


def load(path):
    command = ["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"]
    return np.frombuffer(subprocess.run(command, capture_output=True, check=True).stdout, np.float32).astype(float)


def speech_runs(samples):
    frames = samples[: len(samples) // WINDOW * WINDOW].reshape(-1, WINDOW)
    level = np.sqrt((frames**2).mean(axis=1))
    loud = np.concatenate([[False], level > level.max() * 10 ** (-38 / 20), [False]])
    edges = np.flatnonzero(np.diff(loud.astype(int)))
    return [(start / 100, end / 100) for start, end in edges.reshape(-1, 2) if end - start >= 4]


def find_lines(samples, lines):
    runs = speech_runs(samples)
    if len(runs) < len(lines):
        sys.exit(f"Found {len(runs)} pieces of speech for {len(lines)} lines: use another take")
    gaps = sorted(range(1, len(runs)), key=lambda i: runs[i - 1][1] - runs[i][0])[: len(lines) - 1]
    bounds = [0, *sorted(gaps), len(runs)]
    found = [(runs[a][0], runs[b - 1][1]) for a, b in zip(bounds, bounds[1:])]
    return [tuple(line.get("source", span)) for line, span in zip(lines, found)]


def faster(piece, pace):
    command = ["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-", "-af", f"atempo={pace}", "-f", "f32le", "-"]
    return np.frombuffer(subprocess.run(command, input=piece.astype(np.float32).tobytes(), capture_output=True, check=True).stdout, np.float32).astype(float)


def level(piece):
    frames = piece[: len(piece) // WINDOW * WINDOW].reshape(-1, WINDOW)
    power = (frames**2).mean(axis=1)
    return float(np.sqrt(power[power > power.max() * 0.01].mean()))


def require_cut(film):
    """Stop unless the film's voice was cut from its current lines. Returns whether the film is spoken at all."""
    script = json.loads(pathlib.Path("script.json").read_text())
    if not script.get("lines") or script.get("voice") is False:
        return False
    made = pathlib.Path("vo/cut.json")
    if not (pathlib.Path("vo/cut.wav").exists() and made.exists() and json.loads(made.read_text()) == script["lines"]):
        sys.exit(f'FAILED\n{film} has lines but no voice cut from them: run voice.py {film} cut <take>, or set "voice": false for captions alone')
    return True


def check(lines, spans, duration):
    problems = []
    rates = [sum(c.isalnum() for c in line["text"]) / (end - start) for line, (start, end) in zip(lines, spans)]
    typical = float(np.median(rates))
    for i, (line, (start, end), rate) in enumerate(zip(lines, spans, rates)):
        finish = line["at"] + (end - start) / line.get("pace", 1)
        limit = lines[i + 1]["at"] if i + 1 < len(lines) else duration
        print(f"{line['name']:12} take {start:6.2f} to {end:6.2f}   film {line['at']:6.2f} to {finish:6.2f}   {rate:4.1f} letters/s")
        if finish > limit:
            problems.append(f"{line['name']} runs {finish - limit:.2f} s past {limit}")
        if not typical / 2.2 < rate < typical * 2.2:
            problems.append(f"{line['name']} is read at an odd speed, so the take was probably split in the wrong place: set its \"source\": [start, end]")
    return problems


def cut(script, path):
    samples, duration, lines = load(path), script["duration"], script["lines"]
    spans = find_lines(samples, lines)
    problems = check(lines, spans, duration)
    if problems:
        sys.exit("FAILED\n" + "\n".join(problems))
    out, cues = np.zeros(int(duration * RATE)), {}
    typical = float(np.median([level(samples[int(start * RATE) : int(end * RATE)]) for start, end in spans]))
    for line, (start, end) in zip(lines, spans):
        lead = min(0.05, start, line["at"])
        piece = samples[int((start - lead) * RATE) : int((end + 0.1) * RATE)].copy()
        piece *= np.clip(typical / level(piece), 0.5, 3)
        pace = line.get("pace", 1)
        if pace != 1:
            piece, lead = faster(piece, pace), lead / pace
        fade_in, fade_out = int(0.015 * RATE), int(0.06 * RATE)
        piece[:fade_in] *= np.linspace(0, 1, fade_in)
        piece[-fade_out:] *= np.linspace(1, 0, fade_out)
        first = int((line["at"] - lead) * RATE)
        piece = piece[: len(out) - first]
        out[first : first + len(piece)] += piece
        cues[line["name"]] = {"at": line["at"], "end": round(line["at"] + (end - start) / pace, 3)}
    pathlib.Path("vo").mkdir(exist_ok=True)
    write("vo/cut.wav", out)
    pathlib.Path("vo/cut.json").write_text(json.dumps(lines, indent=2))
    pathlib.Path("cues.json").write_text(json.dumps(cues, indent=2))
    print("vo/cut.wav, vo/cut.json and cues.json written")


if __name__ == "__main__":
    film, command, *rest = sys.argv[1:] if len(sys.argv) > 2 else ["", ""]
    if command not in ("speak", "cut") or (command == "cut" and not rest):
        sys.exit(__doc__)
    os.chdir(pathlib.Path(__file__).resolve().parent / "films" / film)
    script = json.loads(pathlib.Path("script.json").read_text())
    if command == "speak":
        speak(script, int(rest[0]) if rest else 4)
    else:
        cut(script, rest[0])
