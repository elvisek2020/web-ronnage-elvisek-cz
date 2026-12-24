/** M6.4: the wreck, the salt pans and the basalt ring of the two regions beside Kotvín. */
import { existsSync, readFileSync } from 'node:fs';
import type { MapProp, PropModel, ZoneScene } from '@ronnage/content-schema';
import { collisionGridFromRuns, type CollisionGrid } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { propSize } from '../props';
import { STORM_GROUND, brineAt, saltWorksOf } from '../world/region-ground';
import { PropSink } from './prop-sink';
import { BRINE_BELOW_M, brineAge, brineGeometry } from './salt-works';
import { litter, wreckLitter } from './shipwreck';
import { addSmallProp, dykeLevel } from './small-props';
import { isBasaltStone, isTownKitProp, isTownSmallProp } from './town-models';

const GROUND = { heightAt: () => 0, waterLevelAt: () => Number.NaN };
const prop = (model: PropModel, x: number, z: number, extra: Partial<MapProp> = {}): MapProp => ({
  model,
  x,
  z,
  rot: 0,
  scale: 1,
  ...extra,
});
/** Vertices of one prop standing at the origin, unturned. */
function vertices(p: MapProp, detail: 'near' | 'far' | 'low'): [number, number, number][] {
  const sink = new PropSink();
  addSmallProp(sink, { ...p, rot: 0 }, detail, GROUND);
  const position = sink.build()!.getAttribute('position');
  return Array.from({ length: position.count }, (_, i) => [
    position.getX(i) - p.x,
    position.getY(i),
    position.getZ(i) - p.z,
  ]);
}
const KNEE_M = 0.5;

describe('things of Slaniska and Vraní útesy (M6.4)', () => {
  it('keeps the wreck inside the footprint the map blocks, on every preset', () => {
    const wreck = prop('shipwreck', 40, 60);
    const { width, depth, height } = propSize(wreck);
    for (const detail of ['near', 'far', 'low'] as const) {
      const points = vertices(wreck, detail);
      let [top, reach] = [0, 0];
      for (const [x, y, z] of points) {
        if (y < KNEE_M) continue;
        // The yard and the rag of sail hang over head height.
        if (y < 2.2) expect(Math.abs(x), detail).toBeLessThanOrEqual(width / 2 + 0.2);
        expect(Math.abs(z), detail).toBeLessThanOrEqual(depth / 2 + 0.3);
        top = Math.max(top, y);
        reach = Math.max(reach, Math.abs(z));
      }
      expect(top).toBeGreaterThan(height * 0.7);
      expect(top).toBeLessThan(height + 1);
      expect(reach).toBeGreaterThan(depth / 2 - 1);
    }
  });

  it('lays planks, barrels and the anchor of the wreck on a falling beach, not in the air', () => {
    // The beach falls by a tenth from the middle to the sea and rolls a little, as on the real map.
    const heightAt = (x: number, z: number) =>
      1.2 - 0.11 * (z - 50) - 0.04 * (x - 40) + 0.05 * Math.sin(x * 0.9);
    const wreck = prop('shipwreck', 40, 60);
    const { width, depth } = propSize(wreck);
    const parts = wreckLitter(width, depth);
    expect(parts.length).toBeGreaterThan(20);
    for (const part of parts) {
      const sink = new PropSink();
      sink.place(wreck.x, 0, wreck.z, 0, 0);
      litter({ s: sink, floor: (x, z) => heightAt(wreck.x + x, wreck.z + z) }, part);
      const position = sink.build()!.getAttribute('position');
      let low = Infinity;
      for (let i = 0; i < position.count; i++)
        low = Math.min(low, position.getY(i) - heightAt(position.getX(i), position.getZ(i)));
      expect(low, JSON.stringify(part)).toBeLessThan(0.05);
      expect(low, JSON.stringify(part)).toBeGreaterThan(-0.17);
    }
  });

  it('keeps heaps, boards and tools of a pan over its own water', () => {
    for (let k = 0; k < 24; k++) {
      const pan = prop('salt_pan', 60 + k * 14, 1270);
      const { width, depth } = propSize(pan);
      for (const [x, y, z] of vertices(pan, 'near')) {
        const over = Math.max(Math.abs(x) - width / 2, Math.abs(z) - depth / 2);
        expect(over).toBeLessThan(0.6);
        if (y > KNEE_M) expect(over).toBeLessThan(0.2);
      }
    }
  });

  it('shows pans of every age and lays the brine between dyke and bed', () => {
    const pans = Array.from({ length: 24 }, (_, i) =>
      prop('salt_pan', 63 + (i % 6) * 14, 1268.25 + Math.floor(i / 6) * 15),
    );
    const ages = pans.map(brineAge);
    expect(ages.every((age) => age >= 0 && age <= 1)).toBe(true);
    expect(ages.filter((age) => age < 0.38).length).toBeGreaterThan(3);
    expect(ages.filter((age) => age > 0.62).length).toBeGreaterThan(3);
    const geometry = brineGeometry(pans, () => 0.75);
    const position = geometry.getAttribute('position');
    expect(position.count).toBe(96);
    for (let i = 0; i < position.count; i++)
      expect(position.getY(i)).toBeCloseTo(0.75 - BRINE_BELOW_M, 5);
    // The pool in the middle lies deeper than the dyke around it.
    const pan = pans[0]!;
    const heightAt = (x: number, z: number) =>
      Math.abs(x - pan.x) < 5.75 && Math.abs(z - pan.z) < 6.25 ? 0.2 : 0.75;
    expect(dykeLevel(pan, { heightAt })).toBeCloseTo(0.75, 5);
  });

  it('leaves the water of the map to the brine only in the pans', () => {
    const pans = [prop('salt_pan', 63, 1268.25), prop('salt_pan', 77, 1268.25)];
    const works = saltWorksOf(pans)!;
    expect(works.x0).toBeLessThan(57);
    expect(works.x1).toBeGreaterThan(83);
    const inside = brineAt(pans);
    expect(inside(63, 1268)).toBe(true);
    expect(inside(77, 1273)).toBe(true);
    expect(inside(63, 1290)).toBe(false);
    expect(saltWorksOf([prop('boat', 1, 1)])).toBeNull();
    expect(brineAt([])(1, 1)).toBe(false);
  });

  it('draws the standing stones of the coast as basalt, those of the barrows as before', () => {
    expect(isTownSmallProp(prop('standing_stone', 947, 1390))).toBe(true);
    expect(isTownKitProp(prop('standing_stone', 947, 1390))).toBe(false);
    expect(isTownSmallProp(prop('standing_stone', 500, 760))).toBe(false);
    // The marks of the ford over Stříbrnice are ordinary stones.
    expect(isTownSmallProp(prop('standing_stone', 646, 1186))).toBe(false);
    const stone = prop('standing_stone', 947, 1390, { scale: 2 });
    // The map blocks a disc of 0.6 m × scale.
    for (const [x, , z] of vertices(stone, 'near'))
      expect(Math.hypot(x, z)).toBeLessThanOrEqual(0.6 * 2 + 0.25);
  });
});

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
interface BundleMap extends ZoneScene {
  nav: { cols: number; rows: number; cell_size_m: number; blocked_runs: number[] };
}

describe.skipIf(!existsSync(BUNDLE_URL))('drawn = blocked on the coast (M6.4)', () => {
  let scene: ZoneScene;
  let grid: CollisionGrid;
  const blocked = (x: number, z: number): boolean =>
    grid.blocked[Math.floor(z / grid.cellSize) * grid.cols + Math.floor(x / grid.cellSize)] !== 0;
  const near = (x: number, z: number, reach: number, wanted: boolean): boolean => {
    for (let dx = -reach; dx <= reach + 1e-6; dx += 0.25)
      for (let dz = -reach; dz <= reach + 1e-6; dz += 0.25)
        if (blocked(x + dx, z + dz) === wanted) return true;
    return false;
  };
  beforeAll(() => {
    const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      maps: Record<string, BundleMap>;
    };
    const { nav, ...rest } = bundle.maps['map.greenhollow']!;
    scene = rest;
    grid = collisionGridFromRuns(nav.cols, nav.rows, nav.cell_size_m, nav.blocked_runs);
  });
  /** World point of a local point of a prop. */
  const worldOf = (p: MapProp, x: number, z: number) => ({
    x: p.x + x * Math.cos(p.rot) + z * Math.sin(p.rot),
    z: p.z - x * Math.sin(p.rot) + z * Math.cos(p.rot),
  });

  it('nobody walks through the hull of the wreck, the pans or the basalt', () => {
    const things = scene.props.filter(
      (p) => p.model === 'shipwreck' || p.model === 'salt_pan' || isBasaltStone(p),
    );
    expect(things.length).toBeGreaterThan(20);
    for (const thing of things) {
      const open: string[] = [];
      for (const [x, y, z] of vertices(thing, 'near')) {
        if (y < KNEE_M || y > 1.8) continue;
        const at = worldOf(thing, x, z);
        if (!near(at.x, at.z, 0.5, true)) open.push(`${at.x.toFixed(1)}, ${at.z.toFixed(1)}`);
      }
      expect(open.length, `${thing.model} ${open.slice(0, 5).join(' | ')}`).toBe(0);
    }
  });

  it('one walks on the drawn deck of a bridge and never through its railing', () => {
    const bridges = scene.props.filter((p) => p.model === 'bridge' && !p.style);
    expect(bridges.length).toBeGreaterThan(3);
    for (const bridge of bridges) {
      const { width, depth } = propSize(bridge);
      const name = `bridge ${bridge.x}, ${bridge.z}`;
      for (let u = -width / 2 + 0.75; u <= width / 2 - 0.75; u += 0.5) {
        for (let v = -depth / 2 + 0.95; v <= depth / 2 - 0.95; v += 0.5) {
          const at = worldOf(bridge, u, v);
          expect(blocked(at.x, at.z), `${name} deck ${u}, ${v}`).toBe(false);
        }
        // The rail stands 0.15 m inside the edge of the planks (`bridgePartsLocal`).
        for (const side of [-1, 1]) {
          const at = worldOf(bridge, u, side * (depth / 2 - 0.15));
          expect(near(at.x, at.z, 0.25, true), `${name} railing ${u}`).toBe(true);
        }
      }
    }
  });

  it('burns the ground where Bouřný tur stands', () => {
    // The clearing is open and its middle is the middle of the burnt ground (area `crow_boss`).
    for (let a = 0; a < 12; a++) {
      const [x, z] = [
        STORM_GROUND.x + 10 * Math.cos((a * Math.PI) / 6),
        STORM_GROUND.z + 10 * Math.sin((a * Math.PI) / 6),
      ];
      expect(blocked(x, z), `${x}, ${z}`).toBe(false);
    }
  });
});
