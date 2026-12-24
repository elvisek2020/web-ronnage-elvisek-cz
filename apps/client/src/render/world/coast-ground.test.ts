/** M6.3: meadow swathes, tufts, banks and road marks of the coast. */
import type { GroundType, MapProp } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  MEADOW_FLOWERS,
  coastGroundGlsl,
  coastRockGlsl,
  flowerOf,
  meadowAt,
  shaderNoise,
  wetFallsOf,
} from './coast-ground';
import type { GroundField } from './ground-palette';
import { coastShare } from './ground-cover';
import { buildMeadowArrays, tuftChance } from './meadow-patches';
import { buildRutArrays, buildVergeStones, roadTraces, traceRoad } from './road-marks';
import type { TerrainHeights } from './terrain-heights';
import { DEFAULT_TERRAIN_DETAIL, tileChannels, tileFragmentCode } from './terrain-world-material';
import { planTerrainChannels } from './terrain-tiles';

describe('meadow of the coast', () => {
  it('cross-fades noise levels without a jump on circles around the camera', () => {
    // Lattice scale and offset of both taps, read from the shader text itself.
    const taps = (glsl: string) =>
      [...glsl.matchAll(/wNoise\(\w+ \* exp2\(-\w+( - 1\.0)?\) \+ ([\d.]+)\)/g)].map((m) => ({
        step: m[1] ? 1 : 0,
        offset: Number(m[2]),
      }));
    const plan = planTerrainChannels(null);
    const channels = tileChannels(plan, [], DEFAULT_TERRAIN_DETAIL, 6, () => null);
    const old = tileFragmentCode(channels, DEFAULT_TERRAIN_DETAIL, plan.channelOf.rock, null, null);
    for (const glsl of [coastGroundGlsl(false), old]) {
      const [fine, coarse, ...rest] = taps(glsl);
      expect(rest).toEqual([]);
      expect([fine?.step, coarse?.step]).toEqual([0, 1]);
      const tuft = (x: number, z: number, level: number) => {
        const i = Math.floor(level);
        const tap = (t = fine) => {
          const k = 2 ** -(i + (t?.step ?? 0));
          return shaderNoise(x * k + (t?.offset ?? 0), z * k + (t?.offset ?? 0));
        };
        return tap(fine) * (1 - (level - i)) + tap(coarse) * (level - i);
      };
      for (const level of [-4, -3, -2, -1, 0, 1]) {
        for (let k = 0; k < 60; k++) {
          const [x, z] = [300 + k * 7.31, 1200 + k * 3.77];
          expect(Math.abs(tuft(x, z, level - 1e-6) - tuft(x, z, level + 1e-6))).toBeLessThan(1e-3);
        }
      }
    }
  });

  it('is a smooth deterministic field with swathes and open pasture', () => {
    let tall = 0;
    let flowers = 0;
    let n = 0;
    for (let z = 1100; z < 1300; z += 2.5) {
      for (let x = 340; x < 740; x += 2.5) {
        const noise = shaderNoise(x / 7, z / 7);
        expect(noise).toBeGreaterThanOrEqual(0);
        expect(noise).toBeLessThan(1);
        const at = meadowAt(x, z);
        expect(at).toEqual(meadowAt(x, z));
        expect(Math.abs(meadowAt(x + 0.05, z).tall - at.tall)).toBeLessThan(0.12);
        if (at.tall > 0.5) tall++;
        if (at.tall > 0.5 && at.flowers > 0.5) flowers++;
        n++;
      }
    }
    expect(tall / n).toBeGreaterThan(0.2);
    expect(tall / n).toBeLessThan(0.65);
    expect(flowers).toBeGreaterThan(0);
    for (const hue of [0, 0.45, 0.55, 0.99]) expect(MEADOW_FLOWERS[flowerOf(hue)]).toBeDefined();
    expect(coastShare('grass', 400, 1200)).toBeGreaterThan(0);
  });

  it('touches the tile shader only of a zone with a coast', () => {
    const plan = planTerrainChannels(null);
    const channels = tileChannels(plan, [], DEFAULT_TERRAIN_DETAIL, 6, () => null);
    const code = (coast: Parameters<typeof tileFragmentCode>[4]) =>
      tileFragmentCode(channels, DEFAULT_TERRAIN_DETAIL, plan.channelOf.rock, null, coast);
    expect(code(null)).not.toContain('terrainCoast');
    const falls = wetFallsOf([
      { model: 'waterfall', x: 640, z: 1060, rot: 0, scale: 1, width: 8, height: 16 },
      { model: 'waterfall', x: 100, z: 60, rot: 0, scale: 1, width: 8, height: 16 },
    ] as MapProp[]);
    expect(falls).toEqual([{ x: 640, z: 1060, width: 8 }]);
    expect(code(falls)).toContain('terrainBank');
    expect(code(falls)).toContain('rockWetK');
    expect(coastRockGlsl([])).not.toContain('rockWetK');
    expect(code(null)).not.toContain('coastBeds');
    expect(coastGroundGlsl(false)).not.toContain('terrainPave');
  });
});

/** Flat ground at 1 m cells given by a function (the rows start at `z0`). */
function heightsOf(type: (x: number, z: number) => GroundType): TerrainHeights {
  return {
    groundTypeAt: type,
    groundAt: () => 2,
    waterLevelAt: (x: number, z: number) => (type(x, z) === 'water' ? 1.8 : Number.NaN),
    normalAt: (_x: number, _z: number, out: { x: number; y: number; z: number }) => {
      out.x = out.z = 0;
      out.y = 1;
    },
  } as unknown as TerrainHeights;
}

describe('tufts of the meadow', () => {
  const heights = heightsOf((x) =>
    x < 420 ? 'grass' : x < 426 ? 'dirt' : x < 432 ? 'water' : 'grass',
  );

  it('stand on open grass only, inside their block and within the budget', () => {
    const arrays = buildMeadowArrays(heights, 384, 1152)!;
    expect(buildMeadowArrays(heights, 384, 1152)).toEqual(arrays);
    const count = arrays.positions.length / 3;
    expect(count % 3).toBe(0);
    expect(count / 3).toBeLessThan(26_000);
    expect(arrays.sway).toHaveLength(count);
    for (let v = 0; v < count; v++) {
      const x = arrays.positions[v * 3]!;
      expect(x < 420 || x > 431.5).toBe(true);
      expect(arrays.positions[v * 3 + 1]! - arrays.sway[v]!).toBeCloseTo(1.97, 4);
    }
    expect(tuftChance(heights, 434, 1180)).toBeGreaterThanOrEqual(0.6);
  });

  it('never grow in the old zone, on other ground or where they are skipped', () => {
    expect(buildMeadowArrays(heights, 384, 896)).toBeNull();
    expect(
      buildMeadowArrays(
        heightsOf(() => 'sand'),
        384,
        1152,
      ),
    ).toBeNull();
    expect(buildMeadowArrays(heights, 384, 1152, 64, () => true)).toBeNull();
  });
});

describe('marks of the roads', () => {
  const cols = 200;
  const rows = 1300;
  const palette: GroundType[] = ['grass', 'dirt'];
  const cells = new Uint8Array(cols * rows);
  const middle = (z: number) => 100 + 14 * Math.sin((z - 1290) / 40);
  for (let z = 1100; z < 1290; z++) {
    for (let x = 0; x < cols; x++) {
      if (Math.abs(x + 0.5 - middle(z + 0.5)) <= 2.25) cells[z * cols + x] = 1;
      // A pinch of the verges and a wide fork.
      if (z === 1240 && x > 90) cells[z * cols + x] = 0;
      if (z > 1200 && z < 1206) cells[z * cols + x] = 1;
    }
  }
  const ground: GroundField = { cols, rows, cellSize: 1, palette, cells };
  const gate = { model: 'town_gate', x: 100, z: 1290, rot: Math.PI, scale: 1 } as MapProp;

  it('follow a winding road out of the gate over a pinch and a fork', () => {
    const [trace] = roadTraces(ground, [gate]);
    expect(trace!.at(-1)!.z).toBeLessThan(1106);
    for (const point of trace!) {
      if (point.half > 3.4) continue;
      expect(Math.abs(point.x - middle(point.z))).toBeLessThan(1.3);
    }
    expect(traceRoad(ground, 20, 1290, 0, -1)).toHaveLength(0);
  });

  it('fade at their ends and at the fork; stones lie beside the road', () => {
    const traces = roadTraces(ground, [gate]);
    const ruts = buildRutArrays(traces, () => 0);
    const strengths = Array.from(
      { length: ruts.coords.length / 2 },
      (_, v) => ruts.coords[v * 2 + 1]!,
    );
    // At the paving a third of the rut is there already.
    expect(strengths[0]).toBeCloseTo(1 / 3, 5);
    expect(strengths.at(-1)).toBe(0);
    expect(Math.max(...strengths)).toBeCloseTo(1, 5);
    for (let v = 0; v < strengths.length; v++) {
      const z = ruts.positions[v * 3 + 2]!;
      if (z > 1201.5 && z < 1204.5) expect(strengths[v]).toBeLessThan(0.7);
    }
    const stones = buildVergeStones(traces, () => 0);
    expect(stones.positions.length).toBeGreaterThan(0);
    for (let v = 0; v < stones.positions.length; v += 3) {
      const off = Math.abs(stones.positions[v]! - middle(stones.positions[v + 2]!));
      expect(off).toBeGreaterThan(1.2);
    }
  });
});
