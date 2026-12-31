# The moth swarm's sound, made here from nothing (numpy, then ffmpeg): python3 tools/moth-sound.py writes audio/moth1.mp3 and audio/moth2.mp3.
# moth1: dozens of soft wings beating, each coming near and going off again. moth2: a faint glassy shimmer with the same beat in it.
import numpy as np, subprocess, os, sys
R = 44100; rng = np.random.default_rng(7); out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'audio')
def band(x, lo, hi, soft=0.35):   # a band of it, with soft shoulders
    f = np.fft.rfftfreq(len(x), 1 / R); g = np.exp(-0.5 * (np.log2(np.maximum(f, 1) / np.sqrt(lo * hi)) / (np.log2(hi / lo) / 2 * (1 + soft))) ** 2); return np.fft.irfft(np.fft.rfft(x) * g, len(x))
def swell(n, a, b):   # in over a seconds, out over b
    t = np.arange(n) / R; T = n / R; return np.sin(np.clip(t / a, 0, 1) * np.pi / 2) ** 2 * np.sin(np.clip((T - t) / b, 0, 1) * np.pi / 2) ** 2
def save(x, name, peak):
    x = x / np.abs(x).max() * peak; p = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(R), '-ac', '1', '-i', '-', '-b:a', '64k', os.path.join(out, name)], stdin=subprocess.PIPE); p.communicate(x.astype('<f4').tobytes()); assert p.returncode == 0
T = 8.0; n = int(T * R); t = np.arange(n) / R; x = np.zeros(n)
for i in range(46):   # one moth: a beat of 10 to 19 a second that wavers, each beat a soft puff, heard for a second or three as it passes
    rate = rng.uniform(10, 19) * (1 + 0.08 * np.sin(2 * np.pi * rng.uniform(0.3, 0.9) * t + rng.uniform(0, 6))); ph = np.cumsum(rate) / R + rng.uniform()
    beat = np.clip(np.sin(2 * np.pi * ph), 0, 1) ** 2.2 + 0.35 * np.clip(np.sin(2 * np.pi * ph + np.pi), 0, 1) ** 3
    near = np.exp(-0.5 * ((t - rng.uniform(0.6, T - 0.6)) / rng.uniform(0.45, 1.1)) ** 2) * rng.uniform(0.25, 1) ** 1.5; c = rng.uniform(420, 1500)
    x += band(rng.standard_normal(n), c * 0.6, c * 1.6) * beat * near
save(x * swell(n, 2.2, 2.6), 'moth1.mp3', 0.8)
T = 9.0; n = int(T * R); t = np.arange(n) / R; x = np.zeros(n)
for i, f in enumerate([440, 659.3, 783.99, 987.8, 1318.5, 1567.98]):   # open, a little sad: A, E, G, B and up
    a, w = 0.6 + i * 0.75, 3.2; e = np.where((t > a) & (t < a + 2 * w), np.sin(np.clip((t - a) / (2 * w), 0, 1) * np.pi) ** 2, 0) / (1 + i * 0.55)
    trem = 1 - 0.3 * (0.5 + 0.5 * np.sin(2 * np.pi * (12.5 + i * 0.6) * t + i)); x += e * trem * (np.sin(2 * np.pi * f * t) + 0.8 * np.sin(2 * np.pi * f * 1.0035 * t + 1) + 0.12 * np.sin(2 * np.pi * f * 2.01 * t))
x += 0.5 * band(rng.standard_normal(n), 1800, 4200) * (0.5 + 0.5 * np.sin(2 * np.pi * 13 * t)) * 0.35
save(x * swell(n, 1.5, 2.5), 'moth2.mp3', 0.6)
