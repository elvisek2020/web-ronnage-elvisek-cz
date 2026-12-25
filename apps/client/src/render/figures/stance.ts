/**
 * M6: people stand like people. Every standing clip of the animation library is a fighter's stance with
 * the feet apart and bent knees; a baker or a herbalist does not stand like that, and a long skirt
 * would not cover it. After every mixer step the legs go part of the way to the rest pose (straight
 * down) and the body rises by what the legs got longer, so the feet stay on the ground.
 */
import { Quaternion, Vector3, type Object3D } from 'three';
import { FOOT_BONES } from './clips';

/** Share of the way from the clip's leg pose to straight legs. */
export const RELAXED = 0.62;
const LEGS = ['thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r'] as const;
/** How quickly the height follows another clip (1/s). */
const LIFT_RATE = 8;

interface Leg {
  readonly bone: Object3D;
  readonly rest: Quaternion;
  readonly base: Quaternion;
  written: Quaternion | null;
}

export class RelaxedStance {
  private readonly legs: Leg[] = [];
  private readonly feet: Object3D[];
  private readonly baseY: number;
  private lift: number | null = null;
  private readonly point = new Vector3();

  /** Before the first mixer step: the bones still hold the rest pose. */
  constructor(private readonly object: Object3D) {
    this.baseY = object.position.y;
    for (const name of LEGS) {
      const bone = object.getObjectByName(name);
      if (!bone) continue;
      this.legs.push({
        bone,
        rest: bone.quaternion.clone(),
        base: new Quaternion(),
        written: null,
      });
    }
    this.feet = FOOT_BONES.flatMap((name) => object.getObjectByName(name) ?? []);
  }

  /** After every mixer step. `amount` (M6.5) = how much of it: 1 standing, 0 walking, between them the change. */
  apply(dtS: number, amount = 1): void {
    for (const leg of this.legs) {
      const { quaternion } = leg.bone;
      // A clip leaves out a joint that never moves: do not relax the relaxed pose again.
      if (leg.written && quaternion.equals(leg.written)) quaternion.copy(leg.base);
      else leg.base.copy(quaternion);
    }
    const before = this.lowestFoot();
    for (const leg of this.legs) {
      leg.bone.quaternion.slerp(leg.rest, RELAXED * amount);
      leg.written = (leg.written ?? new Quaternion()).copy(leg.bone.quaternion);
    }
    const after = this.lowestFoot();
    if (before === null || after === null) return;
    const wanted = before - after;
    this.lift =
      this.lift === null
        ? wanted
        : this.lift + (wanted - this.lift) * (1 - Math.exp(-LIFT_RATE * Math.max(dtS, 0)));
    this.object.position.y = this.baseY + this.lift;
  }

  /** Lowest foot joint relative to the figure's root; only the chain of the feet is updated. */
  private lowestFoot(): number | null {
    let lowest: number | null = null;
    for (const foot of this.feet) {
      this.point.set(0, 0, 0);
      for (let node: Object3D | null = foot; node && node !== this.object; node = node.parent) {
        this.point.multiply(node.scale).applyQuaternion(node.quaternion).add(node.position);
      }
      lowest = lowest === null ? this.point.y : Math.min(lowest, this.point.y);
    }
    return lowest;
  }
}
