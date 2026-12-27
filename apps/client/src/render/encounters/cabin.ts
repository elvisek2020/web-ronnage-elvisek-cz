/**
 * P3 (docs/milestones/T2.md §7.4, 4): the cabin of the Bludice half in the sand, with somebody asleep under it. Only for whoever has a reason to knock. It is his very
 * house: while the fight begins it shakes, comes up and stands on his back, and from then on he carries it himself (`figures/tenant-figure.ts`).
 */
import { Mesh } from 'three';
import { CABIN_RISES_MS } from '../../encounters/fight-kind';
import { registerNightLight } from '../atmosphere';
import { risen, RISES_S } from '../figures/tenant-figure';
import { roofGeometry, roofMaterial } from '../figures/roofs';

/** The scale of `mob.landlord_at_home`. */
const SCALE = 3.4;
/** So deep it lies (m), how it leans (radians), and how far it stands back from the middle: the ground there is open. */
const LIES = { downM: 2.45, ahead: -0.13, side: 0.19, backM: 1.4 } as const;
const SHAKE = { rad: 0.035, m: 0.05 } as const;
/** Of what shows over the sand (m). */
export const CABIN_TOP_M = 2.3;

export interface CabinPose {
  readonly y: number;
  readonly z: number;
  readonly ahead: number;
  readonly side: number;
}

/** `fightInMs` = until he fights, null = nobody has knocked. Null = it is his now. Pure. */
export function cabinPose(
  fightInMs: number | null,
  nowMs: number,
  calm: boolean,
): CabinPose | null {
  if (fightInMs !== null && fightInMs <= CABIN_RISES_MS - RISES_S * 1000) return null;
  const up = fightInMs === null ? 0 : risen((CABIN_RISES_MS - fightInMs) / 1000);
  const lies = 1 - up;
  const shakes = fightInMs === null || calm ? 0 : 0.35 + 0.65 * lies;
  const [a, b] = [Math.sin(nowMs / 31), Math.sin(nowMs / 23 + 1)];
  return {
    y: -LIES.downM * lies + SHAKE.m * shakes * Math.abs(b),
    z: -LIES.backM * lies,
    ahead: LIES.ahead * lies + SHAKE.rad * shakes * a,
    side: LIES.side * lies + SHAKE.rad * shakes * b,
  };
}

export class CabinInSand {
  readonly mesh = new Mesh(roofGeometry('ship_cabin', false), roofMaterial());
  private darken: (() => void) | null = null;
  private groundM = 0;

  constructor(
    private readonly x: number,
    private readonly z: number,
  ) {
    this.mesh.name = 'encounters:cabin';
    this.mesh.scale.setScalar(SCALE);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  place(groundM: number): void {
    this.groundM = groundM;
    this.shine(false);
  }

  update(shown: boolean, fightInMs: number | null, nowMs: number, calm: boolean): void {
    const pose = shown ? cabinPose(fightInMs, nowMs, calm) : null;
    this.mesh.visible = pose !== null;
    this.shine(pose !== null);
    if (!pose) return;
    this.mesh.position.set(this.x, this.groundM + pose.y, this.z + pose.z);
    this.mesh.rotation.set(pose.ahead, 0, pose.side);
  }

  dispose(): void {
    this.shine(false);
    // Geometry and material belong to every house of its kind.
    this.mesh.removeFromParent();
  }

  private shine(on: boolean): void {
    if (on === (this.darken !== null)) return;
    this.darken?.();
    this.darken = on
      ? registerNightLight(this.x, this.groundM + 0.8, this.z + 0.6, '#ffb04a', 6)
      : null;
  }
}
