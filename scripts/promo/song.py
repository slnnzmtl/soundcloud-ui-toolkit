"""Synthesizes "Neon Tides", the promo video's music, and its timed lyrics.

An original piece, made here from oscillators and noise: 120 bpm, so a beat is
half a second and a bar two. The arrangement follows the video: the drop is at
14 s (the player opens), the words start at 26 s (karaoke) and the key changes
at 36 s (the first skip). The random seed is fixed: every run gives the same song.

Writes dist/promo/song.wav, song.f32 (mono samples for the visuals), song.json.
"""

import json
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt

WORK = Path(__file__).resolve().parents[2] / "dist" / "promo"
RATE = 44100
BEAT = 0.5
BAR = 4 * BEAT
LENGTH = 47.0
N = int(RATE * LENGTH)
DROP_BAR, NEXT_TRACK_BAR = 7, 18
TRACK_OFFSET = 62.0  # where in the track the video starts: 1:02

rng = np.random.default_rng(7)
time = np.arange(N) / RATE


def seconds(n):
    return np.arange(n) / RATE


def pitch(note):
    return 440 * 2 ** ((note - 69) / 12)


def low(x, cutoff):
    return sosfilt(butter(2, cutoff / (RATE / 2), "low", output="sos"), x)


def high(x, cutoff):
    return sosfilt(butter(2, cutoff / (RATE / 2), "high", output="sos"), x)


def band(x, start, end):
    edges = [start / (RATE / 2), end / (RATE / 2)]
    return sosfilt(butter(2, edges, "band", output="sos"), x)


def saw(frequency, n, phase=0, harmonics=24):
    t, out = seconds(n), np.zeros(n)
    for k in range(1, harmonics + 1):
        if frequency * k > RATE / 2.2:
            break
        out += np.sin(2 * np.pi * frequency * k * t + phase * k) / k
    return out * 0.6


def envelope(n, attack, decay, sustain, release, hold):
    a, d, r, h = (int(x * RATE) for x in (attack, decay, release, hold))
    i = np.arange(n)
    falling = sustain + (1 - sustain) * np.exp(-(i - a) / max(d, 1))
    level = np.where(i < a, i / max(a, 1), falling)
    return np.where(i > h, level * np.exp(-(i - h) / max(r, 1)), level)


def add(track, at, sound, gain=1.0, pan=0.0):
    start = int(at * RATE)
    n = min(len(sound), N - start)
    if n > 0:
        for channel, side in enumerate((1 - pan, 1 + pan)):
            level = gain * np.sqrt(side / 2) * 1.414
            track[channel, start : start + n] += sound[:n] * level


pad, arp, bass, drums, hats, lead, effects = np.zeros((7, 2, N))

# Harmony: Am F C G, a bar each; three semitones up from the "next track" on.
CHORDS = [[57, 60, 64, 69], [53, 57, 60, 65], [60, 64, 67, 72], [55, 59, 62, 67]]
ROOTS = [33, 29, 36, 31]
ARPEGGIO = [0, 1, 2, 3, 2, 1, 3, 2]
for bar in range(23):
    start = bar * BAR
    later = bar >= NEXT_TRACK_BAR
    shift = 3 if later else 0
    chord = [note + shift for note in CHORDS[bar % 4]]
    root = ROOTS[bar % 4] + shift
    n = int(BAR * RATE * 1.25)
    for note in chord:
        for detune, pan in ((-0.07, -0.6), (0.07, 0.6), (0, 0)):
            sound = saw(pitch(note + detune), n, rng.random() * 6, 14)
            add(pad, start, sound * envelope(n, 0.18, 2, 0.8, 0.25, BAR), 0.05, pan)
    for step in range(16):
        note = chord[ARPEGGIO[step % 8]] + 12 * (1 + (step % 4 == 3))
        n = int(0.35 * RATE)
        sound = saw(pitch(note), n, 0, 10) * envelope(n, 0.003, 0.09, 0.0, 0.05, 0.3)
        add(arp, start + step * BEAT / 4, sound, 0.13, 0.5 * np.sin(step * 1.3))
    if 2 <= bar < 22:
        for step in range(8):
            if later and step % 2 == 0:
                continue
            note = root + (12 if step % 2 else 0)
            n = int(BEAT / 2 * RATE * 0.95)
            sound = saw(pitch(note), n, 0, 18) + 0.7 * np.sin(2 * np.pi * pitch(note) * seconds(n))
            sound = low(sound, 520 + 260 * (bar >= DROP_BAR))
            shape = envelope(n, 0.004, 0.2, 0.55, 0.03, BEAT / 2 * 0.85)
            add(bass, start + step * BEAT / 2, sound * shape, 0.42)


def kick():
    t = seconds(int(0.34 * RATE))
    phase = 2 * np.pi * (46 * t + 150 / 28 * (1 - np.exp(-28 * t)))
    click = 0.25 * np.exp(-t * 300) * rng.standard_normal(len(t))
    return np.sin(phase) * np.exp(-t * 9) + click


def snare():
    t = seconds(int(0.28 * RATE))
    noise = band(rng.standard_normal(len(t)), 900, 7500) * np.exp(-t * 17) * 0.9
    return noise + 0.5 * np.sin(2 * np.pi * 190 * t) * np.exp(-t * 26)


def hat(is_open=False):
    t = seconds(int((0.18 if is_open else 0.05) * RATE))
    return high(rng.standard_normal(len(t)), 7500) * np.exp(-t * (22 if is_open else 80))


# Drums, with a gap before the drop and before the next track.
BREAK_BAR = NEXT_TRACK_BAR - 1
kicks = []
for bar in range(2, 22):
    start = bar * BAR
    beats = {DROP_BAR - 1: 3, BREAK_BAR: 2}.get(bar, 4)
    for beat in range(beats):
        add(drums, start + beat * BEAT, kick(), 0.85)
        kicks.append(start + beat * BEAT)
    if bar >= 3 and bar != BREAK_BAR:
        for beat in (1, 3):
            if beat < beats:
                add(drums, start + beat * BEAT, snare(), 0.36)
    if bar >= 4:
        for step in range(8):
            off = step % 2 == 1
            add(hats, start + step * BEAT / 2, hat(off), 0.17 if off else 0.1, 0.25)
    if bar >= DROP_BAR:
        for step in range(16):
            add(hats, start + step * BEAT / 4, hat(), 0.07, -0.3)

# A riser into the drop and into the next track, and a crash on each.
for end, length in ((DROP_BAR * BAR, 2.0), (NEXT_TRACK_BAR * BAR, 1.5)):
    n = int(length * RATE)
    noise, riser = rng.standard_normal(n), np.zeros(n)
    for part in range(12):
        piece = slice(part * n // 12, (part + 1) * n // 12)
        riser[piece] = band(noise, 300 + part * 420, 900 + part * 800)[piece]
    add(effects, end - length, riser * np.linspace(0, 1, n) ** 2, 0.4)
    t = seconds(int(2.2 * RATE))
    crash = high(rng.standard_normal(len(t)), 3500) * np.exp(-t * 2.6)
    add(effects, end, crash, 0.26)

# The words: beats counted from 26 s, and a note for each word.
WORDS_AT = 26.0
SUNG = [
    ("City lights are fading low", [0, 1, 1.75, 2.25, 3.25], [69, 72, 71, 69, 64]),
    ("Every wave begins to glow", [4, 5, 5.75, 6.75, 7.25], [69, 72, 74, 72, 69]),
    ("We ride the neon tide home", [8, 8.5, 9.25, 9.75, 10.75, 11.5], [72, 76, 74, 76, 74, 72]),
    (
        "Hold the night, don't let it go",
        [12, 12.5, 13, 13.75, 14.25, 14.75, 15.25],
        [74, 72, 74, 76, 74, 72, 71],
    ),
]
BEFORE = [("Sunset on the harbour wall", 20), ("Hear the evening frequencies call", 22.9)]
AFTER = [
    ("Till the morning finds us both", 34),
    ("Drifting where the signals go", 36),
    ("We ride the neon tide home", 38),
]


def voice(note, length):
    """A sung "ah": a buzzing source with vibrato through three formants."""
    n = int((length + 0.25) * RATE)
    t = seconds(n)
    vibrato = 1 + 0.006 * np.sin(2 * np.pi * 5.4 * t) * np.clip(t * 4 - 0.6, 0, 1)
    phase = 2 * np.pi * np.cumsum(pitch(note) * vibrato) / RATE
    source = sum(np.sin(k * phase) / k**0.9 for k in range(1, 26) if pitch(note) * k < 9000)
    sound = 0.9 * band(source, 500, 1000) + 0.6 * band(source, 1000, 1900)
    sound = sound + 0.25 * band(source, 2400, 3600) + 0.35 * low(source, 500)
    return sound * envelope(n, 0.03, 0.5, 0.75, 0.09, length)


def stamp(t):
    t += TRACK_OFFSET
    return f"{int(t // 60):02d}:{t % 60:05.2f}"


# Enhanced LRC: a time for each line, and for each word of the sung lines.
lyrics = [f"[{stamp(at)}]{words}" for words, at in BEFORE]
for line, (text, beats, notes) in enumerate(SUNG):
    starts = [WORDS_AT + beat * BEAT for beat in beats]
    ends = starts[1:] + [WORDS_AT + (line + 1) * BAR - 0.05]
    words = text.split()
    assert len(words) == len(starts) == len(notes), text
    for start, end, note in zip(starts, ends, notes):
        length = min(end - start, 0.95) * 0.92
        add(lead, start, voice(note, length), 0.17)
        add(lead, start, voice(note - 12, length), 0.05, 0.4)
    timed = " ".join(f"<{stamp(at)}>{word}" for at, word in zip(starts, words))
    lyrics.append(f"[{stamp(starts[0])}]{timed}")
lyrics += [f"[{stamp(at)}]{words}" for words, at in AFTER]

# The hook, from the drop until the words.
for bar in range(DROP_BAR, 13):
    for beat, note in ((0, 81), (1.5, 79), (2.5, 76), (3.25, 74)):
        n = int(0.5 * RATE)
        sound = saw(pitch(note), n, 0, 8) * envelope(n, 0.005, 0.25, 0.2, 0.08, 0.35)
        add(lead, bar * BAR + beat * BEAT, sound, 0.10, 0.15 * (-1) ** bar)

# Mix: reverb, ping-pong delay, everything ducking under the kick.
tail = int(1.8 * RATE)
room = rng.standard_normal((2, tail)) * np.exp(-seconds(tail) * 3.6)
room = np.array([low(high(channel, 300), 6000) for channel in room])
room /= np.sqrt((room**2).sum(1, keepdims=True))


def reverb(track, gain):
    return np.array([fftconvolve(track[i], room[i])[:N] for i in (0, 1)]) * gain


def delay(track, gap, feedback):
    out = track.copy()
    for k in range(1, 5):
        echo = np.roll(track[:: (-1) ** k], int(gap * k * RATE), 1)
        out += echo * feedback**k * (np.arange(N) > gap * k * RATE)
    return out


duck = np.ones(N)
for at in kicks:
    start = int(at * RATE)
    dip = 1 - 0.72 * np.exp(-seconds(int(0.34 * RATE)) * 9)
    n = min(len(dip), N - start)
    duck[start : start + n] = np.minimum(duck[start : start + n], dip[:n])

opening = np.clip(time / 13, 0, 1)  # the intro's filter opens up to the drop


def open_filter(track):
    closed = np.array([low(channel, 700) for channel in track])
    opened = np.array([low(channel, 5200) for channel in track])
    return closed * (1 - opening) + opened * opening


arp = delay(arp, BEAT * 0.75, 0.36)
mix = open_filter(pad) * 1.15 * duck
mix = mix + open_filter(arp) * (0.75 + 0.25 * opening) * (0.5 + 0.5 * duck)
mix = mix + bass * duck + drums + hats + delay(lead, BEAT * 0.75, 0.25) * 1.15 + effects
mix += reverb(pad * duck, 0.28) + reverb(arp, 0.16) + reverb(lead, 0.32) + reverb(effects, 0.2)
mix *= np.clip(time / 0.6, 0, 1) * np.clip((LENGTH - time) / 3.2, 0, 1)
mix /= np.percentile(np.abs(mix), 99.7)
mix = np.tanh(mix * 0.95) * 0.86

WORK.mkdir(parents=True, exist_ok=True)
wavfile.write(WORK / "song.wav", RATE, (mix.T * 32767).astype(np.int16))
mix.mean(0).astype("<f4").tofile(WORK / "song.f32")
(WORK / "song.json").write_text(json.dumps({"lyrics": "\n".join(lyrics), "offset": TRACK_OFFSET}))
print(f"song: {LENGTH:.0f} s, peak {np.abs(mix).max():.2f}")
