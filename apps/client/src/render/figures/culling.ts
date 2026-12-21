/**
 * Frustum culling of animated figures (M4.3 §7.6). three.js culls a SkinnedMesh by a bounding
 * sphere computed lazily from the pose at that moment; for re-bound character parts that pose may
 * be stale (wrong bones' world matrices before the first frame), so the figure could vanish. A
 * figure therefore gets one fixed, generous sphere per skinned mesh, defined in the figure's own
 * space (feet at y = 0) and converted into each mesh's local space: big enough for every clip
 * (attack lunge, lying dead), small enough that figures off screen are skipped in the main and the
 * shadow pass.
 */
import { Matrix4, type Object3D, SkinnedMesh, Sphere, Vector3 } from 'three';

/** Fixed culling sphere of a character in its own space (m): centre height and radius. */
export const CHARACTER_CULL_CENTER_Y = 0.9;
export const CHARACTER_CULL_RADIUS = 2.1;

/**
 * Sets the bounding sphere of every skinned mesh under `frame` to the sphere `(0, centerY, 0)` /
 * `radius` given in `frame`'s local space. Returns the number of meshes updated.
 */
export function setCullingSphere(frame: Object3D, centerY: number, radius: number): number {
  frame.updateMatrixWorld(true);
  const toFrame = new Matrix4().copy(frame.matrixWorld).invert();
  const relative = new Matrix4();
  const toMesh = new Matrix4();
  let count = 0;
  frame.traverse((node) => {
    if (!(node instanceof SkinnedMesh)) return;
    relative.multiplyMatrices(toFrame, node.matrixWorld);
    toMesh.copy(relative).invert();
    const scale = relative.getMaxScaleOnAxis();
    const center = new Vector3(0, centerY, 0).applyMatrix4(toMesh);
    node.boundingSphere = new Sphere(center, radius / (scale > 0 ? scale : 1));
    node.frustumCulled = true;
    count += 1;
  });
  return count;
}
