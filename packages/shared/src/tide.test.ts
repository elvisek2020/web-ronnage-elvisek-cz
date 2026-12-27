import {
  encodeGroundRuns,
  encodeHeightField,
  HEIGHT_FIELD_SPACING_M,
  TIDE_RISE_SCALE,
  TideGridSchema,
  TideRulesSchema,
  ZoneTideSchema,
  type TideGrid,
} from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { composeSpeedMps } from './speed';
import {
  floodedKindAt,
  isCovered,
  openTideGround,
  runFactorOf,
  seaLevelAt,
  TIDE_COVER_STEPS,
  tideAt,
  tideKindAt,
  tidePeriodMs,
  wadeStepOf,
  wadingSpeedMps,
  waterDepthAt,
  type TideGround,
} from './tide';

/** The numbers of the first release (T1.md §3): 24:48 a tide. */
const TIDE = ZoneTideSchema.parse({
  sea_m: [-1, -0.3],
  phases_s: { ebb: 750, rising: 150, flood: 360, falling: 228 },
  warning_s: 60,
  current_from_m: -0.8,
  reach: { full_m: 14, none_m: 75, north_z: [1428, 1492] },
  gullies: [],
});
const RULES = TideRulesSchema.parse({
  wade_from_m: 0.2,
  step_mps: { 21: 6, 22: 7.2 },
  carry_after_s: 4,
  ride_mps: 12,
  along_deg: 60,
});
const PERIOD = 1_488_000;
const at = (s: number, worldMs = 0) => tideAt(TIDE, worldMs + s * 1000);

describe('the clock of the sea', () => {
  it('goes through its four parts and begins again', () => {
    expect(tidePeriodMs(TIDE)).toBe(PERIOD);
    expect(at(0)).toEqual({
      ...{ phase: 'ebb', sinceMs: 0, leftMs: 750_000, share: 0 },
      ...{ flow: 0, warning: false, tide: 0 },
    });
    expect(at(749.999)).toMatchObject({ phase: 'ebb', leftMs: 1, warning: true });
    expect(at(750)).toMatchObject({ phase: 'rising', sinceMs: 0, share: 0, warning: false });
    expect(at(900)).toMatchObject({ phase: 'flood', sinceMs: 0, leftMs: 360_000, share: 1 });
    expect(at(1260)).toMatchObject({ phase: 'falling', leftMs: 228_000, share: 1 });
    expect(at(1487.999)).toMatchObject({ phase: 'falling', leftMs: 1, tide: 0 });
    expect(at(1488)).toMatchObject({ phase: 'ebb', sinceMs: 0, tide: 1 });
  });

  it('the last minute of the ebb is the warning, and only it', () => {
    expect(at(689.9).warning).toBe(false);
    expect(at(690).warning).toBe(true);
    expect(at(1480).warning).toBe(false);
  });

  it('the level never jumps and goes only one way in each part', () => {
    let last = seaLevelAt(TIDE, 0);
    for (let s = 0; s <= 2 * 1488; s++) {
      const level = seaLevelAt(TIDE, s * 1000);
      const { phase } = at(s);
      expect(Math.abs(level - last)).toBeLessThan(0.0085);
      if (phase === 'rising') expect(level).toBeGreaterThanOrEqual(last - 1e-12);
      if (phase === 'falling') expect(level).toBeLessThanOrEqual(last + 1e-12);
      expect(level).toBeGreaterThanOrEqual(-1);
      expect(level).toBeLessThanOrEqual(-0.3);
      last = level;
    }
  });

  it('lasts what the design promises: the shoals slow 8:13, the current runs home 7:37 and out 2:28', () => {
    const seconds = { slow: 0, home: 0, out: 0 };
    for (let s = 0; s < 1488; s++) {
      // 20 cm over a shoal at -0.7 m.
      if (seaLevelAt(TIDE, s * 1000) >= -0.5) seconds.slow++;
      if (at(s).flow === 1) seconds.home++;
      if (at(s).flow === -1) seconds.out++;
    }
    expect(seconds).toEqual({ slow: 493, home: 457, out: 148 });
  });

  it('the current runs home until the last moment of high water, then out, and stands while the bottom is bare', () => {
    expect(at(700).flow).toBe(0);
    expect(at(751).flow).toBe(0);
    expect(at(1259.9).flow).toBe(1);
    expect(at(1260).flow).toBe(-1);
    expect(at(1487).flow).toBe(0);
  });

  it('is the same function over a year, forwards and backwards', () => {
    const start = Date.UTC(2026, 11, 28, 18);
    const year = 365 * 86_400_000;
    const first = new Map<number, ReturnType<typeof tideAt>>();
    for (let t = 0; t < year; t += 7_919_000) first.set(start + t, tideAt(TIDE, start + t));
    for (const [worldMs, now] of [...first].reverse()) {
      expect(tideAt(TIDE, worldMs)).toEqual(now);
      expect(now.sinceMs + now.leftMs).toBe(TIDE.phases_s[now.phase] * 1000);
      expect(now.tide).toBe(Math.floor(worldMs / PERIOD));
      expect(tideAt(TIDE, worldMs + PERIOD)).toEqual({ ...now, tide: now.tide + 1 });
    }
    expect(first.size).toBeGreaterThan(3900);
  });

  it('a flood never begins at the same hour of the game day twice in a row', () => {
    const day = 48 * 60_000;
    expect(PERIOD % day).not.toBe(0);
    expect((2 * PERIOD) % day).toBe(96_000);
  });

  it('a wrong time and one before the epoch still give an answer', () => {
    expect(tideAt(TIDE, Number.NaN)).toEqual(tideAt(TIDE, 0));
    expect(tideAt(TIDE, -1)).toMatchObject({ phase: 'falling', leftMs: 1, tide: -1 });
    expect(tideAt(TIDE, -PERIOD)).toEqual({ ...tideAt(TIDE, 0), tide: -1 });
  });

  it('a harbour knows no tide, between it and the shoals it fades', () => {
    expect(seaLevelAt(TIDE, 1_000_000, 0)).toBe(-1);
    expect(seaLevelAt(TIDE, 1_000_000)).toBeCloseTo(-0.3);
    expect(seaLevelAt(TIDE, 1_000_000, 0.5)).toBeCloseTo(-0.65);
  });
});

/** 16 × 8 m: a height for each sample every 4 m, the kind of every metre and the rise of every sample. */
function ground(
  heights: (x: number, z: number) => number,
  kind: (x: number, z: number) => number,
  rise: (x: number, z: number) => number = () => TIDE_RISE_SCALE,
): TideGround {
  const [cols, rows] = [5, 3];
  const samples = Array.from({ length: cols * rows }, (_, i) => ({
    x: (i % cols) * HEIGHT_FIELD_SPACING_M,
    z: Math.floor(i / cols) * HEIGHT_FIELD_SPACING_M,
  }));
  const height = encodeHeightField(
    samples.map(({ x, z }) => heights(x, z)),
    { cols, rows },
  );
  const kinds = Array.from({ length: 16 * 8 }, (_, i) => kind(i % 16, Math.floor(i / 16)));
  const tide: TideGrid = TideGridSchema.parse({
    ...{ cell_size_m: 1, cols: 16, rows: 8, runs: encodeGroundRuns(kinds) },
    rise: { cols, rows, runs: encodeGroundRuns(samples.map(({ x, z }) => rise(x, z))) },
  });
  return openTideGround({ tide, height }, TIDE, RULES)!;
}

describe('the ground under the water', () => {
  const FLAT = ground(
    () => -0.7,
    (x) => (x < 8 ? 1 : x < 10 ? 2 : 0),
  );

  it('says what is there, and nothing outside or without the layer', () => {
    expect(tideKindAt(FLAT, 0, 0)).toBe('shoal');
    expect(tideKindAt(FLAT, 9.99, 7.99)).toBe('gully');
    expect(tideKindAt(FLAT, 10, 3)).toBe('none');
    for (const [x, z] of [
      [-0.1, 1],
      [16, 1],
      [1, 8],
      [Number.NaN, 1],
    ] as const)
      expect(tideKindAt(FLAT, x, z)).toBe('none');
    expect(FLAT.bounds).toEqual({ c0: 0, r0: 0, c1: 9, r1: 7 });
    expect(openTideGround({}, TIDE, RULES)).toBeNull();
  });

  it('counts exactly while 20 cm stand over the ground, on the way in and out', () => {
    for (let s = 0; s < 1488; s++) {
      const depth = waterDepthAt(FLAT, TIDE, s * 1000, 3.5, 3.5);
      const kind = floodedKindAt(FLAT, at(s), 3.5, 3.5);
      // One step of `cover` is 3.5 mm.
      if (depth >= 0.2 + 0.0036) expect(kind).toBe('shoal');
      if (depth < 0.2 - 1e-9) expect(kind).toBe('none');
    }
    expect(floodedKindAt(FLAT, at(1000), 9, 1)).toBe('gully');
    expect(floodedKindAt(FLAT, at(1000), 12, 1)).toBe('none');
  });

  it('low ground is covered sooner than high ground, and higher ground the later', () => {
    const slope = ground(
      (x) => -0.9 + x * 0.02,
      () => 1,
    );
    const { cover } = slope;
    for (let col = 1; col < 16; col++) expect(cover[col]).toBeGreaterThanOrEqual(cover[col - 1]!);
    expect(cover[0]).toBeGreaterThan(0);
    // -0.9 + 0.3 = -0.6 m has 30 cm at high water, still enough.
    expect(cover[15]).toBeLessThanOrEqual(TIDE_COVER_STEPS);
  });

  it('a marked cell that never gets 20 cm does nothing', () => {
    const dry = ground(
      () => -0.45,
      () => 1,
    );
    expect(dry.cover.every((cover) => cover === 0)).toBe(true);
    expect(tideKindAt(dry, 3, 3)).toBe('none');
    expect(floodedKindAt(dry, { share: 1 }, 3, 3)).toBe('none');
    expect(dry.bounds.c1).toBeLessThan(dry.bounds.c0);
  });

  it('where the rise fades out the water comes later or not at all', () => {
    const fading = ground(
      () => -0.75,
      () => 1,
      (x) => (x >= 12 ? TIDE_RISE_SCALE : Math.round((x / 12) * TIDE_RISE_SCALE)),
    );
    expect(fading.riseAt(0, 4)).toBe(0);
    expect(fading.riseAt(6, 4)).toBeCloseTo(0.5, 1);
    expect(fading.riseAt(14, 4)).toBe(1);
    expect(tideKindAt(fading, 1, 4)).toBe('none');
    expect(tideKindAt(fading, 15, 4)).toBe('shoal');
    expect(fading.cover[8]).toBeGreaterThan(fading.cover[15]!);
  });

  it('nothing is covered at low water, whatever the number', () => {
    expect(isCovered(0, 1)).toBe(false);
    expect(isCovered(1, 0)).toBe(false);
    expect(isCovered(TIDE_COVER_STEPS, 1)).toBe(true);
    expect(isCovered(TIDE_COVER_STEPS, 0.99)).toBe(false);
  });
});

describe('wading', () => {
  const step = (level: number) => wadeStepOf(level, RULES.step_mps, 5);

  it('a level gives a better step: 5, 6, 7.2, and from 23 on the water slows nobody', () => {
    expect([1, 4, 20, 21, 22, 23, 40].map(step)).toEqual([5, 5, 5, 6, 7.2, null, null]);
  });

  it('between two levels the lower one counts, and it is never less than walking', () => {
    expect(wadeStepOf(24, { 21: 6, 25: 8 }, 5)).toBe(6);
    expect(wadeStepOf(21, { 21: 4 }, 5)).toBe(5);
    expect(wadeStepOf(10, { 9: 7, 10: 8 }, 5)).toBe(8);
  });

  const speeds = { runFactor: 1.8, walkMps: 5 };
  const factor = (wadeStep: number | null, intent = true, locked = false) =>
    runFactorOf({ intent, locked, wadeStep }, speeds);

  it('gives the factor of running, and in the water the one of the step', () => {
    expect(factor(null)).toBe(1.8);
    expect(factor(5)).toBe(1);
    expect(factor(6)).toBe(1.2);
    expect(factor(7.2)).toBe(7.2 / 5);
    expect(factor(20)).toBe(1.8);
  });

  it('who walks or fights notices no water', () => {
    for (const wadeStep of [null, 5, 6, 7.2]) {
      expect(factor(wadeStep, false)).toBe(1);
      expect(factor(wadeStep, true, true)).toBe(1);
    }
    expect(
      runFactorOf({ intent: true, locked: false, wadeStep: 6 }, { ...speeds, runFactor: 1 }),
    ).toBe(1);
  });

  it('the client predicts the very double of the server, under every effect', () => {
    for (const effects of [1, 0.7, 1.15, 1.3]) {
      const own = { ...speeds, effects };
      const dry = composeSpeedMps(5, { effects, locomotion: 1.8 });
      const walking = composeSpeedMps(5, { effects });
      for (const wadeStep of [5, 6, 7.2]) {
        const server = composeSpeedMps(5, { effects, locomotion: factor(wadeStep) });
        expect(wadingSpeedMps(dry, own, wadeStep)).toBe(server);
        expect(wadingSpeedMps(walking, own, wadeStep)).toBe(walking);
      }
      expect(wadingSpeedMps(dry, own, null)).toBe(dry);
    }
  });

  it('staff in the test mode runs through the water as over land', () => {
    const dry = composeSpeedMps(5, { gm: 3, locomotion: 1.8 });
    expect(wadingSpeedMps(dry, { ...speeds, effects: 1 }, 5)).toBe(dry);
  });
});
