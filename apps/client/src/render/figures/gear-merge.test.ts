import { BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, Texture } from 'three';
import { describe, expect, it } from 'vitest';
import type { LoadedModel } from '../assets/asset-registry';
import { mergedGear } from './gear-merge';

function gear(materials: MeshLambertMaterial[]): LoadedModel {
  const scene = new Group();
  const holder = new Group();
  holder.scale.setScalar(2);
  scene.add(holder);
  materials.forEach((material, i) => {
    const mesh = new Mesh(new BoxGeometry(0.1, 0.1, 0.1), material);
    mesh.position.y = i * 0.2;
    mesh.userData.role = 'gear';
    holder.add(mesh);
  });
  return { assetId: 'asset.weapon_cudgel', scene, animations: [] };
}

describe('mergedGear', () => {
  it('merges flat-coloured primitives into one vertex-coloured mesh (cached)', () => {
    const model = gear([
      new MeshLambertMaterial({ color: 0xff0000 }),
      new MeshLambertMaterial({ color: 0x0000ff }),
    ]);
    const merged = mergedGear(model);
    expect(mergedGear(model)).toBe(merged);
    const meshes = merged.scene.children as Mesh[];
    expect(meshes).toHaveLength(1);
    const mesh = meshes[0]!;
    expect(mesh.userData.role).toBe('gear');
    expect((mesh.material as MeshLambertMaterial).vertexColors).toBe(true);
    const geometry = mesh.geometry;
    // Two boxes (36 vertices each, non-indexed), transformed by the holder scale.
    expect(geometry.getAttribute('position').count).toBe(72);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox?.max.y).toBeCloseTo((0.2 + 0.05) * 2);
    const color = geometry.getAttribute('color');
    expect([color.getX(0), color.getZ(0)]).toEqual([1, 0]);
    expect([color.getX(71), color.getZ(71)]).toEqual([0, 1]);
  });

  it('keeps textured or single-mesh gear as it is', () => {
    const textured = gear([
      new MeshLambertMaterial({ map: new Texture() }),
      new MeshLambertMaterial({ color: 0xffffff }),
    ]);
    expect(mergedGear(textured)).toBe(textured);
    const single = gear([new MeshLambertMaterial()]);
    expect(mergedGear(single)).toBe(single);
    const basic: LoadedModel = {
      assetId: 'x',
      scene: new Group().add(new Mesh(new BoxGeometry(), new MeshBasicMaterial())),
      animations: [],
    };
    expect(mergedGear(basic)).toBe(basic);
  });
});
