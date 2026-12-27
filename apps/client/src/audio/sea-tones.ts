/**
 * P1 (docs/milestones/T1.md §7.4, 12): the sounds of the tide, made of tones in code: no recording of a big bell, a chain or a creaking boat is in the
 * repository. Pure: the same samples every time.
 */
export const SEA_TONES = ['bell', 'clank', 'creak'] as const;
export type SeaTone = (typeof SEA_TONES)[number];

/** A sound that rings: parts of a base tone, each with its loudness and how long it lasts (s). */
type Partials = readonly (readonly [ratio: number, gain: number, lastsS: number])[];

/** Hum, prime, minor third, fifth and what lies over them: a bell cast long ago, two of its parts a little off, so that it beats. */
const BELL: Partials = [
  [0.5, 0.5, 2.6],
  [1, 0.8, 1.9],
  [1.004, 0.35, 1.9],
  [1.19, 0.55, 1.5],
  [1.5, 0.3, 1.1],
  [2, 0.55, 0.9],
  [2.52, 0.22, 0.5],
  [2.99, 0.2, 0.4],
  [4.1, 0.12, 0.2],
];
/** A link as thick as a thigh: low and dull, nothing in it is in tune. */
const LINK: Partials = [
  [1, 0.8, 0.24],
  [1.47, 0.6, 0.17],
  [2.09, 0.5, 0.13],
  [2.83, 0.35, 0.09],
  [4.61, 0.25, 0.05],
];

/** Reproducible noise, −1 … 1. */
function noise(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return state / 0x3fffffff - 1;
  };
}

function ring(out: Float32Array, rate: number, atS: number, hz: number, gain: number, p: Partials) {
  const from = Math.round(atS * rate);
  for (const [ratio, loud, lastsS] of p) {
    const step = (2 * Math.PI * hz * ratio) / rate;
    for (let i = from; i < out.length; i++) {
      const t = (i - from) / rate;
      // Two thousandths of a second to swell: a hard edge would only click.
      const swell = Math.min(1, t / 0.002);
      out[i]! += gain * loud * swell * Math.exp(-t / lastsS) * Math.sin(step * (i - from));
    }
  }
}

/** Wood that sticks and slips: short pushes, quicker and slower, through two hollow bodies. */
function creak(out: Float32Array, rate: number): void {
  const rough = noise(77);
  const whole = out.length / rate;
  const bodies = [
    { hz: 310, q: 0.992, a: 0, b: 0 },
    { hz: 720, q: 0.985, a: 0, b: 0 },
  ];
  let turn = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate / whole;
    turn += (26 + 34 * Math.sin(Math.PI * t) + 5 * Math.sin(17 * t)) / rate;
    let push = 0;
    if (turn >= 1) {
      turn -= 1;
      push = 0.7 + 0.3 * rough();
    }
    let sum = 0;
    for (const body of bodies) {
      const next =
        2 * body.q * Math.cos((2 * Math.PI * body.hz) / rate) * body.a -
        body.q ** 2 * body.b +
        push;
      body.b = body.a;
      body.a = next;
      sum += next;
    }
    out[i] = sum * Math.sin(Math.PI * t) ** 0.7;
  }
}

/** The samples of a tone at `rate` samples a second, its loudest one at 0.9. */
export function seaTone(tone: SeaTone, rate: number): Float32Array<ArrayBuffer> {
  const seconds = { bell: 6, clank: 0.9, creak: 1.1 }[tone];
  const out = new Float32Array(Math.round(seconds * rate));
  if (tone === 'bell') ring(out, rate, 0, 174, 1, BELL);
  else if (tone === 'creak') creak(out, rate);
  else {
    // One link lifts another and lets it fall.
    ring(out, rate, 0, 236, 0.45, LINK);
    ring(out, rate, 0.17, 205, 1, LINK);
    const grit = noise(5);
    for (const [atS, gain] of [
      [0, 0.3],
      [0.17, 0.6],
    ] as const) {
      const from = Math.round(atS * rate);
      for (let i = from; i < out.length; i++)
        out[i]! += gain * grit() * Math.exp(-(i - from) / rate / 0.008);
    }
  }
  const end = Math.round(0.03 * rate);
  for (let i = 0; i < end; i++) out[out.length - 1 - i]! *= i / end;
  const loudest = out.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  return out.map((value) => (value * 0.9) / loudest);
}

/** How loud a tone is, full up to `nearM`, gone at `farM`: the bell is meant for everybody out on the shoals. */
export const SEA_TONE_REACH: Readonly<
  Record<SeaTone, { readonly volume: number; readonly nearM: number; readonly farM: number }>
> = {
  bell: { volume: 0.7, nearM: 60, farM: 620 },
  clank: { volume: 0.35, nearM: 8, farM: 55 },
  creak: { volume: 0.22, nearM: 5, farM: 28 },
};
