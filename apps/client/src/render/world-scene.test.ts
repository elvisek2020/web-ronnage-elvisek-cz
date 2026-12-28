import {
  type BoxGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  Vector3,
  type Fog,
  type MeshLambertMaterial,
} from 'three';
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
import { FAKE_COVER_ASSETS, fakeCoverModels, fakeEnvironment } from './world/fake-environment';
import { setWorldCover } from './world-cover';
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
    // M6.2: the vegetation layer (hand-placed trees included) loads its models around the focus.
    for (let frame = 0; frame < 4; frame++)
      world.updateView(new Vector3(2, 10, 8), new Vector3(2, 0, 1.5));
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

  it('M4.15: shows the placeholder only for a zone without a map, never while loading', () => {
    const { world } = setup();
    const drawn = () => {
      let meshes = 0;
      for (const child of world.scene.children) {
        if (child.visible && !child.name.startsWith('sky')) {
          child.traverseVisible((node) => {
            if (node instanceof Mesh && (node as Mesh).material === placeholderStone) meshes++;
          });
        }
      }
      return meshes;
    };
    // The stones of the spawn circle (8 boxes with one material).
    const counts = new Map<unknown, number>();
    world.scene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const mesh = node as Mesh;
      if (
        mesh.geometry.type === 'BoxGeometry' &&
        (mesh.geometry as BoxGeometry).parameters.height === 1.8
      ) {
        counts.set(mesh.material, (counts.get(mesh.material) ?? 0) + 1);
      }
    });
    const placeholderStone = [...counts.keys()][0];
    expect(counts.get(placeholderStone)).toBe(8);
    const zone = { width: 64, depth: 64, spawnX: 8, spawnZ: 8 };
    expect([world.settled, drawn()]).toEqual([false, 0]);
    world.placeZone(zone);
    expect([world.settled, drawn()]).toEqual([false, 0]);
    world.setZoneScene(null);
    expect([world.settled, drawn()]).toEqual([true, 8]);
    world.setZoneScene(tinyScene());
    expect(drawn()).toBe(0);
  });

  it('M4.15: reports the files the picture near a point waits for', async () => {
    const { world } = setup();
    world.setQuality(DEFAULT_RENDER_QUALITY);
    expect(world.loadingNear(0, 0, 60)).toBe(0);
    world.setZoneScene(tinyScene());
    expect(world.loadingNear(2, 1.5, 60)).toBeGreaterThan(0);
    for (let frame = 0; frame < 6; frame++) {
      world.updateView(new Vector3(2, 10, 8), new Vector3(2, 0, 1.5));
      await settle();
    }
    expect(world.loadingNear(2, 1.5, 60)).toBe(0);
  });

  it('M4.15: builds many pieces per frame while the world is covered', () => {
    const { world } = setup();
    world.setQuality(LOW);
    world.setZoneScene(tinyScene());
    setWorldCover('build');
    try {
      world.updateView(new Vector3(2, 10, 8), new Vector3(2, 0, 1.5));
    } finally {
      setWorldCover('none');
    }
    expect(world.pendingWork()).toBe(0);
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

describe('createWorldScene: floors over the land (H1, ADR 0102)', () => {
  it('carry feet, light and marks, and are no hill for the camera', () => {
    const world = createWorldScene();
    world.setZoneScene(tinyScene());
    const land = world.heightAt(1.5, 1.5);
    expect(world.landAt(1.5, 1.5)).toBe(land);
    const walls = createWorldScene();
    const floors = [{ x: 1, z: 1, width: 1, depth: 1, y: 5, ramp: { axis: 'x' as const, to: 9 } }];
    walls.setZoneScene({ ...tinyScene(), floors });
    expect(walls.heightAt(1.5, 1.5)).toBe(7);
    expect(walls.landAt(1.5, 1.5)).toBe(land);
    expect(walls.heightAt(0.5, 0.5)).toBe(world.heightAt(0.5, 0.5));
  });
});

describe('createWorldScene (M4.3.1 environment)', () => {
  const env = fakeEnvironment();
  const make = (environment = env) => {
    const registry = fakeRegistry(
      { ...allWorldModels(), ...fakeCoverModels() },
      ALL_WORLD_TEXTURES,
    );
    const world = createWorldScene((key) => key, {
      assets: { registry, visuals: fakeWorldVisuals() },
      environment,
    });
    return { registry, world };
  };

  it('builds the lights, fog and background from the environment', () => {
    const { world } = make();
    const hemi = world.scene.children.find(
      (c): c is HemisphereLight => c instanceof HemisphereLight,
    )!;
    expect(hemi.intensity).toBe(1.2);
    expect(hemi.color.getHexString()).toBe(new Color(env.lighting.hemisphere.sky).getHexString());
    const sun = world.scene.children.find(
      (c): c is DirectionalLight => c instanceof DirectionalLight,
    )!;
    expect(sun.intensity).toBe(3);
    expect(sun.shadow.bias).toBe(env.lighting.shadow.bias);
    expect(sun.shadow.normalBias).toBe(env.lighting.shadow.normal_bias);
    expect(sun.shadow.camera.right).toBe(40);
    // Ambient intensity 0 = no ambient light at all.
    expect(world.scene.children.some((c) => c.type === 'AmbientLight')).toBe(false);
    expect((world.scene.fog as Fog).color.getHexString()).toBe(
      new Color(env.fog.color).getHexString(),
    );
    expect((world.scene.background as Color).getHexString()).toBe(
      new Color(env.sky.horizon).getHexString(),
    );
  });

  it('keeps the sun above the focus along the sun direction', () => {
    const { world } = make();
    world.focus(100, 50);
    const sun = world.scene.children.find(
      (c): c is DirectionalLight => c instanceof DirectionalLight,
    )!;
    const offset = sun.position.clone().sub(sun.target.position).normalize();
    expect(offset.y).toBeGreaterThan(0.6);
    expect(sun.target.position.distanceTo(new Vector3(100, 0, 50))).toBeLessThan(0.1);
  });

  it('shows the sky dome by quality, sized to the view distance, and softens shadows on soft', () => {
    const { world } = make();
    world.setQuality(DEFAULT_RENDER_QUALITY);
    const dome = world.scene.getObjectByName('sky:dome')!;
    expect(dome.visible).toBe(true);
    world.updateView(new Vector3(5, 6, 7), new Vector3(5, 0, 0));
    expect(new Vector3().setFromMatrixPosition(dome.matrix).toArray()).toEqual([5, 6, 7]);
    const sun = world.scene.children.find(
      (c): c is DirectionalLight => c instanceof DirectionalLight,
    )!;
    expect(sun.shadow.radius).toBe(3);
    world.setQuality({ ...DEFAULT_RENDER_QUALITY, skyDome: false, shadowSoftness: 'hard' });
    expect(dome.visible).toBe(false);
    expect(sun.shadow.radius).toBe(1);
  });

  it('keeps the M4.3 look without an environment', () => {
    const { world } = make(null as never);
    expect(world.scene.getObjectByName('sky:dome')).toBeUndefined();
    const sun = world.scene.children.find(
      (c): c is DirectionalLight => c instanceof DirectionalLight,
    )!;
    expect(sun.intensity).toBe(2.2);
    world.setQuality(DEFAULT_RENDER_QUALITY);
    world.setZoneScene(tinyScene());
    world.updateView(new Vector3(), new Vector3());
    expect(world.scene.getObjectByName('ground-cover')).toBeUndefined();
  });

  it('fetches ground cover only on presets with cover density', async () => {
    const { registry, world } = make();
    world.setQuality({ ...LOW, groundCoverDensity: 0, groundCoverDistanceM: 0 });
    world.setZoneScene(tinyScene());
    await settle();
    expect(registry.requests.filter((id) => id.startsWith('asset.cover'))).toEqual([]);
    world.setQuality(DEFAULT_RENDER_QUALITY);
    await settle();
    for (const id of FAKE_COVER_ASSETS) expect(registry.requests).toContain(id);
    expect(registry.prefetched).toContain('detail');
    world.updateView(new Vector3(2, 10, 2), new Vector3(1.5, 0, 1.5));
    expect(world.scene.getObjectByName('ground-cover')).toBeDefined();
  });
});
