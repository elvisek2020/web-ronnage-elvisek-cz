import type { MeshLambertMaterial } from 'three';
import { Box3, InstancedMesh, Matrix4, Mesh, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { tinyScene } from '../scene-fixture';
import {
  ALL_WORLD_TEXTURES,
  allWorldModels,
  boxModel,
  fakeRegistry,
  fakeWorldVisuals,
} from './fake-assets';
import { createPropLayer } from './prop-layer';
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
      (child): child is Mesh => child instanceof Mesh && !(child instanceof InstancedMesh),
    );
    expect(merged.map((mesh) => mesh.name).sort()).toEqual([
      'props:glb:house:base',
      'props:glb:house:roof',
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
    const roof = layer.group.getObjectByName('props:glb:house:roof') as Mesh;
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
