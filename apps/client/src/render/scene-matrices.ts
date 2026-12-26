/**
 * Where everything stands, once a picture, without what nobody sees (docs/modules/client-render-world.md „Baterie“). three computes the matrices of
 * all three thousand objects of the world for every picture, and a good part of them hides: signposts of the whole zone, townsfolk indoors,
 * the plates of people far away. Such a thing sleeps here until it shows itself; then all of it is computed, in time for that picture.
 */
import { Object3D, type Scene } from 'three';

/** Takes the place of what three does with the matrices of `scene`. */
export function skipHiddenMatrices(scene: Scene): void {
  scene.updateMatrixWorld = (force = false) => {
    update(scene, force);
  };
}

function update(node: Object3D, forced: boolean): void {
  if (!node.visible) {
    // Said to three as well: once it shows, everything below it is computed again.
    node.matrixWorldNeedsUpdate = true;
    return;
  }
  // Skinned meshes, cameras and the like do more than this.
  if (node.updateMatrixWorld !== Object3D.prototype.updateMatrixWorld && node.parent) {
    node.updateMatrixWorld(forced);
    return;
  }
  if (node.matrixAutoUpdate) node.updateMatrix();
  const changed = forced || node.matrixWorldNeedsUpdate;
  if (changed) {
    if (node.matrixWorldAutoUpdate) {
      if (node.parent) node.matrixWorld.multiplyMatrices(node.parent.matrixWorld, node.matrix);
      else node.matrixWorld.copy(node.matrix);
    }
    node.matrixWorldNeedsUpdate = false;
  }
  for (const child of node.children) update(child, changed);
}

/** Before a picture reads `matrixWorld` of something that may have been hidden until now. */
export function wakeMatrix(object: Object3D): void {
  const sleeping: Object3D[] = [];
  for (let node: Object3D | null = object; node; node = node.parent)
    if (node.matrixWorldNeedsUpdate) sleeping.push(node);
  if (sleeping.length === 0) return;
  object.updateWorldMatrix(true, false);
  // The rest of what hangs on them is still old.
  for (const node of sleeping) node.matrixWorldNeedsUpdate = true;
}

/** Nothing of it moves any more: computed now, afterwards only when whatever it hangs on moves. */
export function standStill(root: Object3D): void {
  root.traverse((node) => {
    node.updateMatrix();
    node.matrixAutoUpdate = false;
    node.matrixWorldNeedsUpdate = true;
  });
}
