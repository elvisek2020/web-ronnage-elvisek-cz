/**
 * M6.5: the skeleton of a body for people drawn as one mesh. Every part of a person (clothes, head, hair, beard)
 * is stored in the same rest pose, so one list of joints with one set of inverse bind matrices serves them all:
 * joining parts is copying vertices, and a figure keeps one bone texture instead of one per part.
 */
import { Bone, type BufferGeometry, type Group, Matrix4, Mesh, SkinnedMesh } from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import type { LoadedModel } from '../../assets/asset-registry';
import { addEyeJoints } from './eye-joints';

/** Parts bound this far apart (matrix elements, metres) still count as one rest pose. */
const SAME_POSE = 1e-3;

export interface BodyRig {
  /** Names of all joints, always in this order. */
  readonly joints: readonly string[];
  /** Joint -> its matrix in the rest pose, relative to the root of the body. */
  readonly rest: ReadonlyMap<string, Matrix4>;
  /** Inverse bind matrices, shared by every figure: never change them. */
  readonly inverses: Matrix4[];
  /** A new skeleton without any mesh; `bones` in the order of `joints`. */
  build(): { object: Group; bones: Bone[] };
}

/** Skinned geometry of one part as it is stored. */
export interface BoundPart {
  readonly geometry: BufferGeometry;
  readonly joints: readonly string[];
  readonly inverses: readonly Matrix4[];
  readonly bindMatrix?: Matrix4;
}

function bonesOf(root: Group): Bone[] {
  const bones = new Map<string, Bone>();
  root.traverse((node) => {
    if (node instanceof Bone && !bones.has(node.name)) bones.set(node.name, node as Bone);
  });
  return [...bones.values()];
}

const rigs = new WeakMap<LoadedModel, BodyRig>();

/** The rig of a loaded body (worked out once; the template stays as it came from the file). */
export function bodyRig(body: LoadedModel): BodyRig {
  let rig = rigs.get(body);
  if (!rig) rigs.set(body, (rig = createRig(body.scene)));
  return rig;
}

function createRig(scene: Group): BodyRig {
  const bare = cloneSkeleton(scene) as Group;
  const meshes: Mesh[] = [];
  bare.traverse((node) => {
    if (node instanceof Mesh) meshes.push(node as Mesh);
  });
  bare.updateMatrixWorld(true);
  addEyeJoints(bare, meshes);
  for (const mesh of meshes) mesh.removeFromParent();
  bare.updateMatrixWorld(true);
  const toRoot = bare.matrixWorld.clone().invert();
  const rest = new Map(
    bonesOf(bare).map((bone) => [bone.name, toRoot.clone().multiply(bone.matrixWorld)]),
  );
  return {
    joints: [...rest.keys()],
    rest,
    inverses: [...rest.values()].map((matrix) => matrix.clone().invert()),
    build() {
      const object = cloneSkeleton(bare) as Group;
      return { object, bones: bonesOf(object) };
    },
  };
}

/** The joints a part really hangs on. */
function usedJoints({ skinIndex, skinWeight }: BufferGeometry['attributes']): Set<number> {
  const used = new Set<number>();
  if (!skinIndex || !skinWeight) return used;
  for (let i = 0; i < skinIndex.count; i += 1) {
    for (let k = 0; k < 4; k += 1) {
      if (skinWeight.getComponent(i, k) > 0) used.add(skinIndex.getComponent(i, k));
    }
  }
  return used;
}

/**
 * Stored vertex -> metres of the rest pose. Throws when the body lacks a joint or the joints disagree: such a part
 * was bound in another pose and cannot share the skeleton.
 */
export function restMatrix(part: BoundPart, rig: BodyRig): Matrix4 {
  let first: Matrix4 | null = null;
  for (const joint of usedJoints(part.geometry.attributes)) {
    const name = part.joints[joint] ?? '';
    const rest = rig.rest.get(name);
    if (!rest) throw new Error(`the body has no joint ${name}`);
    const matrix = rest.clone().multiply(part.inverses[joint]!);
    if (part.bindMatrix) matrix.multiply(part.bindMatrix);
    if (!first) first = matrix;
    else if (
      matrix.elements.some((value, i) => Math.abs(value - first!.elements[i]!) > SAME_POSE)
    ) {
      throw new Error(`joint ${name} is bound in another pose`);
    }
  }
  return first ?? new Matrix4();
}

/** The skinned meshes of a model, as they are bound. */
export function skinnedMeshesOf(model: LoadedModel): SkinnedMesh[] {
  const meshes: SkinnedMesh[] = [];
  model.scene.traverse((node) => {
    if (node instanceof SkinnedMesh) meshes.push(node as SkinnedMesh);
  });
  return meshes;
}
