/** P1 (docs/milestones/T1.md §7.4): the pure parts of the picture: sheet, chain, light, the sea around. */
import { existsSync, readFileSync } from 'node:fs';
import type { ZoneScene, ZoneTide } from '@ronnage/content-schema';
import { chainLinksOf, openGullies, openTideGround, type TideGround } from '@ronnage/shared';
import { Matrix4, ShaderLib, Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodeGround } from '../world/ground-palette';
import { fakeField } from '../world/fake-environment';
import { fakeAtmosphereUniforms } from '../world/fake-uniforms';
import { MIN_SIDE_M, seaSidesOf } from '../world/sea-field';
import { linkMatrix, RODS, rodSpots } from './chain';
import { chainLightOf, DARK, LIGHT_AHEAD, LIGHT_BEHIND, lightAt, PULL_MS } from './chain-light';
import { lowWaterOf } from './low-water';
import { buildSheet, CURRENT, SHEET_DEEP_M, SHEET_DRY_M, SHEET_STEP_M } from './sheet-geometry';
import { createSheetMaterial, isQuay, LOOK, swap, tideUniforms } from './sheet-material';
import { drawnGround, SHORE_STEP_M, shoreFieldOf } from './shore-field';

const flat = (
  height: (x: number, z: number) => number,
  rise: (x: number, z: number) => number = () => 1,
) => ({ heightAt: height, riseAt: rise });

describe('the light on the chain', () => {
  const WARNING = 60_000;
  const at = (since: number) => chainLightOf({ warning: true, leftMs: WARNING - since }, WARNING);

  it('is dark outside the warning', () => {
    expect(chainLightOf({ warning: false, leftMs: 1000 }, WARNING)).toBe(DARK);
  });
  it('pulls the chain tight once before the first light', () => {
    expect(at(0).pull).toBe(0);
    expect(at(160).pull).toBe(1);
    expect(at(PULL_MS - 1).pull).toBeLessThan(0.001);
    expect(at(1000).wave).toBeNull();
    for (let ms = PULL_MS; ms < WARNING; ms += 100) expect(at(ms).pull).toBe(0);
  });
  it('runs whole runs from the stone to the beach and is dark where it starts and ends', () => {
    const waves = Array.from({ length: 5700 }, (_, i) => at(PULL_MS + i * 10).wave!);
    const starts = waves.filter((wave, i) => i > 0 && wave < waves[i - 1]!);
    expect(starts).toHaveLength(2);
    for (const wave of [waves[0]!, waves.at(-1)!])
      for (const place of [0, 0.5, 1]) expect(lightAt(place, wave)).toBeLessThan(0.01);
  });
  it('covers 16 % of the chain', () => {
    expect(LIGHT_AHEAD + LIGHT_BEHIND).toBeCloseTo(0.16);
    expect(lightAt(0.5, 0.5)).toBe(1);
    expect(lightAt(0.5 + LIGHT_AHEAD, 0.5)).toBe(0);
    expect(lightAt(0.5 - LIGHT_BEHIND, 0.5)).toBe(0);
    expect(lightAt(0.5, null)).toBe(0);
  });
});

describe('the shader of the sheet', () => {
  const { vertexShader, fragmentShader } = ShaderLib.lambert;
  const shader = { uniforms: {} as Record<string, unknown>, vertexShader, fragmentShader };
  const water = createSheetMaterial(fakeAtmosphereUniforms(), tideUniforms(), true);
  water.material.onBeforeCompile(shader as never, undefined as never);
  const main = shader.fragmentShader.slice(shader.fragmentShader.indexOf('void main()'));

  it('leaves dry sand before it asks for a noise', () => {
    expect(main).toContain('discard;');
    expect(main.indexOf('discard;')).toBeLessThan(main.search(/wNoise|waterRippleGrad\(/));
    expect(shader.uniforms.wNoiseMap).toBeDefined();
  });
  it('lets the foam glow where there is no water to mirror the sky', () => {
    expect(main.indexOf('tideFoam * wNightLights')).toBeLessThan(main.indexOf('if (waterMirrors)'));
  });
});

describe('the sheet of water', () => {
  it('is nothing where no tide arrives', () => {
    expect(
      buildSheet(
        flat(
          () => -0.7,
          () => 0,
        ),
        [],
        64,
        64,
      ),
    ).toBeNull();
  });
  it('leaves out dry dunes and the deep open sea, but keeps a deep pool', () => {
    const dune = buildSheet(
      flat((x) => (x < 32 ? 1 : -0.7)),
      [],
      64,
      64,
    )!;
    for (let i = 0; i < dune.positions.length; i += 3)
      expect(dune.positions[i]).toBeGreaterThanOrEqual(32 - SHEET_STEP_M);
    const pool = (x: number, z: number) => (Math.hypot(x - 64, z - 64) < 20 ? -6 : -0.7);
    const kept = buildSheet(flat(pool), [], 128, 128)!;
    expect(Array.from(kept.tide).filter((_, i) => i % 4 === 2 && kept.tide[i] === 1)).not.toEqual(
      [],
    );
    // Nothing is missing (m², seen from above).
    const { index, positions } = kept;
    let area = 0;
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => index[i + k]! * 3) as [number, number, number];
      const [ux, uz] = [positions[b]! - positions[a]!, positions[b + 2]! - positions[a + 2]!];
      const [wx, wz] = [positions[c]! - positions[a]!, positions[c + 2]! - positions[a + 2]!];
      area += (uz * wx - ux * wz) / 2;
    }
    expect(area).toBeCloseTo(128 * 128, 3);
    // A hollow in the bed of the open sea is none, however deep (north of Brodec it was a dark square in the water).
    const hollow = buildSheet(
      flat((x, z) => (Math.hypot(x - 88, z - 64) < 12 ? -3 : x > 48 ? -2 : -0.7)),
      [],
      128,
      128,
    )!;
    expect(Array.from(hollow.tide).some((value, i) => i % 4 === 2 && value > 0)).toBe(false);
    const open = buildSheet(
      flat((x) => (x > 64 ? -6 : -0.7)),
      [],
      128,
      128,
    )!;
    expect(open.index.length).toBeLessThan(18 * 32 * 6);
    expect(Array.from(open.tide).some((value, i) => i % 4 === 2 && value > 0)).toBe(false);
  });
  it('is cut finer where the ground is bent, without a gap, and only there', () => {
    // The corner of a bay with steep sides, as beside the pier of Brodec: deep in one quarter, all vertices on the net.
    const bay = (x: number, z: number) => {
      const into = (m: number) => Math.max(0, Math.min(1, (m - 60) / 4));
      return -0.84 - 1.5 * into(x) * into(z);
    };
    const { positions, index } = buildSheet(flat(bay), [], 128, 128)!;
    // Every side of a triangle belongs to a second one that runs it the other way, or lies on the edge of the zone.
    const sides = new Set<string>();
    for (let i = 0; i < index.length; i++)
      sides.add(`${index[i]}>${index[i % 3 === 2 ? i - 2 : i + 1]}`);
    expect(sides.size).toBe(index.length);
    for (const side of sides) {
      const [a, b] = side.split('>').map(Number) as [number, number];
      if (sides.has(`${b}>${a}`)) continue;
      const [ax, az, bx, bz] = [a * 3, a * 3 + 2, b * 3, b * 3 + 2].map((at) => positions[at]);
      expect((ax === bx && ax! % 128 === 0) || (az === bz && az! % 128 === 0)).toBe(true);
    }
    const off = Array.from(positions).filter((m, i) => i % 3 !== 1 && m % SHEET_STEP_M !== 0);
    expect(off.length).toBeGreaterThan(0);
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y, z] = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
      expect(y).toBeCloseTo(bay(x, z), 5);
      if (x % SHEET_STEP_M || z % SHEET_STEP_M)
        expect(Math.max(Math.abs(x - 62), Math.abs(z - 62))).toBeLessThan(10);
    }
  });
  it('tells the back of a diagonal ridge, which the vertices cut into diamonds, from a shore: foam only at the shore', () => {
    /** Ground around minus ground, wherever an edge of the net crosses `level` well inside the piece. */
    const crossings = (heightAt: (x: number, z: number) => number, level: number) => {
      const { positions, tide, index } = buildSheet(flat(heightAt), [], 128, 128)!;
      return Array.from(index).flatMap((a, i) => {
        const b = index[i % 3 === 2 ? i - 2 : i + 1]!;
        const [low, high] = [tide[a * 4]!, tide[b * 4]!];
        if ([positions[a * 3]!, positions[a * 3 + 2]!].some((m) => m < 24 || m > 104)) return [];
        if ((low - level) * (high - level) >= 0) return [];
        const part = (level - low) / (high - low);
        return [tide[a * 4 + 3]! * (1 - part) + tide[b * 4 + 3]! * part - level];
      });
    };
    // As the ridges of the map: 6 m wide, 25 cm over the shoal.
    const ridge = crossings((x, z) => {
      const away = Math.abs(x - z) / Math.SQRT2;
      return -0.7 + 0.28 * Math.max(0, Math.min(1, (6 - away) / 4));
    }, -0.48);
    const shore = crossings((x, z) => Math.max(-0.7, (x + z - 128) / 20 - 0.7), -0.48);
    expect(Math.min(ridge.length, shore.length)).toBeGreaterThan(20);
    expect(Math.max(...ridge)).toBeLessThan(LOOK.foamShoreM[0]);
    expect(Math.min(...shore)).toBeGreaterThan(LOOK.foamShoreM[1]);
  });
  it('lies over every ground between its vertices: a square is cut along its higher diagonal', () => {
    // The foot of a bank that bends, as beside the boat of Brodec; both ways round.
    for (const sign of [1, -1]) {
      const bank = (x: number, z: number) => -0.4 + (sign * (((x - 64) / 64) * (z - 64))) / 64 / 4;
      const { positions, index } = buildSheet(flat(bank), [], 128, 128)!;
      for (let i = 0; i < index.length; i += 3) {
        const at = [0, 1, 2].map((k) => index[i + k]! * 3);
        const [x, y, z] = [0, 1, 2].map(
          (k) => at.reduce((sum, v) => sum + positions[v + k]!, 0) / 3,
        ) as [number, number, number];
        expect(y).toBeGreaterThan(bank(x, z) - 1e-6);
      }
    }
  });
  it('asks the ground at every pixel: height, slope, what is around, and where a pier begins', () => {
    const pier = (x: number, z: number) => (x >= 40 && x <= 48 && z >= 40 && z <= 80 ? 0.55 : -2.4);
    const { cols, rows, values, fromZ } = shoreFieldOf(flat(pier), 128, 128, 16, isQuay);
    expect([cols, rows, fromZ]).toEqual([33, 29, 16]);
    const at = (x: number, z: number) =>
      Array.from(
        values.slice(
          (((z - fromZ) / SHORE_STEP_M) * cols + x / SHORE_STEP_M) * 4,
          (((z - fromZ) / SHORE_STEP_M) * cols + x / SHORE_STEP_M) * 4 + 4,
        ),
      );
    expect(at(44, 60)[0]).toBeCloseTo(0.55);
    expect(at(44, 60)[2]).toBeLessThan(0);
    expect(at(36, 60)[1]).toBeCloseTo(2.95 / 8);
    // The film goes beside the pier already, before the sheet dives there.
    expect([44, 36, 28].map((x) => at(x, 60)[3])).toEqual([1, 1, 0]);
    const sand = shoreFieldOf(
      flat((x) => Math.max(-0.7, (x - 64) / 16)),
      128,
      128,
      0,
      isQuay,
    );
    expect(sand.values.filter((value, i) => i % 4 === 3 && value > 0)).toHaveLength(0);
  });
  it('flows along a gully and drifts elsewhere', () => {
    const gully = {
      id: 'g',
      halfM: 5,
      line: [
        [0, 64],
        [128, 64],
      ] as [number, number][],
    };
    const { positions, flows } = buildSheet(
      flat(() => -0.9),
      [gully],
      128,
      128,
    )!;
    for (let i = 0; i < positions.length; i += 3) {
      const inside = Math.abs(positions[i + 2]! - 64) < CURRENT.reachM;
      expect(flows[i]).toBeCloseTo(inside ? CURRENT.flow : 0);
      expect(flows[i + 1]).toBeCloseTo(inside ? 0 : CURRENT.drift);
    }
  });
});

describe('the world around it', () => {
  it('has a level of its own only with a tide', () => {
    const guide = { zones: { 'zone.a': { sea_m: [-1, -0.3] } } } as never;
    const tide = {} as never;
    expect(lowWaterOf({ id: 'map.a', tide }, guide)).toBe(-1);
    expect(lowWaterOf({ id: 'map.a' }, guide)).toBeNull();
    expect(lowWaterOf({ id: 'map.b', tide }, guide)).toBeNull();
    expect(lowWaterOf({ id: 'map.a', tide }, null)).toBeNull();
  });
  it('opens the sides only where both are water for long enough', () => {
    const rows = MIN_SIDE_M + 40;
    const sides = (from: number) =>
      seaSidesOf(fakeField(20, rows, (_col, row) => (row >= from ? 'water' : 'grass')));
    expect(sides(40)).toEqual({ fromZ: 40 });
    expect(sides(41)).toBeNull();
    expect(
      seaSidesOf(fakeField(20, rows, (col, row) => (row > 9 && col < 19 ? 'water' : 'grass'))),
    ).toBeNull();
  });
  it('says so when the shader of the sea has changed under it', () => {
    expect(swap('a b', 'b', '$&')).toBe('a $&');
    expect(() => swap('a b', 'c', 'd')).toThrow(/water shader/);
  });
});

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
describe.skipIf(!existsSync(BUNDLE_URL))('the shoals of the real map', () => {
  let tide: ZoneTide;
  let ground: TideGround;
  let scene: ZoneScene;
  beforeAll(() => {
    const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      maps: Record<string, ZoneScene>;
      zones: { id: string; tide?: ZoneTide }[] | Record<string, { id: string; tide?: ZoneTide }>;
      balance: { tide: Parameters<typeof openTideGround>[2] };
    };
    tide = Object.values(bundle.zones).find(({ id }) => id === 'zone.greenhollow')!.tide!;
    scene = bundle.maps['map.greenhollow']!;
    ground = openTideGround(scene, tide, bundle.balance.tide)!;
  });

  it('are one sheet within its budget', () => {
    const {
      index,
      positions,
      tide: values,
    } = buildSheet(drawnGround(ground), openGullies(tide.gullies), scene.width_m, scene.depth_m)!;
    expect(index.length / 3).toBeLessThan(45_000);
    const shallow = Array.from(values).filter((_, i) => i % 4 === 0);
    expect(shallow.some((height) => height > SHEET_DRY_M)).toBe(true);
    // Nádech is drawn although it is deeper than the sheet goes, and besides it only the bay at the pier.
    expect(shallow.some((height) => height < SHEET_DEEP_M * 2)).toBe(true);
    const pools = Array.from(values).flatMap((value, i) =>
      i % 4 === 2 && value === 1
        ? [[positions[((i - 2) / 4) * 3]!, positions[((i - 2) / 4) * 3 + 2]!]]
        : [],
    );
    expect(pools.length).toBeGreaterThan(20);
    const [x, z] = openGullies(tide.gullies)[0]!.line[0]!;
    const atPier = pools.filter(([px, pz]) => Math.hypot(px! - 502, pz! - 1656) < 30);
    // Without it the water ends short of the planks of Brodec at high water.
    expect(atPier.length).toBeGreaterThan(10);
    for (const pool of pools)
      if (!atPier.includes(pool)) expect(Math.hypot(pool[0]! - x, pool[1]! - z)).toBeLessThan(60);
  });
  it('reach the planks of the pier of Brodec, and know every other ground as it is', () => {
    const drawn = drawnGround(ground);
    const moved: [number, number][] = [];
    for (let z = 0; z <= scene.depth_m; z += SHORE_STEP_M)
      for (let x = 0; x <= scene.width_m; x += SHORE_STEP_M)
        if (drawn.heightAt(x, z) !== ground.heightAt(x, z)) moved.push([x, z]);
    expect(moved.length).toBeGreaterThan(5);
    for (const [x, z] of moved) expect(Math.hypot(x - 502, z - 1656)).toBeLessThan(12);
    // Beside the planks (z 1660) the water stood only from 1.4 m on; the lowest of these seas is a third of the way up.
    const level = tide.sea_m[0] + (tide.sea_m[1] - tide.sea_m[0]) / 3;
    for (const x of [500, 504]) {
      expect(ground.heightAt(x, 1660)).toBeGreaterThan(tide.sea_m[1]);
      expect(drawn.heightAt(x, 1660)).toBeLessThan(level);
    }
  });
  it('lie in a sea that is open to three sides', () => {
    expect(seaSidesOf(decodeGround(scene))?.fromZ).toBeGreaterThan(1440);
  });
  it('show a link standing exactly where the map is closed, the others flat', () => {
    const links = chainLinksOf(tide.chain!);
    links.forEach((link, i) => {
      const matrix = linkMatrix(link, i, 0, new Matrix4());
      const top = new Vector3(0, 1.25, 0).applyMatrix4(matrix).y;
      const other = new Vector3(0, -1.25, 0).applyMatrix4(matrix).y;
      const tall = Math.max(top, other);
      if (link.pose === 'stands') expect(tall, `link ${i}`).toBeGreaterThan(1);
      else expect(tall, `link ${i}`).toBeLessThan(0.35);
    });
  });
  it('have rods beside the lane, never in the pool', () => {
    const links = chainLinksOf(tide.chain!);
    const spots = rodSpots(links, ground);
    expect(spots.length).toBeGreaterThan(60);
    for (const { x, y, z } of spots) {
      expect(y).toBeGreaterThan(-1);
      expect(Math.min(...links.map((l) => Math.hypot(l.x - x, l.z - z)))).toBeGreaterThan(
        RODS.asideM - 1.5,
      );
    }
  });
});
