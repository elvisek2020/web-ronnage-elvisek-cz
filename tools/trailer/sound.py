"""The sound of the trailer (docs/trailer-tools.md): music, sounds of the game and voices put over each other, the music
stepping back under a voice, the whole at -14 LUFS with no peak over -1 dBTP. Needs numpy.

  python3 sound.py <list.json> <out.wav>

list: {"seconds", "voices": [...], "music": [...], "sounds": [...]}, each entry
  {"file", "at", "from"?, "to"?, "gain"? (dB), "rate"?, "fadeIn"?, "fadeOut"?, "room"? (dB of a hall)}
"""
import json
import struct
import subprocess
import sys
import tempfile

import numpy as np

SR = 48_000
TARGET_LUFS = -14.0
CEILING_DB = -1.2
"""Under a voice the music goes down by this much (dB), so fast (s) and back so slowly."""
DUCK_DB, DUCK_IN_S, DUCK_OUT_S = 12.0, 0.12, 0.7
cache = {}


def read(path):
    if path not in cache:
        with tempfile.NamedTemporaryFile(suffix=".wav") as wav:
            subprocess.run(
                ["afconvert", "-f", "WAVE", "-d", f"LEF32@{SR}", "-c", "2", path, wav.name], check=True
            )
            data = open(wav.name, "rb").read()
        at = 12
        while data[at : at + 4] != b"data":
            size = struct.unpack("<I", data[at + 4 : at + 8])[0]
            at += 8 + size + (size & 1)
        size = min(struct.unpack("<I", data[at + 4 : at + 8])[0], len(data) - at - 8)
        cache[path] = np.frombuffer(data[at + 8 : at + 8 + size - size % 8], "<f4").reshape(-1, 2).astype(float)
    return cache[path]


def ramp(n):
    return 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, max(n, 1)))


def piece(entry):
    sound = read(entry["file"])
    start = int(entry.get("from", 0) * SR)
    end = int(entry["to"] * SR) if "to" in entry else len(sound)
    sound = sound[start:end]
    rate = entry.get("rate", 1)
    if rate != 1:
        at = np.arange(0, len(sound) - 1, rate)
        sound = np.stack([np.interp(at, np.arange(len(sound)), side) for side in sound.T], 1)
    sound = sound * 10 ** (entry.get("gain", 0) / 20)
    into, out = int(entry.get("fadeIn", 0.004) * SR), int(entry.get("fadeOut", 0.01) * SR)
    into, out = min(into, len(sound)), min(out, len(sound))
    if into:
        sound[:into] *= ramp(into)[:, None]
    if out:
        sound[-out:] *= ramp(out)[::-1, None]
    return sound


def hall(sound, db, seconds=2.6):
    """A large quiet hall behind a voice: noise that dies away, the same in every run."""
    noise = np.random.default_rng(7).standard_normal((int(seconds * SR), 2))
    t = np.arange(len(noise)) / SR
    noise *= (10 ** (-3 * t / seconds) * np.minimum(1, t / 0.03))[:, None]
    noise = band(noise, 200, 4200)
    noise /= np.sqrt((noise**2).sum(0))
    n = len(sound) + len(noise)
    wet = np.fft.irfft(np.fft.rfft(sound, n, 0) * np.fft.rfft(noise, n, 0), n, 0)
    wet *= 10 ** (db / 20)
    wet[: len(sound)] += sound
    return wet


def band(sound, low, high):
    f = np.fft.rfftfreq(len(sound), 1 / SR)
    shape = 1 / np.sqrt(1 + (low / np.maximum(f, 1e-3)) ** 6) / np.sqrt(1 + (f / high) ** 6)
    return np.fft.irfft(np.fft.rfft(sound, axis=0) * shape[:, None], len(sound), 0)


def put(bus, sound, at):
    start = int(round(at * SR))
    if start < 0:
        sound, start = sound[-start:], 0
    n = min(len(sound), len(bus) - start)
    if n > 0:
        bus[start : start + n] += sound[:n]


def envelope(bus):
    """0 to 1: somebody speaks. Fast in, slow out."""
    step = SR // 200
    n = len(bus) // step
    level = np.sqrt((bus[: n * step].reshape(n, step, 2) ** 2).mean((1, 2)))
    speaks = (level > 0.012).astype(float)
    ahead = int(0.1 * 200)
    speaks = np.maximum(speaks, np.concatenate([speaks[ahead:], np.zeros(ahead)]))
    into, out = 1 - np.exp(-1 / (DUCK_IN_S * 200)), 1 - np.exp(-1 / (DUCK_OUT_S * 200))
    value, all_ = 0.0, np.empty(n)
    for i, wanted in enumerate(speaks):
        value += (wanted - value) * (into if wanted > value else out)
        all_[i] = value
    return np.interp(np.arange(len(bus)), np.arange(n) * step, all_)


def k_weighted(sound):
    """ITU-R BS.1770: the shelf of a head and the high pass, both as the curve of the filters at 48 kHz."""
    z = np.exp(-2j * np.pi * np.fft.rfftfreq(len(sound), 1 / SR) / SR)
    shelf = (1.53512485958697 - 2.69169618940638 * z + 1.19839281085285 * z**2) / (
        1 - 1.69065929318241 * z + 0.73248077421585 * z**2
    )
    high = (1 - 2 * z + z**2) / (1 - 1.99004745483398 * z + 0.99007225036621 * z**2)
    return np.fft.irfft(np.fft.rfft(sound, axis=0) * (shelf * high)[:, None], len(sound), 0)


def lufs(sound):
    power = (k_weighted(sound) ** 2).sum(1)
    total = np.concatenate([[0], np.cumsum(power)])
    block, hop = int(0.4 * SR), int(0.1 * SR)
    starts = np.arange(0, len(sound) - block, hop)
    loud = (total[starts + block] - total[starts]) / block
    of = lambda x: -0.691 + 10 * np.log10(np.maximum(x, 1e-12))
    loud = loud[of(loud) > -70]
    return float(of(loud[of(loud) > of(loud.mean()) - 10].mean()))


def true_peak(sound):
    """Between the samples too: four times as many, block by block."""
    most, size = 0.0, SR * 5
    for start in range(0, len(sound), size):
        part = sound[max(0, start - 512) : start + size + 512]
        spectrum = np.fft.rfft(part, axis=0)
        most = max(most, np.abs(np.fft.irfft(spectrum, len(part) * 4, 0) * 4)[2048:-2048].max(initial=0))
    return 20 * np.log10(max(most, 1e-9))


def limit(sound, ceiling_db):
    """Turns down only the peaks, 5 ms ahead of them and gently back."""
    ceiling = 10 ** (ceiling_db / 20)
    need = np.minimum(1, ceiling / np.maximum(np.abs(sound).max(1), 1e-9))
    ahead, step = int(0.005 * SR), 16
    n = len(need) // step + 1
    low = np.minimum.reduceat(np.concatenate([need, np.ones(n * step - len(need))]), np.arange(0, n * step, step))
    for shift in range(1, ahead // step + 1):
        low[:-shift] = np.minimum(low[:-shift], low[shift:]) if shift else low
    back = 1 - np.exp(-step / (0.12 * SR))
    gain, value = np.empty(n), 1.0
    for i, wanted in enumerate(low):
        value = wanted if wanted < value else value + (wanted - value) * back
        gain[i] = value
    kernel = np.ones(ahead // step) / (ahead // step)
    smooth = np.minimum(gain, np.convolve(np.pad(gain, len(kernel), mode="edge"), kernel, "same")[len(kernel) : -len(kernel)])
    return sound * np.interp(np.arange(len(sound)), np.arange(n) * step, smooth)[:, None]


def main(list_file, out):
    wanted = json.load(open(list_file))
    length = int(round(wanted["seconds"] * SR))
    voices, music, sounds = (np.zeros((length, 2)) for _ in range(3))
    for entry in wanted.get("voices", []):
        sound = band(piece(entry), 75, 16_000)
        put(voices, hall(sound, entry["room"]) if "room" in entry else sound, entry["at"])
    for entry in wanted.get("music", []):
        put(music, piece(entry), entry["at"])
    for entry in wanted.get("sounds", []):
        sound = piece(entry)
        put(sounds, hall(sound, entry["room"]) if "room" in entry else sound, entry["at"])
    speaks = envelope(voices)[:, None]
    mix = voices + music * 10 ** (-DUCK_DB * speaks / 20) + sounds * 10 ** (-0.85 * DUCK_DB * speaks / 20)
    # How far the voice stands over everything else while somebody speaks, in the band that makes words (dB).
    talk = np.sqrt((band(voices, 500, 4000) ** 2).mean(1))
    rest = np.sqrt((band(mix - voices, 500, 4000) ** 2).mean(1))
    clear = []
    for second in range(0, length // SR):
        part = slice(second * SR, (second + 1) * SR)
        if talk[part].mean() > 0.01:
            clear.append((second, round(20 * np.log10(np.sqrt((talk[part] ** 2).mean()) / np.sqrt((rest[part] ** 2).mean() + 1e-12)), 1)))
    last = int(wanted.get("fadeOut", 0.05) * SR)
    mix[-last:] *= ramp(last)[::-1, None]
    gain = 0.0
    for _ in range(4):
        done = limit(mix * 10 ** (gain / 20), CEILING_DB)
        gain += TARGET_LUFS - lufs(done)
    done = limit(mix * 10 ** (gain / 20), CEILING_DB)
    peak = true_peak(done)
    if peak > -1:
        done *= 10 ** ((-1.02 - peak) / 20)
    data = (np.clip(done, -1, 1) * 8_388_607).astype("<i4")
    raw = data.reshape(-1, 1).view("u1").reshape(-1, 4)[:, :3].tobytes()
    with open(out, "wb") as wav:
        wav.write(b"RIFF" + struct.pack("<I", 36 + len(raw)) + b"WAVEfmt ")
        wav.write(struct.pack("<IHHIIHH", 16, 1, 2, SR, SR * 6, 6, 24) + b"data" + struct.pack("<I", len(raw)) + raw)
    print(json.dumps({"lufs": round(lufs(done), 2), "peak_dbtp": round(true_peak(done), 2), "gain_db": round(gain, 1), "voice_over_rest_db": clear}))


main(*sys.argv[1:])
