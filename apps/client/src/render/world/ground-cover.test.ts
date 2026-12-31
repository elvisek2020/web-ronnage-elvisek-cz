import type { MapProp } from '@ronnage/content-schema';
import { InstancedMesh, Vector3, type Material, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { fakeRegistry } from './fake-assets';
import { FAKE_COVER_ASSETS, fakeCoverModels, fakeEnvironment, fakeField } from './fake-environment';
import {
  COVER_FAR_KEEP,
  COVER_GROW,
  COVER_STRIDE,
  MAX_COVER_TRIANGLES,
  coverAllowed,
  coverAssets,
  coverCell,
  coverContext,
  coverGone,
  coverInstances,
  coverObstacle,
  coverReach,
  coverSize,
  coverWindowCells,
  createGroundCover,
  insideObstacle,
  type CoverInstance,
} from './ground-cover';

const cover = fakeEnvironment().ground_cover;
/** 40 × 40 m: grass, a cobble road along z = 20–21, a dirt patch at x 30–35, z 5–10. */
const field = fakeField(40, 40, (col, row) => {
  if (row === 20 || row === 21) return 'cobble';
  if (col >= 30 && col < 35 && row >= 5 && row < 10) return 'dirt';
  return 'grass';
});
const tree: MapProp = { model: 'tree_oak', x: 10, z: 10, rot: 0, scale: 1 };
const house: MapProp = {
  model: 'house',
  x: 20,
  z: 30,
  rot: Math.PI / 2,
  scale: 1,
  width: 6,
  depth: 4,
  height: 5,
};
const ctx = coverContext(field, () => 0.1, [tree, house], cover);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const instancesOf = (cx: number, cz: number) => {
  const all: Array<{ asset: string; x: number; z: number }> = [];
  for (const [asset, values] of coverCell(ctx, cx, cz)) {
    for (let i = 0; i < values.length; i += COVER_STRIDE) {
      all.push({ asset, x: values[i] as number, z: values[i + 2] as number });
    }
  }
  return all;
};

describe('cover obstacles', () => {
  it('uses a trunk circle for trees and the rotated rectangle for houses, grown by the clearance', () => {
    const oak = coverObstacle(tree, 0.5);
    expect(oak.radius).toBeCloseTo(0.8 + 0.5);
    expect(insideObstacle(oak, 10.9, 10)).toBe(true);
    expect(insideObstacle(oak, 11.5, 10)).toBe(false);
    const block = coverObstacle(house, 0.5);
    // Rotated 90°: the 6 m width runs along z.
    expect(insideObstacle(block, 20, 33.2)).toBe(true);
    expect(insideObstacle(block, 22.8, 30)).toBe(false);
    expect(insideObstacle(block, 22.2, 30)).toBe(true);
  });
});

describe('coverAllowed', () => {
  it('needs the layer ground type and keeps off roads, water and props', () => {
    expect(coverAllowed(ctx, 'grass', 5.5, 5.5)).toBe(true);
    expect(coverAllowed(ctx, 'grass', 5.5, 20.5)).toBe(false);
    // Within the clearance of the cobble road.
    expect(coverAllowed(ctx, 'grass', 5.5, 19.7)).toBe(false);
    expect(coverAllowed(ctx, 'dirt', 5.5, 5.5)).toBe(false);
    expect(coverAllowed(ctx, 'dirt', 32.5, 7.5)).toBe(true);
    // Grass never touches the dirt patch.
    expect(coverAllowed(ctx, 'grass', 29.7, 7.5)).toBe(false);
    expect(coverAllowed(ctx, 'grass', 10.4, 10)).toBe(false);
    expect(coverAllowed(ctx, 'grass', -1, 5)).toBe(false);
  });
});

describe('coverCell', () => {
  it('is deterministic and respects ground types and clearance', () => {
    expect(instancesOf(1, 1)).toEqual(instancesOf(1, 1));
    for (let cz = 0; cz < 10; cz++) {
      for (let cx = 0; cx < 10; cx++) {
        for (const instance of instancesOf(cx, cz)) {
          const type = instance.asset === FAKE_COVER_ASSETS[0] ? 'grass' : 'dirt';
          expect(coverAllowed(ctx, type, instance.x, instance.z)).toBe(true);
        }
      }
    }
  });

  it('places about per_m2 × area instances on open grass and none on the road', () => {
    // Cell (0, 0): 4 × 4 m of grass at 1 per m², minus clearance losses at the map edge.
    const open = instancesOf(1, 1).filter((i) => i.asset === FAKE_COVER_ASSETS[0]);
    expect(open.length).toBeGreaterThanOrEqual(12);
    expect(open.length).toBeLessThanOrEqual(17);
    // Cell row 5 covers z 20–24: the road rows and their clearance strip.
    expect(instancesOf(2, 5).filter((i) => i.z < 22.5)).toEqual([]);
    expect(instancesOf(8, 1).some((i) => i.asset === FAKE_COVER_ASSETS[1])).toBe(true);
  });
});

describe('cover window', () => {
  it('lists the cells touching the disc', () => {
    const cells = coverWindowCells(10, 10, 4, 4);
    expect(cells).toContainEqual([2, 2]);
    expect(cells).toContainEqual([1, 2]);
    expect(cells).not.toContainEqual([0, 0]);
    expect(coverWindowCells(10, 10, 0, 4)).toEqual([]);
  });

  it('gives every rank its own place: all grown near the character, a quarter left at the edge', () => {
    expect(coverGone(0)).toBe(1);
    expect(coverGone(COVER_FAR_KEEP)).toBe(1);
    expect(coverGone(1)).toBeCloseTo(0.5);
    expect(coverGone(0.6)).toBeLessThan(coverGone(0.5));
    // The first to go is whole near the character and half as big at half the radius.
    expect(coverSize(5, 30, coverGone(1))).toBe(1);
    expect(coverSize(15, 30, coverGone(1))).toBeCloseTo(0.5);
    expect(coverSize(22, 30, coverGone(1))).toBe(0);
    // The last to go shrinks only towards the edge.
    expect(coverSize(20, 30, coverGone(0))).toBe(1);
    expect(coverSize(27, 30, coverGone(0))).toBeGreaterThan(0);
    expect(coverSize(30, 30, coverGone(0))).toBe(0);
  });

  it('grows softly: one step of a run changes no plant by more than a few percent', () => {
    for (const radius of [24, 38]) {
      for (const rank of [0, 0.3, 0.6, 0.99]) {
        const gone = coverGone(rank);
        for (let d = 0; d < radius + 1; d += 0.15) {
          const step = coverSize(d, radius, gone) - coverSize(d + 0.15, radius, gone);
          expect(step).toBeGreaterThanOrEqual(0);
          expect(step).toBeLessThan(0.06);
        }
      }
    }
  });

  it('has built everything that can be seen before the next grid line, so a rebuild changes nothing', () => {
    const slack = (cover.cell_m / 2) * Math.SQRT1_2;
    const seenFrom = (bx: number, bz: number, x: number, z: number) =>
      coverInstances(ctx, bx, bz, 12, 0.7, slack)
        .get(FAKE_COVER_ASSETS[0])!
        .map((i) => ({
          at: `${i.x}:${i.z}`,
          size: coverSize(Math.hypot(i.x - x, i.z - z), 12, i.gone),
        }))
        .filter((i) => i.size > 0)
        .sort((a, b) => a.at.localeCompare(b.at));
    const half = cover.cell_m / 4;
    // On the line between two squares, and on the corner of four.
    const seen = seenFrom(14 - half, 14 + half, 14, 14 + half);
    expect(seen.length).toBeGreaterThan(20);
    expect(seenFrom(14 + half, 14 + half, 14, 14 + half)).toEqual(seen);
    expect(seenFrom(14 - half, 14 - half, 14, 14)).toEqual(seenFrom(14 + half, 14 + half, 14, 14));
  });

  it('makes the window smaller where the plants would cost too much', () => {
    const plant = (needs: number) => ({ needs }) as CoverInstance;
    const plants = new Map([
      ['a', Array.from({ length: 400 }, (_, i) => plant(i / 10))],
      // Waits around the window: costs nothing that is seen.
      ['b', [plant(41)]],
    ]);
    const each = (budget: number) => (asset: string) =>
      asset === 'a' ? budget / 400 : MAX_COVER_TRIANGLES;
    expect(coverReach(plants, each(MAX_COVER_TRIANGLES), 40)).toBe(40);
    const smaller = coverReach(plants, each(MAX_COVER_TRIANGLES * 1.25), 40);
    expect(smaller).toBeLessThanOrEqual(32);
    expect(smaller).toBeGreaterThan(30);
  });

  it('draws nothing at density 0, and density thinning is nested (stable across presets)', () => {
    expect(coverInstances(ctx, 10, 10, 15, 0).size).toBe(0);
    const full = coverInstances(ctx, 10, 10, 15, 1).get(FAKE_COVER_ASSETS[0])!;
    const half = coverInstances(ctx, 10, 10, 15, 0.5).get(FAKE_COVER_ASSETS[0])!;
    expect(half.length).toBeGreaterThan(full.length * 0.3);
    expect(half.length).toBeLessThan(full.length * 0.7);
    const key = (i: { x: number; z: number }) => `${i.x}:${i.z}`;
    const fullKeys = new Set(full.map(key));
    expect(half.every((i) => fullKeys.has(key(i)))).toBe(true);
    for (const instance of full) {
      expect(Math.hypot(instance.x - 10, instance.z - 10)).toBeLessThan(15);
    }
  });

  it('lists every cover asset once', () => {
    expect(coverAssets(cover)).toEqual([...FAKE_COVER_ASSETS]);
  });
});

describe('createGroundCover', () => {
  const quality = { groundCoverDensity: 1, groundCoverDistanceM: 15, waterAnimated: false };

  it('fetches nothing while the density is 0', async () => {
    const registry = fakeRegistry(fakeCoverModels());
    const layer = createGroundCover(ctx, registry);
    layer.setQuality({ ...quality, groundCoverDensity: 0 });
    layer.update(new Vector3(10, 0, 10));
    await settle();
    expect(registry.requests).toEqual([]);
    expect(registry.prefetched).toEqual([]);
    expect(layer.group.visible).toBe(false);
    layer.dispose();
  });

  it('draws one instanced mesh per cover asset around the focus, rebuilt only after a move', async () => {
    const registry = fakeRegistry(fakeCoverModels());
    const layer = createGroundCover(ctx, registry);
    layer.setQuality(quality);
    expect(registry.prefetched).toEqual(['detail']);
    await settle();
    expect(registry.requests).toEqual([...FAKE_COVER_ASSETS]);
    layer.update(new Vector3(20, 0, 10));
    const meshes = layer.group.children.filter(
      (c): c is InstancedMesh => c instanceof InstancedMesh,
    );
    expect(meshes.length).toBe(2);
    for (const mesh of meshes) {
      expect(mesh.castShadow).toBe(false);
      expect(mesh.receiveShadow).toBe(true);
      expect(mesh.frustumCulled).toBe(false);
      expect(mesh.count).toBeGreaterThan(0);
    }
    const stats = layer.stats();
    expect(stats.drawCalls).toBe(2);
    expect(stats.triangles).toBe(stats.instances * 12);
    const grass = meshes.find((m) => m.name.includes('grass'))!;
    const before = grass.count;
    // A tiny move inside the same half cell keeps the instances.
    grass.count = -1;
    layer.update(new Vector3(20.2, 0, 10.1));
    expect(grass.count).toBe(-1);
    layer.update(new Vector3(30, 0, 30));
    expect(grass.count).toBeGreaterThan(0);
    expect(grass.count).not.toBe(before);
    expect(grass.geometry.getAttribute('coverGone').count).toBeGreaterThanOrEqual(grass.count);
    layer.setQuality({ ...quality, groundCoverDensity: 0 });
    expect(layer.group.visible).toBe(false);
    layer.dispose();
  });

  /** What the shader of the cover hears: the character (x, z) and the radius. */
  const heard = (layer: ReturnType<typeof createGroundCover>) => {
    const mesh = layer.group.children[0] as InstancedMesh;
    const shader = {
      uniforms: {} as Record<string, { value: Vector3 }>,
      vertexShader: '#include <common>\n#include <begin_vertex>',
      fragmentShader: '',
    };
    (mesh.material as Material).onBeforeCompile(shader as never, null as unknown as WebGLRenderer);
    expect(shader.vertexShader).toContain(`coverGone - ${(COVER_GROW / 2).toFixed(3)}`);
    return shader.uniforms.uCoverFocus!.value;
  };

  it('tells the shader the place of the character in every frame, not only after a rebuild', async () => {
    const layer = createGroundCover(ctx, fakeRegistry(fakeCoverModels()));
    layer.setQuality(quality);
    await settle();
    layer.update(new Vector3(20, 0, 10));
    const focus = heard(layer);
    expect(focus.toArray()).toEqual([20, 10, 15]);
    layer.update(new Vector3(20.2, 3, 10.1));
    expect(focus.toArray()).toEqual([20.2, 10.1, 15]);
    layer.dispose();
  });

  it('changes the radius of a too dense window slowly on the way, at once after a jump', async () => {
    const [asset] = FAKE_COVER_ASSETS;
    // The further east, the denser: only there the budget is too small.
    const dense = coverContext(
      fakeField(80, 40, (col) => (col >= 40 ? 'grass' : 'rock')),
      () => 0,
      [],
      { ...cover, layers: { grass: [{ asset, per_m2: 45, scale: [1, 1] }] } },
    );
    const layer = createGroundCover(dense, fakeRegistry(fakeCoverModels()));
    layer.setQuality(quality);
    await settle();
    layer.update(new Vector3(30, 0, 20));
    const focus = heard(layer);
    expect(focus.z).toBe(15);
    for (let x = 30; x < 60; x += 0.5) {
      const before = focus.z;
      layer.update(new Vector3(x, 0, 20));
      expect(Math.abs(focus.z - before)).toBeLessThanOrEqual(0.5 * 0.25 + 1e-9);
    }
    const there = focus.z;
    expect(there).toBeLessThan(15);
    layer.update(new Vector3(20, 0, 20));
    expect(focus.z).toBe(15);
    layer.update(new Vector3(59.5, 0, 20));
    expect(focus.z).toBeCloseTo(there, 0);
    layer.dispose();
  });

  it('skips cover models that fail to load', async () => {
    const registry = fakeRegistry({});
    const layer = createGroundCover(ctx, registry);
    layer.setQuality(quality);
    await settle();
    layer.update(new Vector3(10, 0, 10));
    expect(layer.stats().instances).toBe(0);
    layer.dispose();
  });
});
