/**
 * The joints of eyes and lids (`eyes.ts`): two in the middle of each ball, added to the head of a body in its rest pose.
 */
import { Bone, Matrix4, type Mesh, type Object3D, Vector3 } from 'three';

export const EYE_JOINTS = ['eye_l', 'eye_r'] as const;
export const LID_JOINTS = ['lid_l', 'lid_r'] as const;

export interface Ball {
  readonly at: Vector3;
  readonly radius: number;
}

/** Middle and size of both balls from the vertices of the eyes (left = +x). */
export function ballsOf(
  position: { count: number },
  point: (i: number, to: Vector3) => Vector3,
): Ball[] {
  const at = new Vector3();
  return [1, -1].map((side) => {
    const [low, high] = [new Vector3(1e9, 1e9, 1e9), new Vector3(-1e9, -1e9, -1e9)];
    for (let i = 0; i < position.count; i += 1) {
      if (point(i, at).x * side <= 0) continue;
      low.min(at);
      high.max(at);
    }
    return { at: low.clone().add(high).multiplyScalar(0.5), radius: (high.y - low.y) / 2 };
  });
}

const isEyes = (mesh: Object3D): boolean => mesh.userData.role === 'eyes';

/** Adds the four joints to the head of a skeleton in its rest pose; nothing without eyes. */
export function addEyeJoints(root: Object3D, meshes: readonly Mesh[]): void {
  const eyes = meshes.find(isEyes);
  const head = root.getObjectByName('Head');
  if (!eyes || !head) return;
  const { position } = eyes.geometry.attributes;
  const toHead = head.matrixWorld.clone().invert();
  const toRoot = root.matrixWorld.clone().invert();
  const balls = ballsOf(position!, (i, to) =>
    eyes.getVertexPosition(i, to).applyMatrix4(eyes.matrixWorld).applyMatrix4(toRoot),
  );
  balls.forEach(({ at }, side) => {
    for (const name of [EYE_JOINTS[side]!, LID_JOINTS[side]!]) {
      const bone = new Bone();
      bone.name = name;
      // Turned like the figure, not like the head: x to its left, y up, z ahead.
      toHead
        .clone()
        .multiply(root.matrixWorld)
        .multiply(new Matrix4().setPosition(at))
        .decompose(bone.position, bone.quaternion, bone.scale);
      head.add(bone);
    }
  });
}
