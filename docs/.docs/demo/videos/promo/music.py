# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
"""The music bed of the promo video, synthesised from nothing (no samples).

84 BPM, D major: a warm pad, a soft plucked pulse, a sine bass and brushed
noise. The sections follow the scenes of timeline.json, as storyboard.json
"music" asks: quiet under the boot, one pulse at the failed request, resolve
when the page opens, brushes from the assistant on, more bass under the school
diagram, one chord that decays through the end card. mix.mjs ducks it under
the voice and sets the loudness.

    uv run --with numpy --with scipy python music.py [timeline.json] [out.wav]
"""
import json
import sys

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt

SR = 48000
BPM = 84
BEAT = 60 / BPM
WORK = "/var/tmp/linuxlab-demo/promo"
tl_path = sys.argv[1] if len(sys.argv) > 1 else f"{WORK}/timeline.json"
out_path = sys.argv[2] if len(sys.argv) > 2 else f"{WORK}/music.wav"
tl = json.load(open(tl_path))
start = {s["id"]: s["start"] for s in tl["scenes"]}
DUR = tl["duration"] + 0.5
N = int(DUR * SR)
t = np.arange(N) / SR
rng = np.random.default_rng(84)


def hz(midi):
    return 440.0 * 2 ** ((midi - 69) / 12)


# Two bars a chord: Dmaj9, Bm9, Gmaj7(9), Asus2.
CHORDS = [[50, 57, 62, 64, 66, 69], [47, 54, 59, 61, 62, 66], [43, 50, 55, 57, 59, 62], [45, 52, 57, 59, 64, 69]]
BAR = 4 * BEAT
chord_at = lambda x: CHORDS[int(x // (2 * BAR)) % len(CHORDS)]


def release(n, ms=60):
    """1 up to the last ms of a note, then a linear fade to 0 (no click at the cut)."""
    r = np.ones(n)
    k = min(n, int(ms * SR / 1000))
    r[n - k:] = np.linspace(1, 0, k)
    return r


def env_curve(points):
    """Piecewise-linear level over time: [(seconds, level), ...]."""
    xs, ys = zip(*points)
    return np.interp(t, xs, ys)


def lowpass(x, f, order=2):
    return sosfilt(butter(order, f, "low", fs=SR, output="sos"), x)


def bandpass(x, lo, hi):
    return sosfilt(butter(2, [lo, hi], "band", fs=SR, output="sos"), x)


# Section times.
S = lambda k: start[k]
END = tl["duration"]
T_END = S("p16-pilot")

# --- pad: detuned soft saws (few harmonics), slow crossfade between chords ---
pad = np.zeros((2, N))
seg = 2 * BAR
n_seg = int(np.ceil(DUR / seg)) + 1
for k in range(n_seg):
    a = k * seg
    if a >= T_END:
        break
    i0, i1 = max(0, int((a - 0.6) * SR)), min(N, int((a + seg + 0.6) * SR))
    ts = t[i0:i1]
    w = np.clip(np.minimum((ts - a + 0.6) / 1.2, (a + seg + 0.6 - ts) / 1.2), 0, 1)
    for note in chord_at(a + 0.01):
        for ch, det in ((0, -0.08), (1, 0.08)):
            f = hz(note) * 2 ** (det / 12)
            ph = rng.uniform(0, 2 * np.pi)
            tone = sum(np.sin(2 * np.pi * f * h * ts + ph * h) / h ** 1.6 for h in (1, 2, 3, 4))
            pad[ch, i0:i1] += w * tone * (0.5 if note < 52 else 0.32)
pad = np.stack([lowpass(p, 1800) for p in pad])
# The final chord: Dmaj9 from the end card on, decaying.
fin = np.zeros((2, N))
j0 = int(T_END * SR)
for note in CHORDS[0] + [74]:
    for ch, det in ((0, -0.07), (1, 0.07)):
        f = hz(note) * 2 ** (det / 12)
        tone = sum(np.sin(2 * np.pi * f * h * t[j0:]) / h ** 1.6 for h in (1, 2, 3))
        fin[ch, j0:] += tone * 0.33
fin_env = np.where(t >= T_END, np.exp(-(t - T_END) / 2.6) * np.clip((t - T_END) / 0.08, 0, 1), 0)
fin = np.stack([lowpass(p, 2200) for p in fin]) * fin_env

pad_level = env_curve([
    (0, 0), (2.5, 0.55), (S("p06-terminal"), 0.55), (S("p06-terminal") + 0.8, 0.12),
    (S("p08-result") - 0.2, 0.12), (S("p08-result") + 0.6, 0.8), (S("p09-assistant"), 0.6),
    (S("p15-school"), 0.65), (T_END - 0.3, 0.7), (T_END, 0), (DUR, 0),
])
pad *= pad_level

# --- plucked pulse on eighths, arpeggio of the chord -----------------------------
pulse = np.zeros(N)
step = BEAT / 2
k = 0
x = 0.0
while x < T_END:
    notes = chord_at(x + 0.01)
    only_root = S("p06-terminal") <= x < S("p08-result")
    note = notes[2] + 12 if only_root else notes[[2, 3, 4, 5, 4, 3, 2, 5][k % 8]] + 12
    i0 = int(x * SR)
    L = int(0.6 * SR)
    tt = np.arange(min(L, N - i0)) / SR
    f = hz(note)
    tone = (np.sin(2 * np.pi * f * tt) + 0.25 * np.sin(4 * np.pi * f * tt)) * np.exp(-tt / 0.16) * np.clip(tt / 0.004, 0, 1) * release(len(tt))
    acc = 1.0 if k % 2 == 0 else 0.7
    if only_root and k % 4:  # one pulse a beat pair: thin
        tone *= 0
    pulse[i0:i0 + len(tt)] += tone * acc
    k += 1
    x = k * step
pulse = lowpass(pulse, 3500)
pulse *= env_curve([(0, 0), (1.5, 0.22), (S("p05-class"), 0.3), (S("p08-result"), 0.32), (T_END - 0.2, 0.3), (T_END, 0), (DUR, 0)])

# --- bass: root, a long note each beat pair, louder under the school diagram ---
bass = np.zeros(N)
x = 0.0
k = 0
while x < T_END:
    root = chord_at(x + 0.01)[0] - 12
    i0 = int(x * SR)
    L = int(2 * BEAT * SR)
    tt = np.arange(min(L, N - i0)) / SR
    f = hz(root)
    tone = (np.sin(2 * np.pi * f * tt) + 0.3 * np.sin(4 * np.pi * f * tt)) * np.clip(tt / 0.03, 0, 1) * np.exp(-tt / 1.4) * release(len(tt))
    bass[i0:i0 + len(tt)] += tone
    k += 1
    x = k * 2 * BEAT
bass = lowpass(bass, 400)
bass *= env_curve([
    (0, 0), (S("p02-debian"), 0.0), (S("p03-desktop"), 0.35), (S("p06-terminal"), 0.35), (S("p06-terminal") + 0.6, 0.0),
    (S("p08-result"), 0.0), (S("p08-result") + 0.5, 0.4), (S("p15-school") - 0.5, 0.4), (S("p15-school") + 0.5, 0.75),
    (T_END - 0.2, 0.75), (T_END, 0), (DUR, 0),
])

# --- brushes: soft noise swishes on 2 and 4, faint ticks on eighths -------------
brush = np.zeros(N)
x = 0.0
k = 0
while x < T_END:
    i0 = int(x * SR)
    beat_in_bar = k % 8
    if beat_in_bar in (2, 6):
        L, dec, amp = int(0.35 * SR), 0.11, 1.0
    else:
        L, dec, amp = int(0.08 * SR), 0.02, 0.28
    tt = np.arange(min(L, N - i0)) / SR
    brush[i0:i0 + len(tt)] += rng.standard_normal(len(tt)) * np.exp(-tt / dec) * np.clip(tt / 0.012, 0, 1) * amp
    k += 1
    x = k * BEAT / 2
brush = bandpass(brush, 2500, 9000)
brush *= env_curve([(0, 0), (S("p09-assistant") - 0.3, 0), (S("p09-assistant") + 1.0, 0.09), (T_END - 0.2, 0.09), (T_END, 0), (DUR, 0)])

mix = pad + fin + np.stack([pulse, pulse]) * [[0.9], [1.0]] + np.stack([bass, bass]) + np.stack([brush * 1.0, np.roll(brush, 180) * 1.0])
mix *= env_curve([(0, 0), (1.2, 1), (DUR - 0.4, 1), (DUR, 0)])
mix /= np.max(np.abs(mix)) / 0.7
wavfile.write(out_path, SR, (mix.T * 32767).astype(np.int16))
print(f"{out_path}: {DUR:.2f} s")
