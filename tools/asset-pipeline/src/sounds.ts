/**
 * Short sounds of the fights (R2.1, docs/assets.md „Zvuky boje“): pieces of the CC0 packs laid over each other. A layer is a
 * piece of a file, slower or faster, backwards, filtered, at its place; the whole is brought to its loudness by one factor and
 * encoded. Own arithmetic (pcm.ts), only decoder and encoder are those of macOS (codec.ts). The same recipe gives the same bytes.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import type { PackSource } from './archive';
import { type Codec, macCodec, withoutFree } from './codec';
import { gained, loudnessOf, pieceOf, type Sound, truePeakOf } from './pcm';
import type { ProcessOf, SoundLayer } from './recipes';
import { splitSource } from './recipes';

const RATE = 44_100;
/** Behind the last layer (ms): the encoder needs an end that is really quiet. */
const TAIL_MS = 20;

/** One layer as it lies in the mix. Pure. */
export function layerOf(recording: Sound, layer: SoundLayer): Sound {
  const whole = (recording.samples.length * 1000) / recording.rate;
  const [from, to] = layer.cut ?? [0, whole];
  const piece = pieceOf(recording, [from, Math.min(to, whole)], 0).samples;
  if (layer.reverse) piece.reverse();
  const step = (recording.rate / RATE) * layer.rate;
  // Faster means higher: what would lie above the new limit goes first.
  const source = step > 1 ? lowPassed(piece, 0.45 / step) : piece;
  let samples = new Float64Array(Math.max(Math.floor(source.length / step), 1));
  for (let i = 0; i < samples.length; i += 1) {
    const at = i * step;
    const before = Math.floor(at);
    const [a = 0, b = 0] = [source[before], source[before + 1]];
    samples[i] = a + (b - a) * (at - before);
  }
  if (layer.below_hz !== undefined) samples = lowPassed(samples, layer.below_hz / RATE);
  if (layer.above_hz !== undefined) {
    const low = lowPassed(samples, layer.above_hz / RATE);
    samples = samples.map((sample, i) => sample - low[i]!);
  }
  const [comes, goes] = layer.fade_ms.map((ms) => Math.round((ms * RATE) / 1000)) as [
    number,
    number,
  ];
  const factor = 10 ** (layer.gain_db / 20);
  const { length } = samples;
  return {
    rate: RATE,
    samples: samples.map((sample, i) => {
      const share = Math.min(1, (i + 1) / (comes + 1), (length - i) / (goes + 1));
      return sample * factor * share;
    }),
  };
}

/** Two gentle poles, no shift in time worth hearing. `limit` = share of the sample rate. */
function lowPassed(samples: Float64Array, limit: number): Float64Array<ArrayBuffer> {
  const keep = Math.exp(-2 * Math.PI * Math.min(limit, 0.49));
  let [one, two] = [0, 0];
  return new Float64Array(samples).map((sample) => {
    one = sample + (one - sample) * keep;
    two = one + (two - one) * keep;
    return two;
  });
}

/** All layers together. Pure. */
export function mixOf(
  layers: readonly { readonly sound: Sound; readonly atMs: number }[],
  { lufs, peakDb }: { readonly lufs: number; readonly peakDb: number },
): Sound {
  const at = (ms: number): number => Math.round((ms * RATE) / 1000);
  const ends = layers.map(({ sound, atMs }) => at(atMs) + sound.samples.length);
  const samples = new Float64Array(Math.max(...ends) + at(TAIL_MS));
  for (const { sound, atMs } of layers) {
    const begin = at(atMs);
    for (let i = 0; i < sound.samples.length; i += 1) samples[begin + i]! += sound.samples[i]!;
  }
  const mix = { rate: RATE, samples };
  // A peak is never pressed down: a sound that is one short crack stays quieter.
  return gained(mix, Math.min(lufs - loudnessOf(mix), peakDb - truePeakOf(mix)));
}

export async function processSound(
  p: ProcessOf<'sound'>,
  ownPack: string,
  resolve: (pack: string) => Promise<PackSource>,
  codec: Codec = macCodec,
): Promise<{ bytes: Uint8Array }> {
  const dir = await mkdtemp(join(tmpdir(), 'ronnage-sfx-'));
  try {
    const layers = [];
    for (const layer of p.layers) {
      const { pack, path } = splitSource(layer.source, ownPack);
      const file = join(dir, `layer${extname(path)}`);
      await writeFile(file, await (await resolve(pack)).read(path));
      layers.push({ sound: layerOf(await codec.decode(file), layer), atMs: layer.at_ms });
    }
    const bytes = await codec.encode(mixOf(layers, { lufs: p.lufs, peakDb: p.peak_db }));
    return { bytes: p.lean ? withoutFree(bytes) : bytes };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
