/** M6.3: the fall of the coast, the rock beside it and the breakers on the stacks. */
import type { MapProp } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  FALL_STRANDS,
  STREAM_MAX_SLOPE,
  buildCoastFall,
  coastPoolGeometry,
  planCoastFall,
  springRocks,
} from './coast-fall';
import { blockFaces, buildFallRocks, fallBlocks, fallRocksOf } from './fall-rocks';
import { ledgeWoods } from './scatter-layer';
import { buildSplashes } from './surf-splash';

const FALL: MapProp = {
  model: 'waterfall',
  x: 640,
  z: 1060,
  rot: 0,
  scale: 1,
  width: 8,
  height: 16,
};
const POOL_Y = 9;
/** A cliff north of the fall with a notch that bends to the east; the pool lies south of it. */
const heightAt = (x: number, z: number): number => {
  const back = FALL.z - z;
  if (back <= 0) return POOL_Y - 0.4;
  if (back < 4) return POOL_Y - 0.4 + (back / 4) * 16;
  const middle = 640 + Math.max(0, back - 6) * 0.3;
  return POOL_Y + 15.6 + 0.4 * (back - 4) + Math.min(3, 0.4 * Math.abs(x - middle));
};
const rock = (x: number, z: number, scale: number): MapProp => ({
  model: 'rock_large',
  x,
  z,
  rot: 0,
  scale,
});

describe('fall of the coast', () => {
  const plan = planCoastFall(FALL, heightAt, POOL_Y);

  it('comes down the notch, always downhill, and leaves it at the edge of the cliff', () => {
    expect(plan.lip[2]).toBeCloseTo(FALL.z - 4, 0);
    expect(plan.lip[1]).toBeGreaterThan(heightAt(plan.lip[0], plan.lip[2]));
    expect(plan.stream[0]![0]).toBeGreaterThan(641);
    for (let k = 1; k < plan.stream.length; k++) {
      expect(plan.stream[k]![1]).toBeLessThanOrEqual(plan.stream[k - 1]![1]);
    }
    // It lands in the pool, in front of the rock.
    expect(plan.foot[2]).toBeGreaterThan(FALL.z);
    expect(plan.foot[1]).toBe(POOL_Y);
  });

  it('springs up at the foot of a face, round and in curves, between blocks (M6.4)', () => {
    // Behind 9 m of gentle bed a second step of the rock, as on the real map.
    const stepped = (x: number, z: number): number => {
      const back = FALL.z - z;
      return heightAt(x, z) + 1.6 * Math.max(0, back - 13);
    };
    const { stream, lip } = planCoastFall(FALL, stepped, POOL_Y);
    expect(FALL.z - stream[0]![2]).toBeLessThan(13.5);
    expect(lip[2] - stream[0]![2]).toBeGreaterThan(5);
    let before: number | null = null;
    for (let k = 1; k < stream.length; k++) {
      const [a, b] = [stream[k - 1]!, stream[k]!];
      const run = Math.hypot(b[0] - a[0], b[2] - a[2]);
      expect((a[1] - b[1]) / run, `step ${k}`).toBeLessThanOrEqual(STREAM_MAX_SLOPE);
      const heading = Math.atan2(b[0] - a[0], b[2] - a[2]);
      if (before !== null) expect(Math.abs(heading - before), `bend ${k}`).toBeLessThan(0.45);
      before = heading;
    }
    // Round, not a needle: half a metre wide within the first metre.
    const { run } = buildCoastFall(planCoastFall(FALL, stepped, POOL_Y));
    expect(run[1]!).toBeGreaterThan(0.2);
    expect(run[7 * 3 + 1]!).toBeGreaterThan(0.5);
    for (const rock of springRocks(planCoastFall(FALL, stepped, POOL_Y)))
      expect(Math.hypot(rock.x - stream[0]![0], rock.z - stream[0]![2])).toBeLessThan(2.2);
  });

  it('falls in strands of different width with clear gaps at the foot', () => {
    const arrays = buildCoastFall(plan);
    expect(new Set(FALL_STRANDS.map((s) => s.foot[1])).size).toBe(FALL_STRANDS.length);
    const strands = FALL_STRANDS.filter((s) => s.body > 0).sort((a, b) => a.foot[0] - b.foot[0]);
    for (let k = 1; k < strands.length; k++) {
      const [a, b] = [strands[k - 1]!, strands[k]!];
      expect(b.foot[0] - b.foot[1]).toBeGreaterThan(a.foot[0] + a.foot[1] - 0.02);
    }
    const count = arrays.positions.length / 3;
    expect(Math.max(...arrays.index)).toBe(count - 1);
    expect(arrays.positions.every(Number.isFinite)).toBe(true);
    // Seconds since the source grow with the drop: the pattern moves with the water.
    for (let v = 0; v < count; v++) expect(arrays.run[v * 3 + 2]).toBeGreaterThanOrEqual(0);
  });

  it('lays the foam on the real water', () => {
    const pool = coastPoolGeometry(plan, (_x, z) => (z > FALL.z + 4 ? POOL_Y + 0.5 : Number.NaN));
    const position = pool.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      expect(y).toBeGreaterThan(POOL_Y);
      expect(y).toBeLessThan(POOL_Y + 1.6);
    }
  });
});

describe('rock of the fall', () => {
  it('takes only the rocks beside a fall of the coast', () => {
    const near = rock(650, 1058, 3);
    expect(fallRocksOf([FALL, near, rock(700, 1058, 3)])).toEqual([near]);
    expect(fallRocksOf([{ ...FALL, z: 470 }, rock(650, 468, 3)])).toEqual([]);
  });

  it('is split stone: closed blocks with a few flat sides', () => {
    const faces = blockFaces(17, 18);
    expect(faces.length).toBeGreaterThan(9);
    for (const { normal, points } of faces) {
      const d = points[0]!.reduce((sum, value, k) => sum + value * normal[k]!, 0);
      for (const point of points) {
        expect(point.reduce((sum, value, k) => sum + value * normal[k]!, 0)).toBeCloseTo(d, 6);
        expect(Math.hypot(...point)).toBeLessThan(1.7);
      }
    }
    expect(blockFaces(17, 18)).toEqual(faces);
  });

  it('sits in the slope and leans smaller blocks on the buttresses', () => {
    const level = () => 5;
    const small = fallBlocks(rock(650, 1064, 1), level);
    expect(small).toHaveLength(1);
    // A third of the block is under the ground.
    const { y, radius } = small[0]!;
    expect((5 - (y - radius)) / (2 * radius)).toBeCloseTo(0.36, 2);
    expect(fallBlocks(rock(650, 1064, 3), level).length).toBeGreaterThan(3);
    const arrays = buildFallRocks([rock(642, 1061, 1), rock(658, 1061, 1)], [FALL], level);
    const wet = (east: boolean) =>
      Math.max(...[...arrays.wet].filter((_, v) => arrays.positions[v * 3]! > 650 === east));
    expect(wet(false)).toBeGreaterThan(0.8);
    expect(wet(true)).toBe(0);
  });
});

describe('ridges and stacks of the coast', () => {
  it('gathers the trees of steep ground and leaves gentle ground alone', () => {
    expect(ledgeWoods(300, 1200, 0.95)).toBe(1);
    let woods = 0;
    let bare = 0;
    for (let x = 200; x < 440; x += 4) {
      for (let z = 1040; z < 1400; z += 4) {
        if (ledgeWoods(x, z, 0.75) > 1) woods++;
        else bare++;
      }
    }
    expect(woods).toBeGreaterThan(300);
    expect(bare).toBeGreaterThan(woods);
  });

  it('breaks waves on the largest stacks only, one after the other', () => {
    const crags = Array.from({ length: 12 }, (_, k) => ({
      x: 700 + k * 12,
      z: 1480,
      radius: 0.8 + k * 0.4,
      height: 4,
    }));
    const arrays = buildSplashes(crags, -1);
    const turns = new Set([...arrays.turns].filter((_, i) => i % 2 === 0));
    expect(turns.size).toBe(8);
    for (let i = 0; i < arrays.throws.length; i += 4) {
      expect(arrays.throws[i + 1]).toBeGreaterThan(0);
      expect(arrays.throws[i + 3]).toBeGreaterThan(0);
    }
    expect(buildSplashes([], 0).positions).toHaveLength(0);
  });
});
