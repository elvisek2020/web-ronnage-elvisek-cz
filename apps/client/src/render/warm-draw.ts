/**
 * The first picture of a thing costs more than its shader (docs/modules/client-render-world.md „Bez zaseknutí“): its buffers go to the card and the card
 * finishes the program for just this way of drawing. Effects of a fight and other things that hide until they are needed are therefore drawn once
 * while the loading screen or the veil of a trip still covers the world. Whoever makes such a thing says so here; the renderer does the rest.
 */
import type { InstancedBufferGeometry, Mesh, Object3D, Points, Scene } from 'three';

const things = new Set<Mesh | Points>();

/** `thing` will be drawn once behind every cover, whatever it shows then. */
export function drawOnceCovered<T extends Mesh | Points>(thing: T): T {
  things.add(thing);
  return thing;
}

function isIn(scene: Scene, thing: Object3D): boolean {
  let root: Object3D = thing;
  while (root.parent) root = root.parent;
  return root === scene;
}

/** One covered picture with all of them on it; afterwards everything is as it was. */
export function drawCovered(scene: Scene, draw: () => void): void {
  const undo: (() => void)[] = [];
  for (const thing of things) {
    // Gone for good, or not in the world yet: its owner took it out.
    if (!isIn(scene, thing)) continue;
    for (let node: Object3D | null = thing; node; node = node.parent) {
      if (node.visible) continue;
      const hidden = node;
      hidden.visible = true;
      undo.push(() => (hidden.visible = false));
    }
    const { frustumCulled } = thing;
    thing.frustumCulled = false;
    undo.push(() => (thing.frustumCulled = frustumCulled));
    const geometry = thing.geometry as InstancedBufferGeometry;
    // three leaves out what has no instance.
    if (geometry.isInstancedBufferGeometry && geometry.instanceCount === 0) {
      geometry.instanceCount = 1;
      undo.push(() => (geometry.instanceCount = 0));
    }
  }
  try {
    draw();
  } finally {
    for (const back of undo.reverse()) back();
  }
}
