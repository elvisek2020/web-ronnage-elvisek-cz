import { describe, expect, it } from 'vitest';
import type { PackSource } from './archive';
import type { Codec } from './codec';
import { loudnessOf, type Sound, truePeakOf } from './pcm';
import { ProcessSchema, recipeSources, type SoundLayer } from './recipes';
import { layerOf, mixOf, processSound } from './sounds';

const RATE = 44_100;
const tone = (hz: number, ms: number, rate = RATE): Sound => ({
  rate,
  samples: Float64Array.from(
    { length: Math.round((rate * ms) / 1000) },
    (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate),
  ),
});
const processOf = (...layers: Partial<SoundLayer>[]) => {
  const process = ProcessSchema.parse({
    type: 'sound',
    layers: layers.map((layer) => ({ source: 'a.ogg', fade_ms: [0, 0], ...layer })),
  });
  if (process.type !== 'sound') throw new Error('not a sound');
  return process;
};
const layer = (over: Partial<SoundLayer> = {}) => processOf(over).layers[0]!;
const ms = ({ rate, samples }: Sound) => Math.round((samples.length * 1000) / rate);
const power = ({ samples }: Sound) => samples.reduce((sum, x) => sum + x * x, 0) / samples.length;
/** Crossings of zero upwards a second. */
const pitch = (sound: Sound) => {
  let ups = 0;
  for (let i = 1; i < sound.samples.length; i += 1)
    if (sound.samples[i - 1]! < 0 && sound.samples[i]! >= 0) ups += 1;
  return (ups * 1000) / ms(sound);
};

describe('a layer of a sound', () => {
  it('is a piece of the file at the rate of the mix, slower = lower and longer', () => {
    const recording = tone(400, 1000, 48_000);
    expect(ms(layerOf(recording, layer()))).toBe(1000);
    expect(pitch(layerOf(recording, layer()))).toBeCloseTo(400, -1);
    const slow = layerOf(recording, layer({ cut: [100, 600], rate: 0.5 }));
    expect(ms(slow)).toBe(1000);
    expect(pitch(slow)).toBeCloseTo(200, -1);
  });

  it('runs backwards, fades and keeps only what lies below or above a pitch', () => {
    const { samples } = tone(300, 200);
    const louder = { rate: RATE, samples: samples.map((x, i) => (x * i) / samples.length) };
    const back = layerOf(louder, layer({ reverse: true })).samples;
    expect(Math.abs(back[100]!)).toBeGreaterThan(Math.abs(back[back.length - 100]!));
    const faded = layerOf(tone(300, 200), layer({ fade_ms: [50, 50] })).samples;
    expect(Math.abs(faded[0]!)).toBeLessThan(0.01);
    expect(Math.abs(faded.at(-1)!)).toBeLessThan(0.01);
    const [low, high] = [tone(100, 300), tone(6000, 300)];
    const kept = (sound: Sound, over: Partial<SoundLayer>) =>
      power(layerOf(sound, layer(over))) / power(sound);
    expect(kept(low, { below_hz: 800 })).toBeGreaterThan(0.9);
    expect(kept(high, { below_hz: 800 })).toBeLessThan(0.01);
    expect(kept(high, { above_hz: 800 })).toBeGreaterThan(0.8);
    expect(kept(low, { above_hz: 800 })).toBeLessThan(0.1);
  });
});

describe('the mix', () => {
  it('lays the layers at their places and is as loud as it is meant, but no peak passes the limit', () => {
    const layers = [
      { sound: tone(500, 500), atMs: 0 },
      { sound: tone(700, 500), atMs: 300 },
    ];
    const mix = mixOf(layers, { lufs: -22, peakDb: -1.5 });
    expect(ms(mix)).toBe(820);
    expect(loudnessOf(mix)).toBeCloseTo(-22, 1);
    const loud = mixOf(layers, { lufs: -2, peakDb: -1.5 });
    expect(truePeakOf(loud)).toBeCloseTo(-1.5, 1);
  });

  it('reads files of its own pack and of others, and names them as its sources', async () => {
    const read: string[] = [];
    const pack = (name: string) =>
      Promise.resolve({
        read: (path: string) => {
          read.push(`${name}/${path}`);
          return Promise.resolve(Buffer.from('x'));
        },
      } as unknown as PackSource);
    const codec: Codec = {
      decode: () => Promise.resolve(tone(400, 100)),
      encode: ({ samples }) => Promise.resolve(new Uint8Array(samples.length)),
    };
    const process = processOf({ source: 'b.ogg' }, { source: 'other_pack:dir/a.wav', at_ms: 50 });
    const { bytes } = await processSound(process, 'own_pack', pack, codec);
    expect(read).toEqual(['own_pack/b.ogg', 'other_pack/dir/a.wav']);
    expect(bytes.byteLength).toBe(Math.round((RATE * 170) / 1000));
    expect(recipeSources(process)).toEqual(['b.ogg', 'other_pack:dir/a.wav']);
  });
});
