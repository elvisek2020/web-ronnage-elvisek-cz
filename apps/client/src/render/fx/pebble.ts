/**
 * D2 (docs/modules/client-companions.md): the pebble of the companion. He is no entity of the state, so nobody who tells of blows knows him: whoever draws the
 * effects of a scene says here how a pebble flies, and the layer of the companion throws it. Without effects (no looks in the content) nothing flies.
 */
import type { Scene } from 'three';
import type { Body } from './fx-stage';

/** From a body to an entity that is drawn. */
type Throw = (from: Body, entityId: number) => void;

const throwers = new WeakMap<Scene, Throw>();

export function setPebbleThrow(scene: Scene, thrower: Throw | null): void {
  if (thrower) throwers.set(scene, thrower);
  else throwers.delete(scene);
}

export const throwPebble = (scene: Scene, from: Body, entityId: number): void =>
  throwers.get(scene)?.(from, entityId);
