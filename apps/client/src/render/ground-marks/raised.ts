/**
 * V1 (docs/milestones/V1.md §7): a crust is a slab one stands **on**. How much higher than the ground a figure is drawn there, for whoever draws one
 * (`render/players.ts`, `render/mobs.ts`): else the slab would hide its feet, its ring and that of the target. Only the picture knows of it. The layer says it for
 * its scene while crusts lie there; without them nobody says anything and nobody stands higher.
 */
import type { Scene } from 'three';

type RaisedAt = (x: number, z: number) => number;

const raised = new WeakMap<Scene, RaisedAt>();

export function setRaised(scene: Scene, at: RaisedAt | null): void {
  if (at) raised.set(scene, at);
  else raised.delete(scene);
}

/** Metres over the ground, 0 = on it. */
export const raisedAt = (scene: Scene, x: number, z: number): number =>
  raised.get(scene)?.(x, z) ?? 0;
