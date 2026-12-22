/**
 * M4.8 seated pose (docs/milestones/M4.8.md §7.6, ADR 0025 §12): the shipped animation sets have no
 * ground-sitting clip, so a seated player plays `idle` and this module bends the shared humanoid
 * skeleton on top of it (thighs forward, knees bent, spine leaning) and lowers the model root; the
 * procedural figure is lowered and squashed instead (`CharacterModel.setSit`). The weight blends
 * linearly between standing (0) and seated (1) over `blend_s`.
 *
 * Rotations are about the character's left-right axis (+X of the model, which faces +Z), converted
 * into each bone's local frame from the chain of local quaternions up to the model root, so the
 * result does not depend on how the skeleton's bones are oriented (Blender exports rotate the
 * armature by -90° about X). Missing bones are skipped (then only the root drop shows).
 *
 * The leg bones (thighs, calves) first blend from the animated pose towards their rest pose (the
 * glTF node transforms, legs hanging straight down) by the same weight, and only then get the
 * offset: the idle clips stand with one foot forward and one back, and an offset on top of that
 * stance would lift one leg into the air and push the other foot into the ground (browser check,
 * M4.8). The spine keeps its animated pose (breathing) under the lean.
 */
import type { FigureRules, SitPose } from '@ronnage/content-schema';
import { MathUtils, Quaternion, Vector3, type Object3D } from 'three';

/** Client default when the bundle has no `rules.sit_pose` (= content/visuals/characters.yaml). */
export const DEFAULT_SIT_POSE: SitPose = {
  drop_m: 0.7,
  thigh_pitch_deg: 85,
  knee_bend_deg: 15,
  spine_lean_deg: -8,
  blend_s: 0.3,
};

/** The seated pose of the figure rules (content), else the default. */
export function sitPoseOf(rules: Pick<FigureRules, 'sit_pose'> | null | undefined): SitPose {
  return rules?.sit_pose ?? DEFAULT_SIT_POSE;
}

/**
 * Next blend weight (0 = standing, 1 = seated): moves linearly towards the target by
 * `dtS / blendS`; `blendS` 0 jumps at once. Non-finite input keeps the weight in 0..1.
 */
export function sitBlend(
  prevWeight: number,
  sitting: boolean,
  dtS: number,
  blendS: number,
): number {
  const prev = Number.isFinite(prevWeight) ? Math.min(Math.max(prevWeight, 0), 1) : 0;
  const target = sitting ? 1 : 0;
  if (!(blendS > 0)) return target;
  const step = Number.isFinite(dtS) ? Math.max(dtS, 0) / blendS : 0;
  return prev < target ? Math.min(target, prev + step) : Math.max(target, prev - step);
}

/** Bones whose animated pose is replaced by the rest pose while seated (see the header). */
const REST_POSED_BONES: ReadonlySet<string> = new Set(['thigh_l', 'thigh_r', 'calf_l', 'calf_r']);

/** Bones bent by the pose and the signed angle (deg, about the model's +X axis) at weight 1. */
export function sitBoneAngles(pose: SitPose): ReadonlyArray<readonly [string, number]> {
  return [
    // A thigh hanging down points forward (+Z) after a negative rotation about +X.
    ['thigh_l', -pose.thigh_pitch_deg],
    ['thigh_r', -pose.thigh_pitch_deg],
    // The knee bends the foot backwards / down: positive about +X.
    ['calf_l', pose.knee_bend_deg],
    ['calf_r', pose.knee_bend_deg],
    // An upright spine leans forward with a positive rotation about +X.
    ['spine_01', pose.spine_lean_deg],
  ];
}

const MODEL_X = new Vector3(1, 0, 0);

interface BoneState {
  readonly bone: Object3D;
  readonly degrees: number;
  /** The animated pose under the offset (restored when the mixer did not write the bone). */
  readonly base: Quaternion;
  /** Rest pose (legs only, captured before the first mixer update), null = keep the animation. */
  readonly rest: Quaternion | null;
  /** What was written last frame; null = nothing applied. */
  written: Quaternion | null;
}

/**
 * Applies the seated pose to an assembled GLB character (`object` = model root, feet at y = 0).
 * Construct it before the first mixer update (the bones still hold their rest pose); call
 * `apply(weight)` every frame after the mixer update. Idempotent per frame: a bone the mixer
 * did not write since the last call (reduced animation rate, or not animated by the clip) gets its
 * previous animated pose back before the new offset, so offsets never accumulate.
 */
export class SitPoseApplier {
  private readonly bones: BoneState[] = [];
  private readonly baseY: number;
  private readonly axis = new Vector3();
  private readonly chain = new Quaternion();
  private readonly offset = new Quaternion();

  constructor(
    private readonly object: Object3D,
    private readonly pose: SitPose,
  ) {
    this.baseY = object.position.y;
    for (const [name, degrees] of sitBoneAngles(pose)) {
      const bone = object.getObjectByName(name);
      if (bone && bone !== object) {
        const rest = REST_POSED_BONES.has(name) ? bone.quaternion.clone() : null;
        this.bones.push({ bone, degrees, base: new Quaternion(), rest, written: null });
      }
    }
  }

  /** Number of bones found (tests, debug). */
  get boneCount(): number {
    return this.bones.length;
  }

  apply(weight: number): void {
    const w = Number.isFinite(weight) ? Math.min(Math.max(weight, 0), 1) : 0;
    this.object.position.y = this.baseY - this.pose.drop_m * w;
    // First the animated pose of every bone (the axis uses the unmodified chain).
    for (const state of this.bones) {
      const current = state.bone.quaternion;
      if (state.written === null || !current.equals(state.written)) state.base.copy(current);
      else current.copy(state.base);
    }
    for (const state of this.bones) {
      if (w === 0 || state.degrees === 0) {
        state.written = null;
        continue;
      }
      // Legs: towards the rest pose first (both thighs hang straight down before the pitch).
      if (state.rest) state.bone.quaternion.slerp(state.rest, w);
      // The axis comes from the current chain (parents already bent, own blended pose), so the
      // offset is always about the model's left-right axis.
      this.chainOf(state.bone);
      this.axis.copy(MODEL_X).applyQuaternion(this.chain.invert()).normalize();
      this.offset.setFromAxisAngle(this.axis, MathUtils.degToRad(state.degrees * w));
      state.bone.quaternion.multiply(this.offset);
      state.written = (state.written ?? new Quaternion()).copy(state.bone.quaternion);
    }
  }

  /** Back to the plain animated pose and the root height (model swap, dispose). */
  reset(): void {
    this.apply(0);
  }

  /** `this.chain` = rotation of `bone` relative to the model root (product of local rotations). */
  private chainOf(bone: Object3D): void {
    this.chain.copy(bone.quaternion);
    let node = bone.parent;
    // The bone's own offset is not applied yet; parents may already be bent (see `apply`).
    while (node && node !== this.object) {
      this.chain.premultiply(node.quaternion);
      node = node.parent;
    }
  }
}
