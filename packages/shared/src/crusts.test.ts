import type { CrustRules, MarkRules, MarkShape } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  burnsAt,
  carrierOf,
  clodPlaces,
  type Crust,
  crustGoneAtMs,
  crustsLostTo,
  crustSpotOf,
  type GroundFire,
  type LaidCrust,
  needsHop,
  onCrust,
  strikesAt,
  wayToCrust,
} from './crusts';
import { fairWarnMs, insideMark, type PlacedMark, walkBeforeHitM } from './ground-marks';

const GRACE = 0.3;
const MARKS: MarkRules = {
  grace_m: GRACE,
  network_ms: 200,
  tick_ms: 100,
  reaction_ms: 600,
  reserve_ms: 200,
  min_warn_s: 1.5,
  min_warn_plain_s: 2,
  max_way_out_m: 8,
};
const RULES: CrustRules = { breaks_m: 2.5, clods: { r: 3, near_m: 6, hop_m: 2 } };
const FLOOD: MarkShape = { kind: 'flood', r: 30 };
const flood: PlacedMark = { shape: FLOOD, x: 0, z: 0, heading: 0 };

const laid = (id: number, x: number, z: number, more: Partial<LaidCrust> = {}): LaidCrust => ({
  ...{ id, x, z, r: 3, laidMs: id * 1000, untilMs: id * 1000 + 45_000 },
  ...more,
});
const ids = (crusts: readonly LaidCrust[]) => crusts.map(({ id }) => id);
/** Metres of glow between somebody and a crust, and between two crusts. */
const edgeM = (from: { x: number; z: number }, crust: Crust) =>
  Math.max(0, Math.hypot(crust.x - from.x, crust.z - from.z) - crust.r);
const glowM = (a: Crust, b: Crust) => Math.max(0, Math.hypot(a.x - b.x, a.z - b.z) - a.r - b.r);
/** Always the same numbers, spread over 0–1. */
function* rolls(seed: number): Generator<number, never> {
  for (let state = seed; ;) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    yield state / 2 ** 32;
  }
}

describe('on a crust', () => {
  it('counts whoever only touches its edge, a flood misses him', () => {
    const crust = laid(1, 10, 0);
    for (const [x, on] of [
      [7, true],
      [6.71, true],
      [6.69, false],
      [13.29, true],
      [13.31, false],
    ] as const) {
      expect(onCrust(crust, x, 0, GRACE), `${x}`).toBe(on);
      expect(strikesAt(flood, [crust], x, 0, GRACE), `${x}`).toBe(!on);
    }
    expect(strikesAt(flood, [], 10, 0, GRACE)).toBe(true);
    expect(strikesAt(flood, [], 30, 0, GRACE)).toBe(false);
  });

  it('only a flood asks for it: every other blow strikes on a crust too', () => {
    const shapes: MarkShape[] = [
      { kind: 'circle', r: 3 },
      { kind: 'cone', r: 7, deg: 100 },
      { kind: 'line', len: 14, w: 3 },
      { kind: 'ring', inner: 0.5, r: 9 },
    ];
    for (const shape of shapes) {
      const mark = { shape, x: 0, z: -1, heading: 0 };
      expect(strikesAt(mark, [laid(1, 0, 0)], 0, 0, GRACE)).toBe(insideMark(mark, 0, 0, GRACE));
      expect(strikesAt(mark, [laid(1, 0, 0)], 0, 0, GRACE)).toBe(true);
    }
  });

  it('one carries at a time: the one that melts already, then the nearest', () => {
    const [near, far] = [laid(1, 1, 0), laid(2, -2, 0)];
    expect(carrierOf([far, near], 0, 0, GRACE)).toBe(near);
    const melting = { ...far, carriesSinceMs: 5 };
    expect(carrierOf([near, melting], 0, 0, GRACE)).toBe(melting);
    expect(carrierOf([{ ...near, carriesSinceMs: 9 }, melting], 0, 0, GRACE)).toBe(melting);
    expect(carrierOf([laid(4, 0, 1), laid(3, 0, -1)], 0, 0, GRACE)?.id).toBe(3);
    expect(carrierOf([near, far], 0, 9, GRACE)).toBeNull();
  });
});

describe('does it burn here', () => {
  const fire = (hazard: string, shape: MarkShape, x = 0): GroundFire => ({
    hazard,
    mark: { shape, x, z: 0, heading: 0 },
  });
  const glow = fire('glow', FLOOD);
  const patch = fire('patch', { kind: 'circle', r: 2 }, 20);
  const crack = (x: number) => (x > 5 && x < 6 ? 'crack' : null);
  const now = { mapAt: crack, fires: [patch, glow], crusts: [] as Crust[], graceM: GRACE };

  it('asks the map, then the fires in their order', () => {
    expect(burnsAt(now, 5.5, 0)).toEqual({ hazard: 'crack', fire: null });
    expect(burnsAt(now, 20, 0)?.fire).toBe(patch);
    expect(burnsAt(now, 0, 0)?.fire).toBe(glow);
    expect(burnsAt(now, 40, 0)).toBeNull();
    // What only touches the edge does not burn, as before crusts.
    expect(burnsAt({ ...now, fires: [patch] }, 21.8, 0)).toBeNull();
  });

  it('never on a crust, whatever lies below it, and everywhere beside it', () => {
    const crusts = [laid(1, 5, 0), laid(2, 20, 0)];
    for (let x = -31; x <= 31; x += 0.17) {
      for (let z = -4; z <= 4; z += 0.31) {
        const on = crusts.some((crust) => onCrust(crust, x, z, GRACE));
        const without = burnsAt(now, x, z);
        expect(burnsAt({ ...now, crusts }, x, z)).toEqual(on ? null : without);
      }
    }
  });
});

describe('where a blow leaves its crust', () => {
  const target = { x: 6, z: 0 };
  const at = (shape: MarkShape) => crustSpotOf({ shape, x: 0, z: 0, heading: Math.PI / 2 }, target);

  it('the middle of a circle, the feet of whom a cone or a line was aimed at', () => {
    expect(at({ kind: 'circle', r: 3 })).toEqual({ x: 0, z: 0 });
    for (const shape of [
      { kind: 'cone', r: 7, deg: 100 },
      { kind: 'line', len: 14, w: 3 },
    ] as const) {
      expect(at(shape)?.x).toBeCloseTo(6, 9);
      expect(at(shape)?.z).toBeCloseTo(0, 9);
    }
  });

  it('never where nothing has struck', () => {
    expect(at({ kind: 'cone', r: 5, deg: 100 })?.x).toBeCloseTo(5, 9);
    expect(at({ kind: 'line', len: 4, w: 3 })?.x).toBeCloseTo(4, 9);
    expect(at({ kind: 'ring', inner: 3, r: 9 })).toBeNull();
    expect(at(FLOOD)).toBeNull();
  });
});

describe('what a new crust takes away', () => {
  it('struck again it breaks: whoever goes back to one spot owns one crust', () => {
    const lost = crustsLostTo(
      [laid(1, 0, 0), laid(2, 2.4, 0), laid(3, 2.5, 0)],
      { x: 0, z: 0 },
      5,
      RULES,
    );
    expect(ids(lost.broke)).toEqual([1, 2]);
    expect(lost.crumbled).toEqual([]);
  });

  it('the oldest crumbles when too many lie there; what broke makes room first', () => {
    const five = [5, 3, 1, 4, 2].map((id) => laid(id, id * 5, 0));
    expect(ids(crustsLostTo(five, { x: 40, z: 0 }, 5, RULES).crumbled)).toEqual([1]);
    expect(ids(crustsLostTo(five, { x: 40, z: 0 }, 3, RULES).crumbled)).toEqual([1, 2, 3]);
    const again = crustsLostTo(five, { x: 15, z: 0 }, 5, RULES);
    expect([ids(again.broke), ids(again.crumbled)]).toEqual([[3], []]);
  });

  it('the one that carries somebody through the glow crumbles last of all', () => {
    const three = [laid(1, 0, 0, { carriesSinceMs: 5 }), laid(2, 9, 0), laid(3, 18, 0)];
    expect(ids(crustsLostTo(three, { x: 27, z: 0 }, 3, RULES).crumbled)).toEqual([2]);
  });

  it('clods break but do not count', () => {
    const clods = [laid(1, 0, 0, { clod: true }), laid(2, 9, 0, { clod: true })];
    const lost = crustsLostTo([...clods, laid(3, 20, 0)], { x: 0, z: 0 }, 1, RULES);
    expect([ids(lost.broke), ids(lost.crumbled)]).toEqual([[1], [3]]);
  });
});

describe('when a crust is gone', () => {
  const long = { glowEndsMs: 108_000, carriesMs: 4000 };

  it('by itself after its time, but never while a flood comes that nobody used it in', () => {
    expect(crustGoneAtMs({ untilMs: 50_000 }, null)).toBe(50_000);
    expect(crustGoneAtMs({ untilMs: 102_000 }, long)).toBe(108_000);
    expect(crustGoneAtMs({ untilMs: 130_000 }, long)).toBe(130_000);
  });

  it('carries one flood: melted after its share, at the latest with the glow', () => {
    const used = (carriesSinceMs: number) =>
      crustGoneAtMs({ untilMs: 130_000, carriesSinceMs }, long);
    expect(used(100_000)).toBe(104_000);
    expect(used(106_000)).toBe(108_000);
    expect(crustGoneAtMs({ untilMs: 130_000, carriesSinceMs: 100_000 }, null)).toBe(100_000);
  });

  it('two that touch carry a whole long flood without a step', () => {
    let crusts = [laid(1, 0, 0), laid(2, 2.6, 0)];
    for (let nowMs = 100_000; nowMs < long.glowEndsMs; nowMs += 100) {
      crusts = crusts.filter((crust) => nowMs < crustGoneAtMs(crust, long));
      const carrier = carrierOf(crusts, 1.3, 0, GRACE);
      expect(carrier, `${nowMs}`).not.toBeNull();
      crusts = crusts.map((crust) =>
        crust === carrier ? { ...crust, carriesSinceMs: crust.carriesSinceMs ?? nowMs } : crust,
      );
    }
    expect(crusts.filter((crust) => long.glowEndsMs < crustGoneAtMs(crust, long))).toEqual([]);
  });

  it('only a glow longer than a crust asks for a second one', () => {
    expect(needsHop({ s: 4, carries_s: 4 })).toBe(false);
    expect(needsHop({ s: 8, carries_s: 4 })).toBe(true);
  });
});

describe('clods', () => {
  const { clods } = RULES;
  const open = { hop: false, isFree: () => true, turn: 0 };
  const me = { x: 0, z: 0 };

  it('nothing falls where a crust lies near enough', () => {
    expect(clodPlaces(me, [laid(1, 9, 0)], clods, open)).toEqual([]);
    expect(clodPlaces(me, [laid(1, 9.1, 0)], clods, open)).toHaveLength(1);
    expect(clodPlaces(me, [laid(1, 9, 0), laid(2, 9, 8)], clods, { ...open, hop: true })).toEqual(
      [],
    );
    expect(
      clodPlaces(me, [laid(1, 9, 0), laid(2, 9, 8.1)], clods, { ...open, hop: true }),
    ).toHaveLength(1);
  });

  it('from anywhere in the arena everybody has a crust in reach, and before a long flood a second one beside it', () => {
    const arenaM = 13;
    const isFree = (x: number, z: number) => Math.hypot(x, z) <= arenaM - clods.r;
    const roll = rolls(7);
    const next = () => roll.next().value;
    const place = () => {
      const [turn, m] = [2 * Math.PI * next(), arenaM * Math.sqrt(next())];
      return { x: m * Math.sin(turn), z: m * Math.cos(turn) };
    };
    // How long a flood warns: whoever sees it gets there at walking speed, or the content is refused.
    const reachM = walkBeforeHitM(fairWarnMs(FLOOD, MARKS, 5, false, clods.near_m), MARKS, 5);
    for (let i = 0; i < 4000; i++) {
      const from = place();
      const crusts = Array.from({ length: Math.floor(next() * 4) }, (_, id) => {
        const { x, z } = place();
        return laid(id, x, z);
      });
      const fallen = clodPlaces(from, crusts, clods, { hop: true, isFree, turn: next() });
      expect(fallen.length).toBeLessThanOrEqual(2);
      const all: Crust[] = [...crusts, ...fallen];
      const [first] = all.toSorted((a, b) => edgeM(from, a) - edgeM(from, b));
      expect(edgeM(from, first!)).toBeLessThanOrEqual(clods.near_m + 1e-9);
      expect(all.some((one) => one !== first && glowM(one, first!) <= clods.hop_m + 1e-9)).toBe(
        true,
      );
      // What counts is the way of the judge, the mercy at the edge included.
      expect(edgeM(from, first!) - GRACE).toBeLessThanOrEqual(reachM + 1e-3);
      for (const one of fallen) expect(isFree(one.x, one.z) || one.x === from.x).toBe(true);
    }
  });

  it('where nothing is free one falls under his feet', () => {
    const shut = { ...open, isFree: () => false };
    expect(clodPlaces(me, [], clods, shut)).toEqual([{ x: 0, z: 0, r: 3 }]);
  });
});

describe('the way to a crust', () => {
  const free = { walkable: () => true, maxM: 12 };

  it('is straight to the nearest edge, and none when he stands on one', () => {
    const crusts = [laid(1, 10, 0), laid(2, 0, 8)];
    expect(wayToCrust(crusts, { x: 0, z: 0 }, free)?.m).toBeCloseTo(5, 9);
    expect(wayToCrust(crusts, { x: 8, z: 0 }, free)).toEqual({ x: 8, z: 0, m: 0 });
    expect(wayToCrust(crusts, { x: 0, z: 0 }, { ...free, maxM: 4.9 })).toBeNull();
    expect(wayToCrust([], { x: 0, z: 0 }, free)).toBeNull();
    const elsewhere = { ...free, free: (_x: number, z: number) => z < 4 };
    expect(wayToCrust(crusts, { x: 0, z: 0 }, elsewhere)?.m).toBeCloseTo(7, 9);
  });

  it('goes round a wall, or takes the other one', () => {
    // A wall across z = 3 with its end at x = 3.
    const walkable = (x: number, z: number) => !(z >= 3 && z < 4 && x < 3);
    const way = wayToCrust([laid(1, 0, 8)], { x: 0, z: 0 }, { walkable, maxM: 12 });
    expect(way!.m).toBeGreaterThan(6);
    expect(way!.m).toBeLessThan(10);
    const other = wayToCrust(
      [laid(1, 0, 8), laid(2, 9, -1)],
      { x: 0, z: 0 },
      { walkable, maxM: 12 },
    );
    expect(other!.m).toBeLessThan(6.2);
  });
});
