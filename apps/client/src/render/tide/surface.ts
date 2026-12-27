/**
 * P1: how high the sea stands over the shoals now, for whoever floats on it and is no part of this layer (`render/loot.ts`, `render/players.ts`). The
 * layer says it for its scene and takes it back; without a tide nobody says anything and nothing floats.
 */
import type { Scene } from 'three';
import { LOOK } from './sheet-material';

export type SeaLevelAt = (x: number, z: number) => number | null;

const seas = new WeakMap<Scene, { readonly levelAt: SeaLevelAt; readonly wadeM: number }>();

export function setSea(scene: Scene, levelAt: SeaLevelAt | null, wadeM = 0): void {
  if (levelAt) seas.set(scene, { levelAt, wadeM });
  else seas.delete(scene);
}

/** P2: whether the sea covers the place now, by the rule of the server (`isUnderWater`); true where nobody knows of a sea (a picture without one). */
export function isCovered(scene: Scene, x: number, z: number, groundM: number): boolean {
  const sea = seas.get(scene);
  return !sea || (sea.levelAt(x, z) ?? -Infinity) - groundM >= sea.wadeM;
}

/**
 * A mark on the ground is drawn after the sheet of water (2, and 2.4 the water of a fight), which writes no depth, and like on dry land before the
 * places of a fight (`ground-marks`, from 2.5): at one order the distance would decide, and that changes from frame to frame.
 */
const OVER_WATER = 2.45;

/** `renderOrder` of a mark on the ground: `dry` on dry land, over the water where it covers the ground now. Asked every frame, for the water rises. */
export const markOrderAt = (
  scene: Scene,
  { x, z }: { readonly x: number; readonly z: number },
  groundM: number,
  dry: number,
): number => (floatAt(scene, x, z, groundM) === null ? dry : OVER_WATER);

/** Height of the drawn water over the ground there (m); null = no water stands on it now. */
export function floatAt(scene: Scene, x: number, z: number, groundM: number): number | null {
  const level = seas.get(scene)?.levelAt(x, z) ?? null;
  if (level === null || level <= groundM) return null;
  // The sheet lies a little over the sand, or the grain of the terrain would cut through it.
  return Math.max(level, groundM + LOOK.liftM);
}
