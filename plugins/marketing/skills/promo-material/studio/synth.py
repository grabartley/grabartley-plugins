"""Instruments, effects and mastering for a promo soundtrack."""
import json
import pathlib
import subprocess
import wave

import numpy as np

RATE = 48000
_random = np.random.default_rng(4)


def seconds(duration):
    return np.arange(int(duration * RATE)) / RATE


def pitch(note):
    return 440 * 2 ** ((note - 69) / 12)


def normalise(x):
    return x / max(1e-9, np.abs(x).max())


def load(path, longest=None):
    """Read any audio file as mono, starting at its first real sound."""
    command = ["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"]
    x = normalise(np.frombuffer(subprocess.run(command, capture_output=True, check=True).stdout, np.float32).astype(float))
    x = x[np.argmax(np.abs(x) > 0.05) :]
    if longest and len(x) > longest * RATE:
        x = x[: int(longest * RATE)].copy()
        fade = min(len(x), int(0.12 * RATE))
        x[-fade:] *= np.linspace(1, 0, fade)
    return x


def recording(path, start=0.0, end=None, fade=0.03):
    """Read part of a song or a take's own sound in stereo, at its real speed and level."""
    span = ["-ss", str(start)] + (["-t", str(end - start)] if end else [])
    command = ["ffmpeg", "-v", "error", *span, "-i", str(path), "-vn", "-ac", "2", "-ar", str(RATE), "-f", "f32le", "-"]
    sides = np.frombuffer(subprocess.run(command, capture_output=True, check=True).stdout, np.float32).astype(float).reshape(-1, 2).T
    size = min(int(fade * RATE), sides.shape[1] // 2)
    edge = np.linspace(0, 1, size)
    sides[:, :size] *= edge
    sides[:, sides.shape[1] - size :] *= edge[::-1]
    return sides


def beats(path):
    """Measure a song: seconds per beat and the time of its first beat."""
    x = np.abs(recording(path, 0, 60).mean(0))
    envelope = x[: len(x) // 48 * 48].reshape(-1, 48).mean(1)
    onset = np.maximum(0, np.diff(envelope))
    onset = smooth(onset - onset.mean(), 0.005 * 1000 / RATE)
    size = 2 ** int(np.ceil(np.log2(2 * len(onset))))
    match = np.fft.irfft(np.abs(np.fft.rfft(onset, size)) ** 2)[: len(onset)]
    lag = 300 + int(np.argmax(match[300:1000]))
    a, b, c = match[lag - 1 : lag + 2]
    beat = lag + 0.5 * (a - c) / (a - 2 * b + c)
    while beat > 600:
        beat /= 2
    count = int(len(onset) / beat) - 1
    first = max(range(int(beat)), key=lambda p: onset[(p + np.arange(count) * beat).astype(int)].sum())
    return beat / 1000, first / 1000


def band(x, low=None, high=None, order=2):
    size = len(x) + 4096
    spectrum, frequency, gain = np.fft.rfft(x, size), np.fft.rfftfreq(size, 1 / RATE), 1.0
    if high:
        gain = gain / np.sqrt(1 + (frequency / high) ** (2 * order))
    if low:
        gain = gain * (frequency / low) ** order / np.sqrt(1 + (frequency / low) ** (2 * order))
    return np.fft.irfft(spectrum * gain, size)[: len(x)]


def smooth(x, duration):
    window = np.hanning(max(3, int(duration * RATE)))
    return np.convolve(x, window / window.sum(), "same")


def noise(duration):
    return _random.standard_normal(int(duration * RATE))


def kick():
    t = seconds(0.34)
    return np.sin(2 * np.pi * (48 * t + 5.4 * (1 - np.exp(-28 * t)))) * np.exp(-9 * t) + band(noise(0.34), 2000) * np.exp(-260 * t) * 0.25


def clap():
    t = seconds(0.26)
    hits = sum(np.exp(-np.maximum(0, t - d) * (140 if d < 0.03 else 22)) * (t >= d) for d in (0, 0.011, 0.023, 0.034))
    return band(noise(0.26), 900, 8500) * hits * 0.5


def hat(length=0.05):
    return band(noise(0.2), 7500) * np.exp(-seconds(0.2) / length * 3)


def pluck(note, duration=0.5, brightness=1.0):
    t, f = seconds(duration), pitch(note)
    tone = sum(np.sin(2 * np.pi * f * h * t + h) * np.exp(-t * (5 + h * 3.2 / brightness)) / h for h in range(1, 9) if f * h < 12000)
    return tone * np.minimum(1, t / 0.002) * 0.5


def bell(note, duration=1.4):
    t, f = seconds(duration), pitch(note)
    return np.sin(2 * np.pi * f * t + 1.6 * np.sin(7 * np.pi * f * t) * np.exp(-7 * t)) * np.exp(-3.2 * t) * np.minimum(1, t / 0.002) * 0.5


def bass(note, duration):
    t, f = seconds(duration), pitch(note)
    tone = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(4 * np.pi * f * t)
    return np.tanh(1.6 * tone) * np.minimum(1, t / 0.004) * np.minimum(1, (duration - t) / 0.03) * 0.7


def chord(notes, duration, brightness=3200, attack=0.004, release=0.09):
    """Return the left and right sides of a wide synth chord."""
    t = seconds(duration + release)
    sides = np.zeros((2, len(t)))
    for note in notes:
        for voice, detune in enumerate((-0.11, -0.05, 0, 0.06, 0.12)):
            saw = 2 * ((pitch(note + detune) * t + _random.random()) % 1) - 1
            sides[voice % 2] += saw
            sides[1 - voice % 2] += saw * 0.45
    shape = np.minimum(1, t / attack) * np.minimum(1, (duration + release - t) / release) * 0.1 / np.sqrt(len(notes))
    return np.array([band(side, 130, brightness) * shape for side in sides])


def whoosh(duration=0.5, low=300, high=5000, peak=0.6):
    t, top = seconds(duration), peak * duration
    rising = t < top
    shape = np.where(rising, (t / top) ** 2.2, np.maximum(0, 1 - (t - top) / (duration - top)) ** 1.6)
    position = np.where(rising, t / top, 1 - (t - top) / (duration - top) * 0.7) * 6
    source = noise(duration)[: len(t)]
    layers = [band(source, f * 0.7, f * 1.4) * np.exp(-((position - i) ** 2)) for i, f in enumerate(np.geomspace(low, high, 7))]
    return normalise(sum(layers) * shape)


def thud(frequency=60, duration=0.4):
    t = seconds(duration)
    body = np.sin(2 * np.pi * frequency * (t + 0.064 * (1 - np.exp(-22 * t)))) * np.exp(-8 * t)
    return body + band(noise(duration), 80, 900)[: len(t)] * np.exp(-30 * t) * 0.5


def tick(frequency=2200):
    t = seconds(0.05)
    return np.sin(2 * np.pi * frequency * t) * np.exp(-130 * t) + band(noise(0.05), 3000) * np.exp(-600 * t) * 0.4


def pop(frequency=420):
    t = seconds(0.13)
    return np.sin(2 * np.pi * frequency * (t + 5.5 * t * t)) * np.exp(-30 * t)


def reverb(sides, duration=1.6, low=250, high=7000):
    generator, t, out = np.random.default_rng(1), seconds(duration), []
    for side in sides:
        tail = band(generator.standard_normal(len(t)) * np.exp(-6.9 * t / duration) * np.minimum(1, t / 0.012), low, high)
        tail /= np.sqrt((tail**2).sum())
        size = len(side) + len(tail)
        out.append(np.fft.irfft(np.fft.rfft(side, size) * np.fft.rfft(tail, size), size)[: len(side)])
    return np.array(out)


class Track:
    def __init__(self):
        duration = json.loads(pathlib.Path("script.json").read_text())["duration"]
        self.sides = np.zeros((2, int(duration * RATE)))

    def add(self, sound, at, gain=1.0, pan=0.0):
        """Place a mono sound, or a [left, right] pair, at a time in seconds. pan runs from -1 to 1."""
        sound = np.atleast_2d(sound)
        if len(sound) == 1:
            angle = (pan + 1) * np.pi / 4
            sound = np.vstack([sound * np.cos(angle), sound * np.sin(angle)]) * np.sqrt(2)
        first = int(round(at * RATE))
        sound = sound[:, max(0, -first) :]
        first = max(0, first)
        sound = sound[:, : max(0, self.sides.shape[1] - first)]
        self.sides[:, first : first + sound.shape[1]] += sound * gain


def level(x):
    return 20 * np.log10(np.sqrt((x**2).mean()) + 1e-9)


def _voice(path, length):
    x = np.zeros(length)
    if pathlib.Path(path).exists():
        spoken = band(load_exact(path), 75)[:length]
        loudness = np.sqrt(smooth(spoken**2, 0.02).clip(1e-10))
        x[: len(spoken)] = normalise(spoken * np.minimum(1, (loudness / (loudness.max() * 0.2)) ** -0.5))
    return x


def load_exact(path):
    command = ["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"]
    return np.frombuffer(subprocess.run(command, capture_output=True, check=True).stdout, np.float32).astype(float)


def _limit(x, gain, ceiling=0.84):
    x = np.tanh(x * gain)
    reach = int(0.004 * RATE)
    peaks = np.lib.stride_tricks.sliding_window_view(np.pad(np.abs(x).max(0), reach), 2 * reach + 1).max(1)
    needed = np.minimum(1, ceiling / np.maximum(peaks, 1e-6))
    window = np.hanning(reach)
    return x * np.convolve(np.pad(needed, reach, "edge"), window / window.sum(), "same")[reach:-reach]


def _write(path, sides):
    samples = (np.clip(sides, -1, 1).T * 8388607).astype("<i4")
    with wave.open(path, "wb") as file:
        file.setnchannels(2)
        file.setsampwidth(3)
        file.setframerate(RATE)
        file.writeframes(samples.reshape(-1, 1).view(np.uint8).reshape(-1, 4)[:, :3].tobytes())


def _measure(path):
    report = subprocess.run(["ffmpeg", "-hide_banner", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True).stderr
    summary = report.split("Summary:")[1]
    return [float(summary.split(name)[1].split()[0]) for name in ("I:", "Peak:")]


def master(music, drums, effects, kicks=(), voice="vo/cut.wav", out="mix.wav", loudness=-14.0, clearest=6.0):
    """Duck everything under the voice, master to the target loudness and check every line is clear."""
    length = music.sides.shape[1]
    spoken = _voice(voice, length)
    talking = smooth(np.clip(smooth(np.abs(spoken), 0.06) / 0.03, 0, 1), 0.14)
    pump = np.ones(length)
    for at in kicks:
        first, size = int(at * RATE), int(0.22 * RATE)
        dip = 0.35 + 0.65 * np.linspace(0, 1, size) ** 1.3
        pump[first : first + size] = np.minimum(pump[first : first + size], dip[: max(0, length - first)])
    bed_music = (music.sides + reverb(music.sides) * 0.2) * pump
    speech_range = np.array([band(side, 700, 4200) for side in bed_music])
    bed = (bed_music - 0.45 * talking * speech_range) * (1 - 0.6 * talking) * 0.85
    bed += (drums.sides + reverb(drums.sides, 0.6) * 0.07) * (1 - 0.5 * talking) * 0.72
    bed += (effects.sides + reverb(effects.sides, 1.1) * 0.16) * (1 - 0.45 * talking) * 0.9
    lead = np.vstack([spoken, spoken]) * 1.3
    mix = bed + lead
    fade = int(0.18 * RATE)
    mix[:, -fade:] *= np.linspace(1, 0, fade)

    gain = 0.5
    for _ in range(12):
        _write(out, _limit(mix, gain))
        measured, peak = _measure(out)
        if abs(measured - loudness) < 0.2:
            break
        gain *= 10 ** ((loudness - measured) / 20)
    problems = []
    if abs(measured - loudness) >= 0.5:
        problems.append(f"loudness is {measured} LUFS, not {loudness}")
    if peak > -1:
        problems.append(f"true peak is {peak} dB, over -1 dB")
    print(f"{out}: {measured} LUFS, true peak {peak} dB")

    if spoken.any():
        heard = lambda sides: np.array([band(side, 300, 4500) for side in sides])
        lead, bed = heard(lead), heard(bed)
        for name, cue in json.loads(pathlib.Path("cues.json").read_text()).items():
            part = slice(int(cue["at"] * RATE), int(cue["end"] * RATE))
            margin = level(lead[:, part]) - level(bed[:, part])
            print(f"  {name:12} voice is {margin:4.1f} dB above the rest")
            if margin < clearest:
                problems.append(f"{name} is hard to hear: {margin:.1f} dB, needs {clearest}")
    if problems:
        raise SystemExit("FAILED\n" + "\n".join(problems))
