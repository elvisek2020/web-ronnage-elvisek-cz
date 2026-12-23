import type { MeshLambertMaterial } from 'three';
import { Box3, InstancedMesh, Matrix4, Mesh, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { tinyScene, townScene } from '../scene-fixture';
import {
  ALL_TOWN_TEXTURES,
  ALL_WORLD_TEXTURES,
  allTownModels,
  allWorldModels,
  boxModel,
  fakeRegistry,
  fakeTownVisuals,
  fakeWorldVisuals,
} from './fake-assets';
import { MASONRY_COLORS, TRIM_BANDS } from './masonry';
import { setWorldCover } from '../world-cover';
import { createPropLayer, PROP_VIEW_SHARE, type StallGoods } from './prop-layer';
import { GATE_POST_M } from './prop-placement';

const scene = tinyScene();
const HIGH = { propModels: true, vegetationDensity: 1 };
const LOW = { propModels: false, vegetationDensity: 1 };

function named(root: Object3D, prefix: string): Object3D[] {
  const found: Object3D[] = [];
  root.traverse((object) => {
    if (object.name.startsWith(prefix)) found.push(object);
  });
  return found;
}

function proceduralVisible(root: Object3D, model: string): boolean[] {
  return named(root, `props:${model}`)
    .filter((object) => object instanceof Mesh)
    .map((object) => object.visible);
}

/** World bounds of every instance of an instanced mesh. */
function instanceBounds(mesh: InstancedMesh): Box3 {
  const bounds = new Box3();
  const box = new Box3();
  const matrix = new Matrix4();
  mesh.geometry.computeBoundingBox();
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    bounds.union(box.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix));
  }
  return bounds;
}

describe('createPropLayer', () => {
  it('stays procedural without assets or on presets without prop models', async () => {
    const registry = fakeRegistry(allWorldModels(), ALL_WORLD_TEXTURES);
    const none = createPropLayer(scene, () => 0, null);
    none.setQuality(HIGH);
    await none.settled();
    expect(named(none.group, 'props:glb')).toEqual([]);

    const low = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
    low.setQuality(LOW);
    await low.settled();
    expect(registry.requests).toEqual([]);
    expect(proceduralVisible(low.group, 'house')).toEqual([true]);
    low.dispose();
    expect(low.group.parent).toBeNull();
  });

  it('swaps every model with assets to its GLB look and back', async () => {
    const registry = fakeRegistry(allWorldModels(), ALL_WORLD_TEXTURES);
    const layer = createPropLayer(scene, () => 0.2, { registry, visuals: fakeWorldVisuals() });
    layer.setQuality(HIGH);
    await layer.settled();
    for (const model of ['tree_pine', 'tree_oak', 'bush', 'rock_small', 'rock_large']) {
      expect(named(layer.group, `props:glb:${model}`).length, model).toBeGreaterThan(0);
      expect(proceduralVisible(layer.group, `${model}:`)).not.toContain(true);
    }
    for (const model of ['house', 'bridge', 'wall', 'gate', 'fence', 'stall', 'ruin_tower']) {
      const look = layer.group.getObjectByName(`props:glb:${model}`);
      expect(look, model).toBeDefined();
      expect(look!.visible).toBe(true);
      expect(proceduralVisible(layer.group, model)).toEqual([false]);
    }
    // The well has no GLB look: always procedural.
    expect(proceduralVisible(layer.group, 'well')).toEqual([true]);

    layer.setQuality(LOW);
    expect(layer.group.getObjectByName('props:glb:house')!.visible).toBe(false);
    expect(proceduralVisible(layer.group, 'house')).toEqual([true]);
    layer.dispose();
  });

  it('M4.15: draws nothing in place of a loading model, a failed one gets its fallback', async () => {
    const registry = fakeRegistry(allWorldModels(), []);
    const layer = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
    layer.setQuality(HIGH);
    for (const model of ['house', 'fence', 'stall', 'ruin_tower']) {
      expect(proceduralVisible(layer.group, model), model).toEqual([false]);
    }
    // Nothing is on its way for the well.
    expect(proceduralVisible(layer.group, 'well')).toEqual([true]);
    const house = scene.props.find((prop) => prop.model === 'house')!;
    expect(layer.loadingNear(house.x, house.z, 1)).toBeGreaterThan(0);
    expect(layer.loadingNear(house.x + 5000, house.z, 60)).toBe(0);
    await layer.settled();
    expect(layer.loadingNear(house.x, house.z, 1000)).toBe(0);
    expect(layer.group.getObjectByName('props:glb:fence')!.visible).toBe(true);
    // The bridge has only textures and they failed: its procedural look.
    expect(layer.group.getObjectByName('props:glb:bridge')).toBeUndefined();
    expect(proceduralVisible(layer.group, 'bridge')).toEqual([true]);
    layer.dispose();
  });

  it('M4.15: props the player already sees stay until their GLB look is ready', async () => {
    const registry = fakeRegistry(allWorldModels(), ALL_WORLD_TEXTURES);
    const layer = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
    layer.setQuality(LOW);
    layer.setQuality(HIGH);
    expect(proceduralVisible(layer.group, 'house')).toEqual([true]);
    await layer.settled();
    expect(proceduralVisible(layer.group, 'house')).toEqual([false]);
    layer.dispose();
  });

  it('M4.15: a look arriving in sight fades in, a covered world shows it at once', async () => {
    const fenceOpacity = async (seen: boolean, covered: boolean) => {
      const registry = fakeRegistry(allWorldModels(), ALL_WORLD_TEXTURES);
      const layer = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
      layer.setQuality(HIGH);
      if (seen) layer.updateView(new Vector3(0, 10, 0), new Vector3(0, 0, 0));
      if (covered) setWorldCover('build');
      await layer.settled();
      setWorldCover('none');
      const mesh = named(layer.group, 'props:glb:fence').find((o) => o instanceof Mesh) as Mesh;
      const { opacity } = mesh.material as MeshLambertMaterial;
      layer.dispose();
      return opacity;
    };
    expect(await fenceOpacity(true, false)).toBe(0);
    expect(await fenceOpacity(true, true)).toBe(1);
    expect(await fenceOpacity(false, false)).toBe(1);
  });

  it('keeps the procedural look of every model whose assets fail', async () => {
    const registry = fakeRegistry({}, []);
    const layer = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
    layer.setQuality(HIGH);
    await layer.settled();
    expect(named(layer.group, 'props:glb')).toEqual([]);
    expect(proceduralVisible(layer.group, 'house')).toEqual([true]);
    expect(proceduralVisible(layer.group, 'tree_pine:')).not.toContain(false);
    expect(registry.requests.length).toBeGreaterThan(10);
  });

  it('falls back to a loaded variant when the hashed one fails', async () => {
    const models = allWorldModels();
    delete models['asset.tree_oak_2'];
    delete models['asset.bush_2'];
    const registry = fakeRegistry(models, ALL_WORLD_TEXTURES);
    const layer = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
    layer.setQuality(HIGH);
    await layer.settled();
    const bushes = named(layer.group, 'props:glb:bush:').filter(
      (object): object is InstancedMesh => object instanceof InstancedMesh,
    );
    expect(bushes.every((mesh) => mesh.name.includes('asset.bush_1'))).toBe(true);
    expect(bushes.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(2 * 2); // 2 bushes, 2 parts
  });

  it('fits trees to the prop height and stands them on the ground', async () => {
    const registry = fakeRegistry(allWorldModels(), ALL_WORLD_TEXTURES);
    const layer = createPropLayer(scene, () => 0.3, { registry, visuals: fakeWorldVisuals() });
    layer.setQuality(HIGH);
    await layer.settled();
    const pines = named(layer.group, 'props:glb:tree_pine:').filter(
      (object): object is InstancedMesh => object instanceof InstancedMesh,
    );
    const bounds = new Box3();
    for (const mesh of pines) bounds.union(instanceBounds(mesh));
    // Two pines (scale 1 and 1.2, ± 15 % jitter) of default height 4.2 m.
    expect(bounds.min.y).toBeCloseTo(0.25);
    expect(bounds.max.y - 0.25).toBeGreaterThan(4.2 * 0.85 - 0.01);
    expect(bounds.max.y - 0.25).toBeLessThan(4.2 * 1.2 * 1.15 + 0.01);
    expect(pines.every((mesh) => mesh.castShadow)).toBe(true);
  });

  it('thins bushes by density, never trees or rocks', async () => {
    const registry = fakeRegistry(allWorldModels(), ALL_WORLD_TEXTURES);
    const layer = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
    layer.setQuality(HIGH);
    await layer.settled();
    const count = (prefix: string) =>
      named(layer.group, prefix)
        .filter((object): object is InstancedMesh => object instanceof InstancedMesh)
        .reduce((sum, mesh) => sum + mesh.count, 0);
    expect(count('props:glb:bush:')).toBe(4);
    layer.setQuality({ propModels: true, vegetationDensity: 0 });
    expect(count('props:glb:bush:')).toBe(0);
    expect(count('props:glb:tree_pine:')).toBe(4);
    expect(count('props:glb:rock_small:')).toBe(2);
    layer.setQuality(HIGH);
    expect(count('props:glb:bush:')).toBe(4);
  });

  it('builds textured houses with one mesh per material and decor on the walls', async () => {
    const registry = fakeRegistry(allWorldModels(), ALL_WORLD_TEXTURES);
    const layer = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
    layer.setQuality(HIGH);
    await layer.settled();
    const house = layer.group.getObjectByName('props:glb:house')!;
    const merged = house.children.filter(
      (child): child is Mesh =>
        child instanceof Mesh &&
        !(child instanceof InstancedMesh) &&
        // Round 4: the light-pool decals are untextured (night light on the ground).
        !child.name.endsWith(':light-pools'),
    );
    expect(house.getObjectByName('props:glb:house:light-pools')).toBeDefined();
    expect(merged.map((mesh) => mesh.name).sort()).toEqual([
      'props:glb:house:base',
      // M4.3.1: one roof mesh per house (roof fade).
      'props:glb:house:roof:1',
      'props:glb:house:timber',
      'props:glb:house:wall',
    ]);
    for (const mesh of merged) {
      expect((mesh.material as MeshLambertMaterial).map).not.toBeNull();
      expect(mesh.geometry.getAttribute('uv')).toBeDefined();
    }
    const decor = house.children.filter((child) => child instanceof InstancedMesh);
    expect(decor.length).toBeGreaterThan(0);
  });

  it('uses flat colours for missing house textures', async () => {
    const registry = fakeRegistry(allWorldModels(), ['asset.tex_plaster']);
    const layer = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
    layer.setQuality(HIGH);
    await layer.settled();
    const roof = layer.group.getObjectByName('props:glb:house:roof:1') as Mesh;
    expect((roof.material as MeshLambertMaterial).map).toBeNull();
    const wall = layer.group.getObjectByName('props:glb:house:wall') as Mesh;
    expect((wall.material as MeshLambertMaterial).map).not.toBeNull();
  });

  it('repeats wall segments, tints them and builds the gate as an open archway', async () => {
    const models = { ...allWorldModels(), 'asset.castle_gate': boxModel('asset.castle_gate') };
    const registry = fakeRegistry(models, ALL_WORLD_TEXTURES);
    const layer = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
    layer.setQuality(HIGH);
    await layer.settled();
    const walls = named(layer.group, 'props:glb:wall:').filter(
      (object): object is InstancedMesh => object instanceof InstancedMesh,
    );
    // Wall of 1 m with 0.5 m segments → 2 segments × 2 parts.
    expect(walls.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(4);
    expect(walls[0]!.instanceColor).not.toBeNull();
    const gate = named(layer.group, 'props:glb:gate:').find(
      (object): object is InstancedMesh => object instanceof InstancedMesh,
    )!;
    // Two towers and a lintel (× 2 template parts across meshes: one mesh per part).
    expect(gate.count).toBe(3);
    const bounds = instanceBounds(gate);
    // Gate rotated 90°: its width (1 m opening + a tower each side) runs along z.
    expect(bounds.getSize(new Vector3()).z).toBeCloseTo(1 + 2 * GATE_POST_M);
    // The opening stays clear below the lintel: no piece covers its centre at walking height.
    const matrix = new Matrix4();
    const piece = new Box3();
    gate.geometry.computeBoundingBox();
    for (let i = 0; i < gate.count; i++) {
      gate.getMatrixAt(i, matrix);
      piece.copy(gate.geometry.boundingBox!).applyMatrix4(matrix);
      expect(piece.containsPoint(new Vector3(3.8, 1, 1.5))).toBe(false);
    }
  });

  it('discards looks that finish after dispose', async () => {
    const registry = fakeRegistry(allWorldModels(), ALL_WORLD_TEXTURES);
    const layer = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
    layer.setQuality(HIGH);
    layer.dispose();
    await layer.settled();
    expect(named(layer.group, 'props:glb')).toEqual([]);
  });
});

// --- M4.3.1 -------------------------------------------------------------------------------------

const town = townScene();

function townLayer(
  models = allTownModels(),
  textures: readonly string[] = ALL_TOWN_TEXTURES,
  clock = { ms: 0 },
  stallGoods?: StallGoods,
) {
  const registry = fakeRegistry(models, textures);
  const layer = createPropLayer(
    town,
    () => 0,
    { registry, visuals: fakeTownVisuals() },
    {
      now: () => clock.ms,
      ...(stallGoods ? { stallGoods } : {}),
    },
  );
  return { registry, layer, clock };
}

function meshesOf(root: Object3D, prefix: string): Mesh[] {
  return named(root, prefix).filter((object): object is Mesh => object instanceof Mesh);
}

function instanceCount(root: Object3D, prefix: string): number {
  return named(root, prefix)
    .filter((object): object is InstancedMesh => object instanceof InstancedMesh)
    .reduce((sum, mesh) => sum + mesh.count, 0);
}

/** World bounds of every triangle of a (non-indexed) merged geometry. */
function triangleBoxes(mesh: Mesh): Box3[] {
  const position = mesh.geometry.getAttribute('position');
  const boxes: Box3[] = [];
  for (let i = 0; i + 2 < position.count; i += 3) {
    const box = new Box3();
    for (let k = 0; k < 3; k++)
      box.expandByPoint(new Vector3().fromBufferAttribute(position, i + k));
    boxes.push(box);
  }
  return boxes;
}

describe('createPropLayer (M4.3.1 structures)', () => {
  it('draws every town wall as textured masonry in two merged meshes', async () => {
    const { layer } = townLayer();
    layer.setQuality(HIGH);
    await layer.settled();
    const look = layer.group.getObjectByName('props:glb:wall')!;
    const meshes = look.children.filter((child): child is Mesh => child instanceof Mesh);
    expect(meshes.map((mesh) => mesh.name).sort()).toEqual([
      'props:glb:wall:cap',
      'props:glb:wall:wall',
    ]);
    expect(meshes.some((mesh) => mesh instanceof InstancedMesh)).toBe(false);
    for (const mesh of meshes) {
      expect((mesh.material as MeshLambertMaterial).map).not.toBeNull();
      expect(mesh.castShadow).toBe(true);
      expect(mesh.receiveShadow).toBe(true);
    }
    expect(proceduralVisible(layer.group, 'wall')).toEqual([false]);
    // Three walls, each standing on the ground and reaching below it.
    const bounds = new Box3().setFromObject(look);
    expect(bounds.min.y).toBeLessThan(0);
    expect(bounds.max.y).toBeGreaterThan(3.5);
    layer.dispose();
  });

  it('cuts stone courses from the trim sheet while the wall texture is missing', async () => {
    const textures = ALL_TOWN_TEXTURES.filter((id) => id !== 'asset.tex_stone_wall');
    const { layer } = townLayer(allTownModels(), textures);
    layer.setQuality(HIGH);
    await layer.settled();
    const body = layer.group.getObjectByName('props:glb:wall:wall') as Mesh;
    const cap = layer.group.getObjectByName('props:glb:wall:cap') as Mesh;
    const map = (body.material as MeshLambertMaterial).map;
    expect(map).not.toBeNull();
    expect(map).toBe((cap.material as MeshLambertMaterial).map);
    const uv = body.geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      expect(uv.getY(i)).toBeGreaterThanOrEqual(TRIM_BANDS.bricks[0] - 1e-6);
      expect(uv.getY(i)).toBeLessThanOrEqual(TRIM_BANDS.bricks[1] + 1e-6);
    }
  });

  it('falls back to the flat stone colour without stone textures, procedural without any', async () => {
    const textures = ALL_TOWN_TEXTURES.filter(
      (id) => id !== 'asset.tex_stone_wall' && id !== 'asset.tex_stone_trim',
    );
    const { layer } = townLayer(allTownModels(), textures);
    layer.setQuality(HIGH);
    await layer.settled();
    // The walls list only stone textures: procedural. The gate still has its roof texture.
    expect(layer.group.getObjectByName('props:glb:wall')).toBeUndefined();
    const body = layer.group.getObjectByName('props:glb:gate:wall') as Mesh;
    const material = body.material as MeshLambertMaterial;
    expect(material.map).toBeNull();
    expect(material.color.getHex()).toBe(MASONRY_COLORS.wall);

    const none = townLayer(allTownModels(), ['asset.tex_plaster']).layer;
    none.setQuality(HIGH);
    await none.settled();
    expect(none.group.getObjectByName('props:glb:wall')).toBeUndefined();
    expect(none.group.getObjectByName('props:glb:gate')).toBeUndefined();
    expect(proceduralVisible(none.group, 'wall')).toEqual([true]);
  });

  it('builds the gate with towers, roofs, a raised portcullis and banners, opening clear', async () => {
    const { layer } = townLayer();
    layer.setQuality(HIGH);
    await layer.settled();
    const gate = layer.group.getObjectByName('props:glb:gate')!;
    const merged = gate.children.filter(
      (child): child is Mesh => child instanceof Mesh && !(child instanceof InstancedMesh),
    );
    expect(merged.map((mesh) => mesh.name).sort()).toEqual([
      'props:glb:gate:cap',
      'props:glb:gate:roof',
      'props:glb:gate:wall',
    ]);
    // Box models have 2 parts: 1 portcullis and 4 banners, one instanced mesh per part.
    expect(instanceCount(gate, 'props:glb:gate_decor:asset.gate_portcullis')).toBe(2);
    expect(instanceCount(gate, 'props:glb:gate_decor:asset.banner')).toBe(8);
    // Opening of the gate at (42, 4), 8 m wide, walkable up to 2.5 m: nothing intrudes.
    const opening = new Box3(new Vector3(38.01, 0.01, 3.2), new Vector3(45.99, 2.5, 4.8));
    for (const mesh of merged) {
      for (const box of triangleBoxes(mesh)) expect(box.intersectsBox(opening)).toBe(false);
    }
    const portcullis = named(gate, 'props:glb:gate_decor:asset.gate_portcullis').find(
      (object): object is InstancedMesh => object instanceof InstancedMesh,
    )!;
    const bounds = instanceBounds(portcullis);
    expect(bounds.getSize(new Vector3()).x).toBeCloseTo(8);
    expect(bounds.min.y).toBeGreaterThan(2.5);
    layer.dispose();
  });

  it('draws procedural portcullis bars while the model is missing', async () => {
    const models = allTownModels();
    delete models['asset.gate_portcullis'];
    delete models['asset.banner'];
    const { layer } = townLayer(models);
    layer.setQuality(HIGH);
    await layer.settled();
    expect(layer.group.getObjectByName('props:glb:gate:iron')).toBeInstanceOf(Mesh);
    expect(named(layer.group, 'props:glb:gate_decor')).toEqual([]);
  });

  it('fits the well model with a bucket and adds lanterns and produce', async () => {
    const { layer } = townLayer();
    layer.setQuality(HIGH);
    await layer.settled();
    expect(layer.group.getObjectByName('props:glb:well')).toBeDefined();
    expect(proceduralVisible(layer.group, 'well')).toEqual([false]);
    expect(instanceCount(layer.group, 'props:glb:well_decor:asset.bucket')).toBe(2);
    // Two houses, one lantern each (2 parts per box model).
    expect(instanceCount(layer.group, 'props:glb:house_decor:asset.lantern_wall')).toBe(4);
    // Two stalls: one crate of produce and one barrel of apples each.
    expect(instanceCount(layer.group, 'props:glb:stall_decor:asset.crate_produce')).toBe(4);
    expect(instanceCount(layer.group, 'props:glb:stall_decor:asset.barrel_apples')).toBe(4);
  });

  it('lays the goods of a tradesman on the stall beside him in place of the fruit (M6)', async () => {
    let first = true;
    const { layer } = townLayer(undefined, undefined, undefined, () => {
      const goods = first ? 'shape:ingots' : null;
      first = false;
      return goods;
    });
    layer.setQuality(HIGH);
    await layer.settled();
    const count = (id: string) => instanceCount(layer.group, `props:glb:stall_decor:${id}`);
    expect(count('shape:ingots')).toBe(1);
    expect(count('asset.crate_produce')).toBe(2);
    expect(count('asset.barrel_apples')).toBe(2);
  });

  it('builds a masonry well from the town textures while its model is missing', async () => {
    const models = allTownModels();
    delete models['asset.town_well'];
    const { layer } = townLayer(models);
    layer.setQuality(HIGH);
    await layer.settled();
    const well = layer.group.getObjectByName('props:glb:well')!;
    const merged = well.children.filter(
      (child): child is Mesh => child instanceof Mesh && !(child instanceof InstancedMesh),
    );
    expect(merged.map((mesh) => mesh.name).sort()).toEqual([
      'props:glb:well:cap',
      'props:glb:well:iron',
      'props:glb:well:roof',
      'props:glb:well:timber',
      'props:glb:well:wall',
    ]);
    expect(proceduralVisible(layer.group, 'well')).toEqual([false]);
    expect(instanceCount(well, 'props:glb:well_decor:asset.bucket')).toBe(2);
    // The masonry stays inside the 2.5 m footprint, up to the prop height.
    const bounds = new Box3();
    for (const mesh of merged) bounds.union(new Box3().setFromObject(mesh));
    expect(bounds.max.x - bounds.min.x).toBeLessThanOrEqual(2.5 + 1e-6);
    expect(bounds.max.y).toBeCloseTo(2.4 - 0.05); // PROP_SINK_M
  });

  it('keeps the procedural well without the model and without textured walls', async () => {
    const models = allTownModels();
    delete models['asset.town_well'];
    const registry = fakeRegistry(models, ALL_TOWN_TEXTURES);
    const visuals = fakeTownVisuals();
    const layer = createPropLayer(town, () => 0, {
      registry,
      visuals: { ...visuals, props: { ...visuals.props, wall: fakeWorldVisuals().props.wall } },
    });
    layer.setQuality(HIGH);
    await layer.settled();
    expect(layer.group.getObjectByName('props:glb:well')).toBeUndefined();
    expect(proceduralVisible(layer.group, 'well')).toEqual([true]);
  });
});

describe('createPropLayer roof fade (M4.3.1 §5.4)', () => {
  const camera = new Vector3(30, 14, 46);
  const behind = new Vector3(30, 0, 12); // north of house 4 (30, 20), hidden by its roof
  const front = new Vector3(30, 0, 28);

  function roofs(layer: ReturnType<typeof townLayer>['layer']) {
    return meshesOf(layer.group, 'props:glb:house:roof:').map(
      (mesh) => mesh.material as MeshLambertMaterial,
    );
  }

  async function run(roofFade: boolean) {
    const setup = townLayer();
    setup.layer.setQuality({ ...HIGH, roofFade });
    await setup.layer.settled();
    const frames = (focus: Vector3, count: number) => {
      for (let i = 0; i < count; i++) {
        setup.clock.ms += 50;
        setup.layer.updateView(camera, focus);
      }
    };
    return { ...setup, frames };
  }

  it('builds one roof mesh and material per house', async () => {
    const { layer } = await run(true);
    const meshes = meshesOf(layer.group, 'props:glb:house:roof:');
    expect(meshes.map((mesh) => mesh.name).sort()).toEqual([
      'props:glb:house:roof:4',
      'props:glb:house:roof:5',
    ]);
    expect(new Set(meshes.map((mesh) => mesh.material)).size).toBe(2);
    expect(meshes.every((mesh) => mesh.castShadow)).toBe(true);
  });

  it('fades the roof hiding the character over a quarter second and back', async () => {
    const { layer, frames } = await run(true);
    const [first, second] = roofs(layer) as [MeshLambertMaterial, MeshLambertMaterial];
    frames(behind, 2);
    expect(first.opacity).toBeGreaterThan(0.2);
    expect(first.opacity).toBeLessThan(1);
    frames(behind, 6);
    expect(first.opacity).toBeCloseTo(0.2);
    expect(first.transparent).toBe(true);
    expect(first.depthWrite).toBe(false);
    expect(second.opacity).toBe(1);
    expect(second.transparent).toBe(false);
    frames(front, 8);
    expect(first.opacity).toBe(1);
    expect(first.transparent).toBe(false);
    expect(first.depthWrite).toBe(true);
  });

  it('keeps roofs opaque without roofFade', async () => {
    const { layer, frames } = await run(false);
    frames(behind, 10);
    expect(roofs(layer).every((material) => material.opacity === 1 && !material.transparent)).toBe(
      true,
    );
  });
});

describe('createPropLayer view distance (M6.3)', () => {
  const anyVisible = (root: Object3D, name: string) =>
    root.children.some((child) => child.name === name && child.visible);

  it('draws no model whose nearest prop is out of view, GLB or procedural', async () => {
    const registry = fakeRegistry(allWorldModels(), ALL_WORLD_TEXTURES);
    const layer = createPropLayer(scene, () => 0, { registry, visuals: fakeWorldVisuals() });
    const view = 1000 * PROP_VIEW_SHARE;
    const near = new Vector3(0, 10, 0);
    const far = new Vector3(0, 10, view + 300);
    layer.setQuality({ ...HIGH, landmarkViewM: 1000 });
    await layer.settled();
    layer.updateView(near, near);
    expect(anyVisible(layer.group, 'props:glb:house')).toBe(true);
    layer.updateView(far, far);
    expect(anyVisible(layer.group, 'props:glb:house')).toBe(false);
    expect(proceduralVisible(layer.group, 'house')).toEqual([false]);
    // The preset without models: procedural props follow the same rule.
    layer.setQuality({ ...LOW, landmarkViewM: 1000 });
    layer.updateView(far, far);
    expect(proceduralVisible(layer.group, 'house')).toEqual([false]);
    layer.updateView(near, near);
    expect(proceduralVisible(layer.group, 'house')).toEqual([true]);
    // Without a view distance everything stays drawn.
    layer.setQuality(HIGH);
    layer.updateView(far, far);
    expect(anyVisible(layer.group, 'props:glb:house')).toBe(true);
    layer.dispose();
  });
});

describe('createPropLayer tree LOD (M4.3.1 §5.5)', () => {
  const visibleCount = (root: Object3D, prefix: string) =>
    named(root, prefix).filter((object) => object instanceof InstancedMesh && object.visible)
      .length;

  it('loads no far trees on presets without LOD', async () => {
    const { registry, layer } = townLayer();
    layer.setQuality({ ...HIGH, treeLodDistanceM: 0 });
    await layer.settled();
    layer.updateView(new Vector3(0, 10, 0), new Vector3(0, 0, 0));
    expect(registry.requests.some((id) => id.endsWith('_far'))).toBe(false);
    expect(named(layer.group, 'props:glb:tree_oak:far')).toEqual([]);
  });

  it('swaps chunks to their far twins by camera distance with hysteresis', async () => {
    const { layer } = townLayer();
    layer.setQuality({ ...HIGH, treeLodDistanceM: 40 });
    await layer.settled();
    // Pine chunk (2, 1): centre (80, 48). Oak chunks (0, 1) at (16, 48) and (2, 0) at (80, 16).
    expect(named(layer.group, 'props:glb:tree_pine:far').length).toBeGreaterThan(0);
    const focus = new Vector3(16, 0, 48);
    layer.updateView(new Vector3(16, 10, 48), focus);
    expect(visibleCount(layer.group, 'props:glb:tree_pine:far')).toBe(1);
    expect(visibleCount(layer.group, 'props:glb:tree_pine:asset')).toBe(0);
    // The near oak chunk stays near; both oak chunk far twins of chunk (2, 0) show.
    expect(visibleCount(layer.group, 'props:glb:tree_oak:far')).toBeGreaterThan(0);
    // Same draw calls: one of the two sets per batch.
    const pineMeshes = named(layer.group, 'props:glb:tree_pine').filter(
      (object) => object instanceof InstancedMesh,
    );
    expect(pineMeshes.filter((mesh) => mesh.visible)).toHaveLength(1);

    // 42 m from the pine chunk: inside the hysteresis band, stays far.
    layer.updateView(new Vector3(38, 10, 48), focus);
    expect(visibleCount(layer.group, 'props:glb:tree_pine:far')).toBe(1);
    // 38 m: back to near (2 parts of the box model).
    layer.updateView(new Vector3(42, 10, 48), focus);
    expect(visibleCount(layer.group, 'props:glb:tree_pine:far')).toBe(0);
    expect(visibleCount(layer.group, 'props:glb:tree_pine:asset')).toBe(2);
    // 43 m: still near (needs > 44 m).
    layer.updateView(new Vector3(37, 10, 48), focus);
    expect(visibleCount(layer.group, 'props:glb:tree_pine:far')).toBe(0);

    // Switching LOD off shows every near tree again.
    layer.setQuality({ ...HIGH, treeLodDistanceM: 0 });
    layer.updateView(new Vector3(0, 10, 0), focus);
    expect(visibleCount(layer.group, 'props:glb:tree_oak:far')).toBe(0);
    expect(visibleCount(layer.group, 'props:glb:tree_pine:far')).toBe(0);
  });

  it('keeps the near batch where a far variant fails', async () => {
    const models = allTownModels();
    delete models['asset.tree_pine_1_far'];
    const { layer } = townLayer(models);
    layer.setQuality({ ...HIGH, treeLodDistanceM: 40 });
    await layer.settled();
    layer.updateView(new Vector3(0, 10, 0), new Vector3(0, 0, 0));
    expect(named(layer.group, 'props:glb:tree_pine:far')).toEqual([]);
    expect(visibleCount(layer.group, 'props:glb:tree_pine:asset')).toBe(2);
    expect(visibleCount(layer.group, 'props:glb:tree_oak:far')).toBeGreaterThan(0);
  });

  it('gives the far twin the same placements as the near batch', async () => {
    const { layer } = townLayer();
    layer.setQuality({ ...HIGH, treeLodDistanceM: 40 });
    await layer.settled();
    const near = named(layer.group, 'props:glb:tree_pine:asset').find(
      (object): object is InstancedMesh => object instanceof InstancedMesh,
    )!;
    const far = named(layer.group, 'props:glb:tree_pine:far').find(
      (object): object is InstancedMesh => object instanceof InstancedMesh,
    )!;
    expect(far.count).toBe(near.count);
    const a = new Vector3();
    const b = new Vector3();
    const m = new Matrix4();
    near.getMatrixAt(0, m);
    a.setFromMatrixPosition(m);
    far.getMatrixAt(0, m);
    b.setFromMatrixPosition(m);
    // Same ground position (x/z); the box models differ only in their part offsets.
    expect(b.x).toBeCloseTo(a.x);
    expect(b.z).toBeCloseTo(a.z);
  });
});
