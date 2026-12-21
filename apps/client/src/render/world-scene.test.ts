import { CircleGeometry, Mesh, type MeshLambertMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { setRenderCatalogForTests } from './assets/catalog';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from './render-quality';
import { tinyScene } from './scene-fixture';
import {
  ALL_WORLD_TEXTURES,
  allWorldModels,
  fakeRegistry,
  fakeWorldVisuals,
} from './world/fake-assets';
import {
  createWorldScene,
  defaultWorldAssets,
  outerMeadowOffset,
  usesWorldAssets,
} from './world-scene';

const LOW: RenderQuality = {
  ...DEFAULT_RENDER_QUALITY,
  shadows: false,
  models: false,
  terrain: 'flat',
  propModels: false,
  waterAnimated: false,
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  const registry = fakeRegistry(allWorldModels(), ALL_WORLD_TEXTURES);
  const world = createWorldScene((key) => key, {
    assets: { registry, visuals: fakeWorldVisuals() },
  });
  return { registry, world };
}

describe('usesWorldAssets', () => {
  it('is false only for the pre-M4.3 look', () => {
    expect(usesWorldAssets(DEFAULT_RENDER_QUALITY)).toBe(true);
    expect(usesWorldAssets(LOW)).toBe(false);
    expect(usesWorldAssets({ ...LOW, propModels: true })).toBe(true);
    expect(usesWorldAssets({ ...LOW, terrain: 'textured' })).toBe(true);
  });
});

describe('outerMeadowOffset', () => {
  it('keeps the meadow texture fixed in the world while the disc moves', () => {
    const tile = 6;
    const radius = 160;
    // A world point seen through the disc at two positions maps to the same texture coordinate.
    const texAt = (discX: number, discZ: number, worldX: number, worldZ: number) => {
      const { u, v } = outerMeadowOffset(discX, discZ, radius, tile);
      const repeats = (radius * 2) / tile;
      const uvU = (worldX - discX + radius) / (radius * 2);
      // The disc lies in XZ rotated from XY: local y = -(world z - disc z).
      const uvV = (-(worldZ - discZ) + radius) / (radius * 2);
      const fract = (x: number) => x - Math.floor(x);
      return [fract(uvU * repeats + u), fract(uvV * repeats + v)];
    };
    const a = texAt(0, 0, 13.7, 22.1);
    const b = texAt(40.5, -12.25, 13.7, 22.1);
    expect(a[0]).toBeCloseTo(b[0]!);
    expect(a[1]).toBeCloseTo(b[1]!);
  });
});

describe('createWorldScene (M4.3 quality)', () => {
  it('fetches nothing on the pre-M4.3 look', async () => {
    const { registry, world } = setup();
    world.setQuality(LOW);
    world.setZoneScene(tinyScene());
    await settle();
    expect(registry.requests).toEqual([]);
    expect(registry.prefetched).toEqual([]);
  });

  it('prefetches the world group and loads textures and models when a map is shown', async () => {
    const { registry, world } = setup();
    world.setQuality(DEFAULT_RENDER_QUALITY);
    expect(registry.prefetched).toEqual([]);
    world.setZoneScene(tinyScene());
    expect(registry.prefetched).toContain('world');
    await settle();
    expect(registry.requests).toContain('asset.tex_grass');
    expect(registry.requests).toContain('asset.tex_meadow');
    expect(registry.requests).toContain('asset.tree_pine_1');
    const outer = world.scene.children.find(
      (child): child is Mesh =>
        child instanceof Mesh && (child as Mesh).geometry instanceof CircleGeometry,
    )!;
    expect((outer.material as MeshLambertMaterial).map).not.toBeNull();
    world.setQuality(LOW);
    expect((outer.material as MeshLambertMaterial).map).toBeNull();
  });

  it('switches props to the GLB look at runtime', async () => {
    const { world } = setup();
    world.setQuality(LOW);
    world.setZoneScene(tinyScene());
    expect(world.scene.getObjectByName('props:glb:house')).toBeUndefined();
    world.setQuality(DEFAULT_RENDER_QUALITY);
    await settle();
    await settle();
    expect(world.scene.getObjectByName('props:glb:house')?.visible).toBe(true);
    world.setZoneScene(null);
    expect(world.scene.getObjectByName('props:glb:house')).toBeUndefined();
  });

  it('works without a render catalog (procedural only)', () => {
    setRenderCatalogForTests(null);
    try {
      expect(defaultWorldAssets()).toBeNull();
      const world = createWorldScene();
      world.setQuality(DEFAULT_RENDER_QUALITY);
      world.setZoneScene(tinyScene());
      expect(world.heightAt(1.5, 1.5)).toBeTypeOf('number');
    } finally {
      setRenderCatalogForTests(undefined);
    }
  });
});
