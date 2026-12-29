/**
 * D2 (docs/modules/client-companions.md): the pebble of the companion. He is no entity of the state, so nobody who tells of blows knows him: whoever draws the
 * effects of a scene says here how a thing flies, and the layer of the companion throws it. Without effects (no looks in the content) nothing flies. K1: a bun and a loaf
 * fly the same way, to his friend.
 */
import type { Scene } from 'three';
import type { Body } from './fx-stage';

export type Thrown = 'pebble' | 'bun' | 'loaf';

/** From a body to an entity that is drawn; how long it is on the way (s), 0 = nothing flies. */
type Throw = (from: Body, entityId: number, what: Thrown) => number;

const throwers = new WeakMap<Scene, Throw>();

export function setThrow(scene: Scene, thrower: Throw | null): void {
  if (thrower) throwers.set(scene, thrower);
  else throwers.delete(scene);
}

export const throwThing = (scene: Scene, from: Body, entityId: number, what: Thrown): number =>
  throwers.get(scene)?.(from, entityId, what) ?? 0;
