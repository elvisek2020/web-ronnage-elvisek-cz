/**
 * M6: a person turns the head to the player who stands close (docs/milestones/M6.md §11). The turn is
 * laid over the animated pose after the mixer: a yaw about the figure's own up axis, shared by the
 * neck and the head, eased, never past `MAX_LOOK_RAD`. Nobody looks over the shoulder: beyond
 * `LOOK_CONE_RAD` the head goes back.
 */
import { MathUtils, Quaternion, Vector3, type Object3D } from 'three';

/** Largest turn of the head (radians). */
export const MAX_LOOK_RAD = MathUtils.degToRad(55);
/** A player farther round than this is not looked at (radians off the chest). */
export const LOOK_CONE_RAD = MathUtils.degToRad(105);
/** How quickly the head follows (1/s). */
const LOOK_RATE = 5;
/** Bones and their share of the turn, parents first. */
const SHARES: readonly (readonly [string, number])[] = [
  ['neck_01', 0.4],
  ['Head', 0.6],
];
const UP = new Vector3(0, 1, 0);

/** Yaw the head should take for a player at `yaw` radians off the chest (null = nobody). Pure. */
export function lookTarget(yaw: number | null): number {
  if (yaw === null || !Number.isFinite(yaw) || Math.abs(yaw) > LOOK_CONE_RAD) return 0;
  return MathUtils.clamp(yaw, -MAX_LOOK_RAD, MAX_LOOK_RAD);
}

interface Turned {
  readonly bone: Object3D;
  readonly share: number;
  readonly base: Quaternion;
  written: Quaternion | null;
}

export class HeadLook {
  private yaw = 0;
  private readonly bones: Turned[] = [];
  private readonly axis = new Vector3();
  private readonly chain = new Quaternion();
  private readonly turn = new Quaternion();

  constructor(private readonly object: Object3D) {
    for (const [name, share] of SHARES) {
      const bone = object.getObjectByName(name);
      if (bone) this.bones.push({ bone, share, base: new Quaternion(), written: null });
    }
  }

  /** Current turn (radians; tests). */
  get current(): number {
    return this.yaw;
  }

  /** After every mixer step: eases towards `yaw` and lays the turn over the fresh pose. */
  follow(yaw: number | null, dtS: number): void {
    const target = lookTarget(yaw);
    this.yaw += (target - this.yaw) * (1 - Math.exp(-LOOK_RATE * Math.max(dtS, 0)));
    if (Math.abs(this.yaw) < 1e-3 && target === 0) this.yaw = 0;
    for (const state of this.bones) {
      const { quaternion } = state.bone;
      // A bone the clip does not move keeps last frame's turn: start again from its own pose.
      if (state.written && quaternion.equals(state.written)) quaternion.copy(state.base);
      else state.base.copy(quaternion);
      state.written = null;
    }
    if (this.yaw === 0) return;
    for (const state of this.bones) {
      this.chain.copy(state.bone.quaternion);
      for (let node = state.bone.parent; node && node !== this.object; node = node.parent) {
        this.chain.premultiply(node.quaternion);
      }
      this.axis.copy(UP).applyQuaternion(this.chain.invert()).normalize();
      this.turn.setFromAxisAngle(this.axis, this.yaw * state.share);
      state.bone.quaternion.multiply(this.turn);
      state.written = (state.written ?? new Quaternion()).copy(state.bone.quaternion);
    }
  }
}
