/**
 * The loose parts of a procedural creature (`creatures.ts`) as one skinned mesh per material: on `low` a crab of Dvorek was nine draw calls for a few boxes. Every
 * leg hangs on its pivot as before (`poseLegs` turns the pivots, they are the bones), the materials stay its own, so it flashes and fades as it did.
 */
import {
  type Bone,
  type BufferGeometry,
  Matrix4,
  Mesh,
  type MeshLambertMaterial,
  Skeleton,
  SkinnedMesh,
  Sphere,
  Uint8BufferAttribute,
  Float32BufferAttribute,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Creature, CreatureModel } from '../creatures';

const built = new Map<string, BufferGeometry>();

/** Changes `creature.body` in place, before it is part of a scene; returns what to call when it is gone. */
export function joinCreature(creature: Creature, model: CreatureModel): () => void {
  const { body, legs, materials } = creature;
  body.updateMatrixWorld(true);
  const toBody = new Matrix4().copy(body.matrixWorld).invert();
  // Skinning asks a bone for `matrixWorld` alone, which every group has.
  const bones = [body, ...legs.map(({ pivot }) => pivot)] as unknown as Bone[];
  const skeleton = new Skeleton(
    bones,
    bones.map((bone) => new Matrix4().multiplyMatrices(toBody, bone.matrixWorld).invert()),
  );
  const parts: Mesh[] = [];
  body.traverse((node) => {
    if (node instanceof Mesh) parts.push(node as Mesh);
  });
  const joined = materials.flatMap((material, i) => {
    const own = parts.filter((part) => part.material === material);
    if (own.length === 0) return [];
    const key = `${model}:${i}`;
    const geometry = built.get(key) ?? geometryOf(own, bones, toBody);
    if (!geometry) return [];
    built.set(key, geometry);
    const mesh = new SkinnedMesh<BufferGeometry, MeshLambertMaterial>(geometry, material);
    mesh.castShadow = own[0]!.castShadow;
    mesh.receiveShadow = own[0]!.receiveShadow;
    mesh.bind(skeleton, new Matrix4());
    // Generous, for every step of the legs; three would take the pose of the first picture.
    const { height, radius } = creature;
    mesh.boundingSphere = new Sphere(new Vector3(0, height / 2, 0), Math.max(height, radius * 2));
    return [{ mesh, own }];
  });
  for (const { mesh, own } of joined) {
    for (const part of own) part.removeFromParent();
    body.add(mesh);
  }
  return () => skeleton.dispose();
}

/** In metres of the body, every part bound to the one bone it hangs on. Shared by all of that model, never disposed of. */
function geometryOf(
  parts: readonly Mesh[],
  bones: readonly unknown[],
  toBody: Matrix4,
): BufferGeometry | null {
  const placed = parts.map((part) => {
    const copy = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    copy.applyMatrix4(new Matrix4().multiplyMatrices(toBody, part.matrixWorld));
    copy.deleteAttribute('uv');
    const { count } = copy.getAttribute('position');
    const bone = Math.max(0, bones.indexOf(part.parent));
    const ofFour = (value: number) =>
      Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? value : 0));
    copy.setAttribute('skinIndex', new Uint8BufferAttribute(ofFour(bone), 4));
    copy.setAttribute('skinWeight', new Float32BufferAttribute(ofFour(1), 4));
    return copy;
  });
  return mergeGeometries(placed);
}
