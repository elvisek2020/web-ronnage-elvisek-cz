import { SCATTER_SEED, scatterCell, scatterCleared } from '@ronnage/shared';
import {
  Matrix4,
  Scene,
  Vector3,
  type InstancedBufferAttribute,
  type InstancedMesh,
  type Object3D,
} from 'three';
import { describe, expect, it } from 'vitest';
import { encodeGroundRuns, type ZoneScene } from '@ronnage/content-schema';
import { encodeHeightField, hillsScene } from '../scene-fixture';
import { drawCovered } from '../warm-draw';
import { allWorldModels, fakeRegistry, fakeWorldVisuals } from './fake-assets';
import { fakeAtmosphereUniforms } from './fake-uniforms';
import { createTerrainHeights } from './terrain-heights';
import {
  keepShare,
  sectorBand,
  sectorDistance,
  sectorInstances,
  shellGeometry,
} from './scatter-layer';
import { createScatterLayer } from './scatter-layer';

const quality = {
  propModels: false,
  propViewM: 420,
  treeLodDistanceM: 60,
  vegetationDensity: 1,
  vegetationWind: true,
  fogFar: 700,
};

describe('vegetation scatter (M6.2 §10.6)', () => {
  const heights = createTerrainHeights(hillsScene());

  it('draws exactly what the shared scatter places (map-gen blocks the same trunks)', () => {
    const lookup = { biomeAt: heights.biomeAt, groundAt: heights.groundTypeAt };
    const expected = [0, 1, 2, 3].flatMap((cz) =>
      [0, 1, 2, 3].flatMap((cx) => scatterCell(SCATTER_SEED, cx, cz, lookup)),
    );
    const instances = sectorInstances({ heights, collision: null }, 0, 0);
    let count = 0;
    for (const list of instances.values()) count += list.length / 6;
    expect(count).toBe(expected.length);
    expect(count).toBeGreaterThan(0);
    // The valley half never scatters.
    for (const list of instances.values()) {
      for (let i = 0; i < list.length; i += 6)
        expect(heights.biomeAt(list[i]!, list[i + 2]!)).not.toBe('valley');
    }
  });

  it('fills blocked slopes when the collision grid is known', () => {
    const cols = 256;
    const blocked = new Uint8Array(cols * cols).fill(1);
    const withGrid = sectorInstances(
      { heights, collision: { cols, rows: cols, cellSize: 0.5, blocked } },
      0,
      0,
    );
    const without = sectorInstances({ heights, collision: null }, 0, 0);
    const total = (map: Map<string, Float32Array>) =>
      [...map.values()].reduce((sum, list) => sum + list.length / 6, 0);
    expect(total(withGrid)).toBeGreaterThan(total(without));
  });

  it('keeps the undergrowth out of the scatter clearings (M6.3)', () => {
    // A flat meadow of the coast biome on the whole zone, sectors around Kotvín.
    const ground = { ...heights.ground, cols: 1024, rows: 1536, cellSize: 1 };
    const coast: typeof heights = {
      ...heights,
      ground,
      biomeAt: () => 'harbor_vale',
      groundTypeAt: () => 'grass',
      surfaceAt: () => 0,
      rockAt: () => 0,
      normalAt: (_x, _z, out) => Object.assign(out, { x: 0, y: 1, z: 0 }),
    };
    const collision = {
      cols: 2048,
      rows: 3072,
      cellSize: 0.5,
      blocked: new Uint8Array(2048 * 3072),
    };
    let outside = 0;
    for (const [sx, sz] of [
      [3, 9],
      [3, 10],
      [4, 9],
      [4, 10],
    ] as const) {
      const bushes = sectorInstances({ heights: coast, collision }, sx, sz).get('bush') ?? [];
      for (let i = 0; i < bushes.length; i += 6) {
        expect(scatterCleared(bushes[i] as number, bushes[i + 2] as number)).toBe(false);
        outside++;
      }
    }
    expect(outside).toBeGreaterThan(0);
  });

  it('bands and thinning by distance', () => {
    expect(sectorBand(50, quality)).toBe('mid');
    expect(sectorBand(300, quality)).toBe('far');
    expect(sectorBand(600, quality)).toBe('shell');
    expect(sectorBand(900, quality)).toBe('none');
    expect(keepShare(10, quality)).toBe(1);
    expect(keepShare(420, quality)).toBeCloseTo(0.35, 5);
    expect(sectorDistance(0, 0, 64, 64)).toBe(0);
  });

  it('crown shells merge the trees of a sector', () => {
    const instances = sectorInstances({ heights, collision: null }, 0, 0);
    const shell = shellGeometry(instances);
    expect(shell).not.toBeNull();
    expect(shell!.getAttribute('color')).toBeDefined();
    shell!.dispose();
  });

  it('M4.15: draws no stand-in for plants whose models are loading', async () => {
    let arrive: () => void = () => {};
    const gate = new Promise<void>((resolve) => (arrive = resolve));
    const models = allWorldModels();
    const registry = fakeRegistry(models);
    const layer = createScatterLayer(heights, {
      uniforms: fakeUniforms(),
      registry: { ...registry, model: (id) => gate.then(() => registry.model(id)) },
      visuals: fakeWorldVisuals(),
    });
    layer.setQuality({ ...quality, propModels: true });
    for (let i = 0; i < 10; i++) layer.update(64, 64);
    const waiting = layer.stats().meshes;
    expect(layer.loadingKinds()).toBeGreaterThan(0);
    expect(layer.pending()).toBeGreaterThan(0);
    arrive();
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 20; i++) layer.update(64, 64);
    expect(layer.loadingKinds()).toBe(0);
    expect(layer.pending()).toBe(0);
    expect(layer.stats().meshes).toBeGreaterThan(waiting);
    layer.dispose();
  });

  it('tells every part of a near tree once a frame how far it gives way, and nothing while nobody moves', async () => {
    const layer = createScatterLayer(heights, {
      uniforms: fakeAtmosphereUniforms(),
      registry: fakeRegistry(allWorldModels()),
      visuals: fakeWorldVisuals(),
    });
    layer.setQuality({ ...quality, propModels: true });
    const [x, z] = [64, 64];
    for (let i = 0; i < 60; i++) {
      layer.update(x, z, x, z);
      await Promise.resolve();
    }
    const near = layer.group.getObjectByName('scatter:near')?.children as InstancedMesh[];
    const trees = near.filter((mesh) => mesh.name.startsWith('scatter:near:tree_'));
    expect(trees.length).toBeGreaterThan(0);
    // Drawn before the ground.
    for (const mesh of near) expect(mesh.renderOrder).toBeLessThan(0);
    // Every part of a tree reads the same numbers.
    const buffers = new Map<string, unknown>();
    for (const mesh of trees) {
      expect(buffers.get(mesh.name) ?? mesh.instanceColor).toBe(mesh.instanceColor);
      buffers.set(mesh.name, mesh.instanceColor);
    }
    const mesh = trees[0] as InstancedMesh;
    const place = new Matrix4();
    mesh.getMatrixAt(0, place);
    const at = new Vector3().setFromMatrixPosition(place);
    const looks = mesh.instanceColor as InstancedBufferAttribute;
    const shade = looks.getX(0);
    // The tree stands between the camera and the character.
    const camera = new Vector3(at.x, at.y + 12, at.z + 14);
    const focus = new Vector3(at.x, at.y, at.z - 6);
    layer.lookThrough(camera, focus, [], 1);
    expect([looks.getX(0), looks.getY(0), looks.getZ(0)]).toEqual([shade, 1, 0]);
    const written = looks.version;
    layer.lookThrough(camera, focus, [], 1);
    expect(looks.version).toBe(written);
    // … and now behind it.
    layer.lookThrough(camera, new Vector3(at.x, at.y, at.z + 10), [], 1);
    expect([looks.getX(0), looks.getY(0), looks.getZ(0)]).toEqual([shade, 0, 1]);
    layer.dispose();
  });

  it('has the shaders of every near plant made behind the loading screen, also where none stands near', async () => {
    const layer = createScatterLayer(heights, {
      uniforms: fakeAtmosphereUniforms(),
      registry: fakeRegistry(allWorldModels()),
      visuals: fakeWorldVisuals(),
    });
    layer.setQuality({ ...quality, propModels: true });
    for (let i = 0; i < 60; i++) {
      layer.update(64, 64);
      await Promise.resolve();
    }
    const specks = layer.group.children.filter((one) =>
      one.name.startsWith('scatter:speck:'),
    ) as InstancedMesh[];
    const near = layer.group.getObjectByName('scatter:near')?.children as InstancedMesh[];
    expect(near.length).toBeGreaterThan(0);
    for (const mesh of near) {
      const speck = specks.find((one) => one.material === mesh.material);
      expect(speck, mesh.name).toBeDefined();
      // The same program: the light, the shade of its own and the shadow it throws belong to it.
      expect(speck?.receiveShadow).toBe(mesh.receiveShadow);
      expect(speck?.instanceColor?.itemSize).toBe(mesh.instanceColor?.itemSize);
      expect(speck?.customDepthMaterial).toBe(mesh.customDepthMaterial);
      expect(speck?.visible).toBe(false);
    }
    const scene = new Scene().add(layer.group);
    const drawn: Object3D[] = [];
    drawCovered(scene, () => drawn.push(...specks.filter((one) => one.visible)));
    expect(drawn).toHaveLength(specks.length);
    expect(specks.some((one) => one.visible)).toBe(false);
    layer.dispose();
  });

  it('M6.3: a character that stands still gets the trees around it, whatever arrives last', async () => {
    const layer = createScatterLayer(createTerrainHeights(woodScene()), {
      uniforms: fakeUniforms(),
      registry: fakeRegistry(allWorldModels()),
      visuals: fakeWorldVisuals(),
    });
    layer.setQuality({ ...quality, propModels: true });
    // The models are in before the sectors are built, as behind the loading screen.
    for (let k = 0; k < 6; k++) {
      layer.update(126, 126);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    for (let i = 0; i < 40; i++) layer.update(126, 126);
    expect(layer.pending()).toBe(0);
    const standing = layer.stats().near;
    expect(standing).toBeGreaterThan(0);
    // Walking away and back rebuilds the near set: nothing was missing before.
    layer.update(150, 126);
    layer.update(126, 126);
    for (let i = 0; i < 10; i++) layer.update(126, 126);
    expect(layer.stats().near).toBe(standing);
    layer.dispose();
  });

  it('builds sectors lazily, one job per frame', () => {
    const layer = createScatterLayer(heights, {
      uniforms: fakeUniforms(),
      registry: null,
      visuals: null,
    });
    layer.setQuality(quality);
    layer.update(64, 64);
    expect(layer.pending()).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) layer.update(64, 64);
    expect(layer.pending()).toBe(0);
    expect(layer.stats().meshes).toBeGreaterThan(0);
    layer.dispose();
  });
});

/** 256 × 256 m of forest: four sectors that meet at (128, 128). */
function woodScene(): ZoneScene {
  const size = 256;
  const base = hillsScene();
  return {
    ...base,
    width_m: size,
    depth_m: size,
    ground: {
      cell_size_m: 1,
      cols: size,
      rows: size,
      palette: ['forest'],
      runs: encodeGroundRuns(new Array<number>(size * size).fill(0)),
    },
    props: [],
    height: encodeHeightField(65, 65, 4, () => 0),
    biome: {
      cell_size_m: 8,
      cols: 32,
      rows: 32,
      palette: ['dusk_forest'],
      runs: encodeGroundRuns(new Array<number>(32 * 32).fill(0)),
    },
  };
}

function fakeUniforms() {
  return fakeAtmosphereUniforms();
}
