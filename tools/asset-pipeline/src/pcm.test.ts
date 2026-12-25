/** M6.5: sound as numbers. Generated tones, so it runs everywhere. */
import { describe, expect, it } from 'vitest';
import {
  gained,
  loudnessOf,
  pausesOf,
  pieceOf,
  proposeCuts,
  readWav,
  type Sound,
  truePeakOf,
  writeWav,
} from './pcm';

const RATE = 44_100;
/** `[ms, dBFS]` pieces of a sine one after another; −Infinity = silence. */
function tone(parts: readonly (readonly [ms: number, db: number])[], hz = 997): Sound {
  const samples = parts.flatMap(([ms, db]) =>
    Array.from(
      { length: (ms * RATE) / 1000 },
      (_, i) => 10 ** (db / 20) * Math.sin((2 * Math.PI * hz * i) / RATE),
    ),
  );
  return { rate: RATE, samples: Float64Array.from(samples) };
}
const QUIET = -Infinity;

describe('WAV', () => {
  it('comes back as it was written, clipped at the ends', () => {
    const sound = { rate: RATE, samples: Float64Array.from([0, 0.5, -1, 1.5, -2]) };
    const back = readWav(writeWav(sound));
    expect(back.rate).toBe(RATE);
    expect([...back.samples]).toEqual([0, 0.5, -1, 32767 / 32768, -1]);
  });

  it('refuses everything but one channel of 16 bits', () => {
    const stereo = writeWav(tone([[10, -6]]));
    stereo[22] = 2;
    expect(() => readWav(stereo)).toThrow(/one channel/);
    expect(() => readWav(new Uint8Array(100))).toThrow(/not a WAV/);
  });
});

describe('loudness and peak', () => {
  it('has the values of BS.1770 for a tone of 997 Hz', () => {
    expect(loudnessOf(tone([[3000, 0]]))).toBeCloseTo(-3.01, 1);
    expect(loudnessOf(tone([[3000, -20]]))).toBeCloseTo(-23.01, 1);
  });

  it('leaves pauses out and follows the gain', () => {
    const sound = tone([
      [2000, -20],
      [3000, QUIET],
      [2000, -20],
    ]);
    expect(loudnessOf(sound)).toBeCloseTo(-23.2, 0);
    expect(loudnessOf(gained(sound, 6))).toBeCloseTo(loudnessOf(sound) + 6, 5);
    expect(loudnessOf(tone([[1000, QUIET]]))).toBe(-Infinity);
  });

  it('finds the peak between the samples', () => {
    // A quarter of the sample rate, shifted by 45°: every sample is 3 dB below the real peak.
    const samples = Float64Array.from({ length: 4000 }, (_, i) =>
      Math.sin((Math.PI * i) / 2 + Math.PI / 4),
    );
    expect(Math.max(...samples)).toBeCloseTo(Math.SQRT1_2, 5);
    expect(truePeakOf({ rate: RATE, samples: samples.map((s) => s * 0.5) })).toBeCloseTo(-6.02, 0);
  });
});

describe('cutting', () => {
  const spoken = tone([
    [200, QUIET],
    [1000, -20],
    [150, QUIET],
    [1000, -20],
    [500, QUIET],
    [800, -20],
    [300, QUIET],
  ]);

  it('finds the voice and the pauses', () => {
    expect(pausesOf(spoken)).toEqual({
      voice: [200, 3650],
      pauses: [
        [1200, 1350],
        [2350, 2850],
      ],
    });
  });

  it('cuts between the lines, not between the sentences of one', () => {
    expect(proposeCuts(spoken, ['Vítej u nás. Co si dáš?', 'Tak zase příště'])).toEqual([
      [140, 2440],
      [2790, 3740],
    ]);
    expect(() => proposeCuts(spoken, ['a', 'b', 'c', 'd'])).toThrow(/only 2 pauses/);
  });

  it('takes a piece out and fades both ends', () => {
    const piece = pieceOf(spoken, [300, 900], 10);
    expect(piece.samples).toHaveLength(0.6 * RATE);
    expect(Math.abs(piece.samples[0] ?? 1)).toBe(0);
    expect(Math.abs(piece.samples.at(-1) ?? 1)).toBe(0);
    expect(piece.samples[RATE / 10]).toBe(spoken.samples[0.4 * RATE]);
  });
});
