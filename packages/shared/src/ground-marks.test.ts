import type { MarkRules, MarkShape } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  fairWarnMs,
  insideMark,
  type PlacedMark,
  walkBeforeHitM,
  wayOut,
  worstWayOutM,
} from './ground-marks';

const RULES: MarkRules = {
  grace_m: 0.3,
  network_ms: 200,
  tick_ms: 100,
  reaction_ms: 600,
  reserve_ms: 200,
  min_warn_s: 1.5,
  min_warn_plain_s: 2,
  max_way_out_m: 8,
};
const PACE = 5;
/** Every shape of the design (§4.3) with its longest way out (m) and shortest warning (s). */
const SHAPES: readonly [shape: MarkShape, wayM: number, warnS: number][] = [
  [{ kind: 'circle', r: 2.5 }, 2.2, 1.6],
  [{ kind: 'circle', r: 3 }, 2.7, 1.7],
  [{ kind: 'circle', r: 4 }, 3.7, 1.9],
  [{ kind: 'circle', r: 5 }, 4.7, 2.1],
  [{ kind: 'cone', r: 6, deg: 90 }, 2.2, 1.6],
  [{ kind: 'cone', r: 7, deg: 100 }, 2.7, 1.7],
  [{ kind: 'cone', r: 5, deg: 180 }, 2.2, 1.6],
  [{ kind: 'line', len: 12, w: 3 }, 1.2, 1.5],
  [{ kind: 'line', len: 28, w: 4 }, 1.7, 1.5],
  [{ kind: 'line', len: 2, w: 6 }, 0.7, 1.5],
  [{ kind: 'ring', inner: 5, r: 14 }, 4.2, 2],
  // V1: without a crust it is a circle; with one crusts.test.ts takes over.
  [{ kind: 'flood', r: 5 }, 4.7, 2.1],
];

/** The shape in words, without any edge: distance and angle from the origin, metres along the view and across. */
function byHand(shape: MarkShape, x: number, z: number, heading: number): boolean {
  const away = Math.hypot(x, z);
  const angle = Math.abs(Math.atan2(Math.sin(heading), Math.cos(heading)) - Math.atan2(x, z));
  const off = Math.min(angle, 2 * Math.PI - angle);
  const ahead = away * Math.cos(off);
  const across = away * Math.sin(off);
  switch (shape.kind) {
    case 'circle':
    case 'flood':
      return away <= shape.r;
    case 'ring':
      return away <= shape.r && away >= shape.inner;
    case 'cone':
      return away <= shape.r && off <= (shape.deg * Math.PI) / 360;
    case 'line':
      return ahead >= 0 && ahead <= shape.len && across <= shape.w / 2;
  }
}
const reachOf = (shape: MarkShape) => (shape.kind === 'line' ? shape.len : shape.r) + 1;
function* gridOf(shape: MarkShape, step: number) {
  const r = reachOf(shape);
  // Off the round numbers: no point lies exactly on an edge.
  for (let x = -r + 0.013; x <= r; x += step)
    for (let z = -r + 0.017; z <= r; z += step) yield { x, z };
}
const placed = (shape: MarkShape, heading = 0): PlacedMark => ({ shape, x: 0, z: 0, heading });
const everywhere = { walkable: () => true, maxM: 20, graceM: RULES.grace_m };

describe.each(SHAPES)('%j', (shape, wayM, warnS) => {
  it.each([0, 1, Math.PI / 2, -2.4])('is the drawn shape, turned by %f', (heading) => {
    const mark = { ...placed(shape, heading), x: 40, z: 70 };
    const wrong = [...gridOf(shape, 0.21)].filter(
      ({ x, z }) => insideMark(mark, 40 + x, 70 + z, 0) !== byHand(shape, x, z, heading),
    );
    expect(wrong).toEqual([]);
  });

  it('is judged as much smaller as the grace says, on every edge', () => {
    const mark = placed(shape, 0.7);
    const rim = Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12);
    for (const { x, z } of gridOf(shape, 0.37)) {
      // Everything within the grace around a judged point is drawn.
      if (!insideMark(mark, x, z, RULES.grace_m)) continue;
      const drawn = rim.every((a) =>
        insideMark(mark, x + 0.299 * Math.sin(a), z + 0.299 * Math.cos(a), 0),
      );
      expect(drawn, `${x} ${z}`).toBe(true);
    }
  });

  it('has the longest way out and the shortest warning of the design', () => {
    expect(worstWayOutM(shape, RULES.grace_m)).toBeCloseTo(wayM, 1);
    // Rounded up to a tenth, as the content writes it.
    expect(Math.ceil(fairWarnMs(shape, RULES, PACE) / 100) / 10).toBe(warnS);
    expect(fairWarnMs(shape, RULES, PACE, true)).toBeGreaterThanOrEqual(2000);
  });

  it('is left from everywhere within the shortest fair warning, by a shortest way', () => {
    const mark = placed(shape, 2);
    const maxM = walkBeforeHitM(fairWarnMs(shape, RULES, PACE), RULES, PACE);
    let longest = 0;
    for (const { x, z } of gridOf(shape, 0.19)) {
      if (!insideMark(mark, x, z, RULES.grace_m)) continue;
      const way = wayOut(mark, { x, z }, { ...everywhere, maxM });
      expect(way, `${x} ${z}`).not.toBeNull();
      const { m, ...to } = way!;
      expect(insideMark(mark, to.x, to.z, RULES.grace_m)).toBe(false);
      expect(Math.hypot(to.x - x, to.z - z)).toBeLessThanOrEqual(m + 0.051);
      longest = Math.max(longest, m);
    }
    expect(longest).toBeLessThanOrEqual(wayM + 0.06);
    expect(longest).toBeGreaterThan(wayM - 0.2);
  });
});

it('R2.4: a ring near the player: the way into its middle counts, not the one over the whole arena', () => {
  const shape: MarkShape = { kind: 'ring', inner: 4, r: 36 };
  expect(worstWayOutM(shape, RULES.grace_m)).toBeCloseTo(15.7);
  expect(worstWayOutM(shape, RULES.grace_m, 9)).toBeCloseTo(4.7);
  expect(fairWarnMs(shape, RULES, PACE, false, 9)).toBe(2040);
  const from = { x: 8.99, z: 0 };
  const way = wayOut(placed(shape), from, everywhere)!;
  expect(way.m).toBeCloseTo(4.69, 1);
  expect(insideMark(placed(shape), way.x, way.z, RULES.grace_m)).toBe(false);
});

describe('ways out', () => {
  const circle = placed({ kind: 'circle', r: 3 });
  const from = { x: 1, z: 0 };

  it('nobody outside has to walk, unless the place is not free', () => {
    expect(wayOut(circle, { x: 4, z: 0 }, everywhere)).toEqual({ x: 4, z: 0, m: 0 });
    const way = wayOut(circle, { x: 4, z: 0 }, { ...everywhere, free: (x) => x > 6 });
    expect(way!.x).toBeGreaterThan(6);
    expect(way!.m).toBeCloseTo(2.6, 0);
  });

  it('leads straight over the nearest edge, and around when a wall stands there', () => {
    const near = wayOut(circle, from, everywhere)!;
    expect([near.x, near.z, near.m]).toEqual([expect.closeTo(2.75), 0, expect.closeTo(1.7)]);
    const wall = (x: number, z: number) => !(x > 1.5 && x < 2 && Math.abs(z) < 2);
    const around = wayOut(circle, from, { ...everywhere, walkable: wall })!;
    expect(around.m).toBeGreaterThan(2);
    expect(around.m).toBeLessThan(3.6);
    expect(insideMark(circle, around.x, around.z, RULES.grace_m)).toBe(false);
    // The same wall is too much for somebody with less time.
    expect(wayOut(circle, from, { ...everywhere, walkable: wall, maxM: 2 })).toBeNull();
  });

  it('there is none out of a closed yard, nor through the corner between two closed cells', () => {
    const yard = (x: number, z: number) => Math.abs(x) < 1.5 && Math.abs(z) < 1.5;
    expect(wayOut(circle, from, { ...everywhere, walkable: yard })).toBeNull();
    const corner = (x: number, z: number) => yard(x, z) || (x > 1.5 && z > 1.5);
    expect(wayOut(circle, from, { ...everywhere, walkable: corner })).toBeNull();
    const gate = (x: number, z: number) => corner(x, z) || (x > 1.5 && z > 1);
    expect(wayOut(circle, from, { ...everywhere, walkable: gate })).not.toBeNull();
  });

  it('a wall across the straight line is seen although its far side is open', () => {
    const line = placed({ kind: 'line', len: 20, w: 3 });
    const thin = (x: number) => !(x >= 1 && x < 1.5);
    const way = wayOut(line, { x: 0.5, z: 10 }, { ...everywhere, walkable: thin })!;
    expect(way.x).toBeLessThan(-1.2);
  });

  it('a second mark on the way is walked through, never the end', () => {
    const other: PlacedMark = { ...circle, x: 4 };
    const free = (x: number, z: number) => !insideMark(other, x, z, RULES.grace_m);
    const way = wayOut(circle, from, { ...everywhere, free })!;
    expect(free(way.x, way.z)).toBe(true);
    expect(insideMark(circle, way.x, way.z, RULES.grace_m)).toBe(false);
  });
});

describe('time to leave', () => {
  it('a longer way, a slower network and a slower walk need a longer warning', () => {
    const shape: MarkShape = { kind: 'circle', r: 5 };
    expect(fairWarnMs(shape, RULES, PACE)).toBe(2040);
    expect(fairWarnMs(shape, { ...RULES, network_ms: 400 }, PACE)).toBe(2240);
    expect(fairWarnMs(shape, RULES, 4)).toBe(2275);
    expect(fairWarnMs({ kind: 'circle', r: 0.2 }, RULES, PACE)).toBe(1500);
  });

  it('nobody walks before he has seen it', () => {
    expect(walkBeforeHitM(1100, RULES, PACE)).toBe(0);
    expect(walkBeforeHitM(500, RULES, PACE)).toBe(0);
    expect(walkBeforeHitM(2100, RULES, PACE)).toBe(5);
  });
});
