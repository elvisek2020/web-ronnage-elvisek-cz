import {
  AnimationClip,
  Bone,
  Group,
  QuaternionKeyframeTrack,
  Quaternion,
  Vector3,
  VectorKeyframeTrack,
} from 'three';
import { describe, expect, it } from 'vitest';
import {
  adaptClip,
  clipForBody,
  groundingOffset,
  HIP_BONE,
  liftHip,
  lowestFootAtStart,
  MAX_GROUNDING_M,
  nodeNamesOf,
} from './clips';

/**
 * root → pelvis → knee → ball_l/ball_r. Like the real armature the root may be turned −90° about
 * X (Z-up skeleton in a Y-up scene): then the local "up" of the hip track is +Z.
 */
function legRig(hip: number, shin: number, zUp = false): Group {
  const scene = new Group();
  const root = new Bone();
  root.name = 'root';
  const pelvis = new Bone();
  pelvis.name = HIP_BONE;
  const knee = new Bone();
  knee.name = 'knee';
  const up = zUp ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0);
  if (zUp) root.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
  pelvis.position.copy(up).multiplyScalar(hip);
  knee.position.copy(up).multiplyScalar(-hip / 2);
  for (const name of ['ball_l', 'ball_r']) {
    const foot = new Bone();
    foot.name = name;
    foot.position.copy(up).multiplyScalar(-shin);
    knee.add(foot);
  }
  scene.add(root);
  root.add(pelvis);
  pelvis.add(knee);
  scene.updateMatrixWorld(true);
  return scene;
}

/** A crouch: hip down by `drop` (local up axis), the knee bent by `bendRad`. */
function crouchClip(hip: number, drop: number, bendRad: number, zUp = false): AnimationClip {
  const up = zUp ? [0, 0, 1] : [0, 1, 0];
  const hipAt = up.map((v) => v * (hip - drop));
  const bend = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), bendRad).toArray();
  return new AnimationClip('Crouch', 1, [
    new VectorKeyframeTrack(`${HIP_BONE}.position`, [0, 1], [...hipAt, ...hipAt]),
    new QuaternionKeyframeTrack('knee.quaternion', [0, 1], [...bend, ...bend]),
  ]);
}

describe('foot grounding (M4.3.1 §6.5)', () => {
  it('measures the lowest foot at the first frame and restores the pose', () => {
    const rig = legRig(1, 0.45);
    expect(lowestFootAtStart(rig, new AnimationClip('Empty', 1, []))).toBeCloseTo(0.05);
    const pelvis = rig.getObjectByName(HIP_BONE)!;
    expect(lowestFootAtStart(rig, crouchClip(1, 0.1, 0))).toBeCloseTo(-0.05);
    expect(pelvis.position.y).toBe(1);
    expect(lowestFootAtStart(new Group(), crouchClip(1, 0.1, 0))).toBeNull();
  });

  it('puts the body foot where the mannequin foot is (Y-up and Z-up armatures)', () => {
    for (const zUp of [false, true]) {
      // Same hip height ratio as the mannequin, but a longer thigh and a shorter shin.
      const mannequin = legRig(0.9, 0.4, zUp);
      const body = legRig(0.95, 0.38, zUp);
      const clip = crouchClip(0.9, 0.05, 0.4, zUp);
      const reference = adaptClip(clip, nodeNamesOf(mannequin), 1);
      const scaled = adaptClip(clip, nodeNamesOf(body), 0.95 / 0.9);
      const offset = groundingOffset(body, scaled, mannequin, reference);
      expect(Math.abs(offset)).toBeGreaterThan(0.005);
      const lifted = liftHip(scaled, body, offset);
      expect(lowestFootAtStart(body, lifted)).toBeCloseTo(
        lowestFootAtStart(mannequin, reference)!,
        5,
      );
      // Only the hip track moves; the source clip stays untouched.
      expect(lifted.tracks.find((t) => t.name === 'knee.quaternion')).toBe(
        scaled.tracks.find((t) => t.name === 'knee.quaternion'),
      );
      expect(scaled.tracks[0]?.values[zUp ? 2 : 1]).toBeCloseTo((0.85 * 0.95) / 0.9);
    }
  });

  it('ignores corrections beyond the cap and rigs without feet', () => {
    const mannequin = legRig(0.9, 0.4);
    const body = legRig(0.9, 0.4 - MAX_GROUNDING_M * 2);
    const clip = crouchClip(0.9, 0, 0);
    expect(groundingOffset(body, clip, mannequin, clip)).toBe(0);
    expect(groundingOffset(new Group(), clip, mannequin, clip)).toBe(0);
    expect(liftHip(clip, new Group(), 0.02)).toBe(clip);
  });

  it('applies the correction in clipForBody', () => {
    const mannequin = legRig(0.9, 0.4);
    const body = legRig(0.95, 0.38);
    const clip = crouchClip(0.9, 0.05, 0.4);
    const adapted = clipForBody(body, mannequin, clip);
    expect(lowestFootAtStart(body, adapted)).toBeCloseTo(
      lowestFootAtStart(mannequin, adaptClip(clip, nodeNamesOf(mannequin), 1))!,
      5,
    );
  });
});
