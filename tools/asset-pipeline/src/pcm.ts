/**
 * Sound of one channel as plain numbers (M6.5, ADR 0086): WAV in and out, silences of a recording and where to cut it,
 * loudness by ITU-R BS.1770 (two filters, gated mean) and true peak (four times oversampled). No I/O, runs everywhere.
 */
export interface Sound {
  readonly rate: number;
  /** One channel, −1 to 1. */
  readonly samples: Float64Array;
}

/** PCM WAV, 16 bits, one channel (what `afconvert -f WAVE -d LEI16 -c 1` writes). */
export function readWav(bytes: Uint8Array): Sound {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV');
  let rate = 0;
  for (let at = 12; at + 8 <= bytes.byteLength;) {
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (tag(at) === 'fmt ') {
      if (view.getUint16(body + 2, true) !== 1 || view.getUint16(body + 14, true) !== 16) {
        throw new Error('WAV: expected one channel of 16 bits');
      }
      rate = view.getUint32(body + 4, true);
    } else if (tag(at) === 'data') {
      if (rate === 0) throw new Error('WAV: data before the format');
      const count = Math.floor(Math.min(size, bytes.byteLength - body) / 2);
      const samples = new Float64Array(count);
      for (let i = 0; i < count; i += 1) samples[i] = view.getInt16(body + 2 * i, true) / 32768;
      return { rate, samples };
    }
    at = body + size + (size % 2);
  }
  throw new Error('WAV without data');
}

export function writeWav({ rate, samples }: Sound): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(out.buffer);
  const tag = (at: number, text: string): void => out.set(Buffer.from(text, 'latin1'), at);
  tag(0, 'RIFF');
  view.setUint32(4, out.byteLength - 8, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => {
    const value = Math.round(sample * 32768);
    view.setInt16(44 + 2 * i, Math.max(-32768, Math.min(32767, value)), true);
  });
  return out;
}

const toDb = (power: number): number => 10 * Math.log10(power + 1e-12);

/** A piece `[from, to)` in ms, its ends faded so that it never clicks. */
export function pieceOf(sound: Sound, [from, to]: Range, fadeMs: number): Sound {
  const at = (ms: number): number => Math.round((ms * sound.rate) / 1000);
  const samples = sound.samples.slice(at(from), at(to));
  const fade = Math.min(at(fadeMs), samples.length);
  for (let i = 0; i < fade; i += 1) {
    const last = samples.length - 1 - i;
    samples[i] = (samples[i] ?? 0) * (i / fade);
    samples[last] = (samples[last] ?? 0) * (i / fade);
  }
  return { rate: sound.rate, samples };
}

export function gained(sound: Sound, db: number): Sound {
  const factor = 10 ** (db / 20);
  return { rate: sound.rate, samples: sound.samples.map((sample) => sample * factor) };
}

/** ms from the start, `[from, to]`. */
export type Range = readonly [from: number, to: number];

const FRAME_MS = 10;
/** Everything this much below the loudest moment is silence (dB). */
const SILENCE_BELOW_DB = 30;
const SHORTEST_GAP_MS = 100;

/** Where the voice begins and ends, and every pause between, of 0.1 s or more. */
export function pausesOf(sound: Sound): { voice: Range; pauses: Range[] } {
  const size = Math.floor((sound.rate * FRAME_MS) / 1000);
  const levels: number[] = [];
  for (let at = 0; at + size <= sound.samples.length; at += size) {
    let sum = 0;
    for (const sample of sound.samples.subarray(at, at + size)) sum += sample * sample;
    levels.push(toDb(sum / size));
  }
  const limit = levels.reduce((a, b) => Math.max(a, b), -Infinity) - SILENCE_BELOW_DB;
  const loud = levels.flatMap((level, i) => (level >= limit ? [i] : []));
  const [first = 0, last = 0] = [loud[0], loud.at(-1)];
  const pauses: Range[] = [];
  loud.forEach((frame, i) => {
    const before = loud[i - 1];
    if (before !== undefined && (frame - before - 1) * FRAME_MS >= SHORTEST_GAP_MS) {
      pauses.push([(before + 1) * FRAME_MS, frame * FRAME_MS]);
    }
  });
  return { voice: [first * FRAME_MS, (last + 1) * FRAME_MS], pauses };
}

/** Kept before and after the voice of a line (ms). */
const LEAD_MS = 60;
const TAIL_MS = 90;

/**
 * Cuts of a recording into its lines: of all pauses those that give every line the length its words ask for, long pauses
 * first. A line keeps at least as many pauses as it has sentences. It is a proposal, the recipe holds what is cut.
 */
export function proposeCuts(sound: Sound, lines: readonly string[]): Range[] {
  const { voice, pauses } = pausesOf(sound);
  const stops: Range[] = [[voice[0], voice[0]], ...pauses, [voice[1], voice[1]]];
  if (pauses.length < lines.length - 1) {
    throw new Error(`${lines.length} lines, but only ${pauses.length} pauses`);
  }
  const count = (text: string, marks: RegExp): number => text.match(marks)?.length ?? 0;
  const weights = lines.map((line) => line.length + 4 * count(line, /[.?!,]/g));
  const perWeight = (voice[1] - voice[0]) / weights.reduce((a, b) => a + b, 0);

  // best[j] = the cheapest way to end the current line at stop j.
  let best: { cost: number; cuts: Range[] }[] = stops.map((_, j) => ({
    cost: j === 0 ? 0 : Infinity,
    cuts: [],
  }));
  lines.forEach((line, k) => {
    const wanted = (weights[k] ?? 0) * perWeight;
    const inside = count(line, /[.?!]/g) - 1;
    best = stops.map((stop, j) => {
      let found: (typeof best)[number] = { cost: Infinity, cuts: [] };
      if ((k === lines.length - 1) !== (j === stops.length - 1)) return found;
      for (let i = 0; i < j; i += 1) {
        const before = best[i];
        const from = stops[i]?.[1] ?? 0;
        const length = stop[0] - from;
        if (!before || before.cost === Infinity || length <= 0) continue;
        const pause = Math.min(stop[1] - stop[0], 600) / 200;
        const cost =
          before.cost +
          ((length - wanted) / (wanted * 0.3 + 150)) ** 2 +
          3 * Math.max(0, inside - (j - i - 1)) -
          pause;
        if (cost < found.cost) found = { cost, cuts: [...before.cuts, [from, stop[0]]] };
      }
      return found;
    });
  });
  const cuts = best.at(-1)?.cuts ?? [];
  if (cuts.length !== lines.length) throw new Error('no way to cut this recording into its lines');
  const end = Math.floor((sound.samples.length * 1000) / sound.rate);
  return cuts.map(([from, to]) => [Math.max(0, from - LEAD_MS), Math.min(end, to + TAIL_MS)]);
}

interface Biquad {
  readonly b: readonly [number, number, number];
  readonly a: readonly [number, number];
}

/** The two filters of BS.1770 (head, then low cut), computed for any sample rate. */
function loudnessFilters(rate: number): [Biquad, Biquad] {
  const k1 = Math.tan((Math.PI * 1681.974450955533) / rate);
  const q1 = 0.7071752369554196;
  const high = 10 ** (3.999843853973347 / 20);
  const band = high ** 0.4996667741545416;
  const d1 = 1 + k1 / q1 + k1 * k1;
  const k2 = Math.tan((Math.PI * 38.13547087602444) / rate);
  const q2 = 0.5003270373238773;
  const d2 = 1 + k2 / q2 + k2 * k2;
  return [
    {
      b: [
        (high + (band * k1) / q1 + k1 * k1) / d1,
        (2 * (k1 * k1 - high)) / d1,
        (high - (band * k1) / q1 + k1 * k1) / d1,
      ],
      a: [(2 * (k1 * k1 - 1)) / d1, (1 - k1 / q1 + k1 * k1) / d1],
    },
    { b: [1, -2, 1], a: [(2 * (k2 * k2 - 1)) / d2, (1 - k2 / q2 + k2 * k2) / d2] },
  ];
}

function filtered(samples: Float64Array, { b, a }: Biquad): Float64Array {
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return samples.map((x) => {
    const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    [x2, x1, y2, y1] = [x1, x, y1, y];
    return y;
  });
}

const mean = (values: readonly number[]): number =>
  values.reduce((a, b) => a + b, 0) / values.length;

/** Integrated loudness in LUFS of the one channel. Played by both speakers it is 3 LU louder. */
export function loudnessOf(sound: Sound): number {
  const [head, lowCut] = loudnessFilters(sound.rate);
  const weighted = filtered(filtered(sound.samples, head), lowCut);
  const size = Math.min(Math.round(sound.rate * 0.4), weighted.length);
  const step = Math.round(sound.rate * 0.1);
  const powers: number[] = [];
  for (let at = 0; at + size <= weighted.length; at += step) {
    let sum = 0;
    for (const sample of weighted.subarray(at, at + size)) sum += sample * sample;
    powers.push(sum / size);
  }
  const lufs = (power: number): number => -0.691 + 10 * Math.log10(power);
  const heard = powers.filter((power) => lufs(power) > -70);
  if (heard.length === 0) return -Infinity;
  const gate = lufs(mean(heard)) - 10;
  return lufs(mean(heard.filter((power) => lufs(power) > gate)));
}

const TAPS = 16;

/** Highest level between the samples, too (dBTP). */
export function truePeakOf({ samples }: Sound): number {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  for (const shift of [0.25, 0.5, 0.75]) {
    const taps: number[] = [];
    for (let i = -TAPS + 1; i <= TAPS; i += 1) {
      const x = i - shift;
      taps.push(
        (Math.sin(Math.PI * x) / (Math.PI * x)) * Math.cos((Math.PI * x) / (2 * TAPS)) ** 2,
      );
    }
    for (let at = 0; at < samples.length; at += 1) {
      let sum = 0;
      for (let i = 0; i < taps.length; i += 1) {
        sum += (samples[at + i - TAPS + 1] ?? 0) * (taps[i] ?? 0);
      }
      peak = Math.max(peak, Math.abs(sum));
    }
  }
  return 20 * Math.log10(peak);
}
