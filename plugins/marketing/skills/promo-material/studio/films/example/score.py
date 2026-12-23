import synth as s

BEAT, DROP = 0.5, 2.0
BARS = [(38, [62, 66, 69, 73]), (35, [59, 62, 66, 69]), (31, [59, 62, 67, 71])]
HOOK = [(0, 81), (0.75, 78), (1.5, 76), (2, 78), (2.75, 74), (3.5, 76)]

music, drums, effects = (s.Track() for _ in range(3))
kicks = []

for i, note in enumerate((62, 69, 66, 69)):
    music.add(s.pluck(note), i * BEAT, 0.2, -0.2)
effects.add(s.whoosh(0.9, 300, 9000, 0.95), DROP - 0.85, 0.35)
effects.add(s.thud(42, 0.9), DROP, 0.9)

for bar, (root, notes) in enumerate(BARS):
    start = DROP + bar * 4 * BEAT
    last = bar == len(BARS) - 1
    for beat in ([0] if last else range(4)):
        kicks.append(start + beat * BEAT)
        drums.add(s.kick(), kicks[-1], 0.62)
    if last:
        music.add(s.chord(notes, 1.4, 2600, 0.01, 0.5), start, 1.2)
        music.add(s.bass(root, 1.5), start, 0.45)
        continue
    for beat in (1, 3):
        drums.add(s.clap(), start + beat * BEAT, 0.4)
    for half in range(8):
        drums.add(s.hat(), start + half * BEAT / 2, 0.1, 0.3 if half % 2 else -0.3)
        music.add(s.bass(root, 0.2), start + half * BEAT / 2, 0.42)
    for beat in (0, 0.75, 1.5, 2.5, 3.25):
        music.add(s.chord(notes, 0.18, 4200), start + beat * BEAT, 1.0)
    for beat, note in HOOK:
        music.add(s.pluck(note, 0.5, 1.6), start + beat * BEAT, 0.28, 0.15)

effects.add(s.tick(2500), 3.0, 0.5, 0.3)
effects.add(s.pop(700), 3.0, 0.3, 0.3)
for i in range(5):
    effects.add(s.pop(330 + 60 * i), 4.05 + i * 0.1, 0.22, -0.6 + 0.3 * i)
for i, note in enumerate((86, 90, 93)):
    music.add(s.bell(note), 6.0 + i * 0.125, 0.15)

s.master(music, drums, effects, kicks)
