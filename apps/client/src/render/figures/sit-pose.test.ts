import { describe, expect, it } from 'vitest';
import { Group, Object3D, Quaternion, Vector3 } from 'three';
import { DEFAULT_SIT_POSE, SitPoseApplier, sitBlend, sitBoneAngles, sitPoseOf } from './sit-pose';

/**
 * The legs and spine of the shared humanoid rig with the rest transforms of the shipped
 * body_sturdy.glb (Blender export: the root is rotated by -90° about X).
 */
function rig() {
  const object = new Group();
  const node = (
    name: string,
    parent: Object3D,
    t: [number, number, number],
    r: [number, number, number, number],
  ) => {
    const bone = new Object3D();
    bone.name = name;
    bone.position.set(...t);
    bone.quaternion.set(...r);
    parent.add(bone);
    return bone;
  };
  const armature = node('Armature', object, [0, 0, 0], [0, 0, 0, 1]);
  const root = node('root', armature, [0, 0, 0], [-0.7071067690849304, 0, 0, 0.7071067690849304]);
  const pelvis = node(
    'pelvis',
    root,
    [0, 0.043, 0.9491],
    [0.8005710244178772, 0, 0, 0.5992379188537598],
  );
  const thighL = node(
    'thigh_l',
    pelvis,
    [0.1143, 0.0232, 0.0005],
    [0.9898310303688049, 0, 0, 0.14224845170974731],
  );
  const thighR = node(
    'thigh_r',
    pelvis,
    [-0.1143, 0.0232, 0.0005],
    [0.9898310303688049, 0, 0, 0.14224845170974731],
  );
  const calfL = node(
    'calf_l',
    thighL,
    [0, 0.4288, 0],
    [0.05598893761634827, 0, 0, 0.998431384563446],
  );
  node('calf_r', thighR, [0, 0.4288, 0], [0.05598893761634827, 0, 0, 0.998431384563446]);
  const footL = node('foot_l', calfL, [0, 0.4588, 0], [0, 0, 0, 1]);
  const spine = node(
    'spine_01',
    pelvis,
    [0, 0.1281, 0],
    [-0.09185619652271271, 0, 0, 0.9957723021507263],
  );
  const neck = node('neck', spine, [0, 0.4, 0], [0, 0, 0, 1]);
  object.updateMatrixWorld(true);
  return { object, thighL, calfL, footL, spine, neck };
}

const world = (node: Object3D) => {
  node.updateWorldMatrix(true, false);
  return node.getWorldPosition(new Vector3());
};

describe('sitBlend (M4.8)', () => {
  it('moves linearly towards the target over blend_s and stops there', () => {
    expect(sitBlend(0, true, 0.15, 0.3)).toBeCloseTo(0.5);
    expect(sitBlend(0.5, true, 0.3, 0.3)).toBe(1);
    expect(sitBlend(1, false, 0.075, 0.3)).toBeCloseTo(0.75);
    expect(sitBlend(0.1, false, 1, 0.3)).toBe(0);
    expect(sitBlend(1, true, 0.1, 0.3)).toBe(1);
  });

  it('jumps without a blend time and survives bad input', () => {
    expect(sitBlend(0, true, 0.01, 0)).toBe(1);
    expect(sitBlend(Number.NaN, true, 0.1, 0.3)).toBeCloseTo(1 / 3);
    expect(sitBlend(0.5, true, Number.NaN, 0.3)).toBe(0.5);
    expect(sitBlend(2, false, -1, 0.3)).toBe(1);
  });
});

describe('sitPoseOf / sitBoneAngles (M4.8)', () => {
  it('uses the content pose, else the default', () => {
    const custom = { ...DEFAULT_SIT_POSE, drop_m: 0.5 };
    expect(sitPoseOf({ sit_pose: custom })).toBe(custom);
    expect(sitPoseOf({})).toBe(DEFAULT_SIT_POSE);
    expect(sitPoseOf(null)).toBe(DEFAULT_SIT_POSE);
  });

  it('bends both thighs forward, both knees back and leans the spine', () => {
    expect(sitBoneAngles(DEFAULT_SIT_POSE)).toEqual([
      ['thigh_l', -85],
      ['thigh_r', -85],
      ['calf_l', 15],
      ['calf_r', 15],
      ['spine_01', -8],
    ]);
  });
});

describe('SitPoseApplier (M4.8)', () => {
  const pose = {
    drop_m: 0.7,
    thigh_pitch_deg: 90,
    knee_bend_deg: 0,
    spine_lean_deg: 20,
    blend_s: 0.3,
  };

  it('points the thighs forward, lowers the root and leans the spine forward', () => {
    const { object, thighL, calfL, spine, neck } = rig();
    const hip = world(thighL);
    const kneeBefore = world(calfL);
    expect(kneeBefore.y).toBeLessThan(hip.y - 0.3);
    const applier = new SitPoseApplier(object, pose);
    expect(applier.boneCount).toBe(5);
    applier.apply(1);
    expect(object.position.y).toBeCloseTo(-0.7);
    const hipSeated = world(thighL);
    const knee = world(calfL).sub(hipSeated);
    // Horizontal and forward (+Z), still 0.43 m long.
    expect(knee.z).toBeGreaterThan(0.4);
    expect(Math.abs(knee.y)).toBeLessThan(0.08);
    const lean = world(neck).sub(world(spine));
    const restLean = (() => {
      const fresh = rig();
      return world(fresh.neck).sub(world(fresh.spine));
    })();
    expect(lean.z).toBeGreaterThan(restLean.z + 0.1);
  });

  it('a knee bend takes the foot down from the knee', () => {
    const { object, calfL, footL } = rig();
    new SitPoseApplier(object, { ...pose, knee_bend_deg: 45 }).apply(1);
    const shin = world(footL).sub(world(calfL));
    expect(shin.z).toBeGreaterThan(0.2);
    expect(shin.y).toBeLessThan(-0.2);
  });

  it('never accumulates when the mixer did not write the bones, and resets cleanly', () => {
    const { object, thighL } = rig();
    const rest = thighL.quaternion.clone();
    const applier = new SitPoseApplier(object, pose);
    applier.apply(1);
    const seated = thighL.quaternion.clone();
    applier.apply(1);
    applier.apply(1);
    expect(thighL.quaternion.angleTo(seated)).toBeLessThan(1e-6);
    applier.apply(0.5);
    expect(thighL.quaternion.angleTo(rest)).toBeCloseTo((Math.PI / 2) * 0.5, 5);
    applier.reset();
    expect(thighL.quaternion.angleTo(rest)).toBeLessThan(1e-6);
    expect(object.position.y).toBe(0);
  });

  it('keeps the animated spine under the lean when the mixer writes a new pose', () => {
    const { object, spine } = rig();
    const applier = new SitPoseApplier(object, pose);
    applier.apply(1);
    // The mixer writes a new idle pose: the lean goes on top of it, not of the old one.
    const animated = new Quaternion(-0.12, 0.03, 0, 0.99).normalize();
    spine.quaternion.copy(animated);
    applier.apply(1);
    expect(spine.quaternion.angleTo(animated)).toBeCloseTo((20 * Math.PI) / 180, 5);
  });

  it('seats both legs alike whatever the idle stance (one foot forward, one back)', () => {
    const { object, thighL, calfL } = rig();
    const thighR = object.getObjectByName('thigh_r')!;
    const calfR = object.getObjectByName('calf_r')!;
    const applier = new SitPoseApplier(object, pose);
    // The idle clip swings the thighs 20° apart (one forward, one back).
    const swing = (bone: Object3D, deg: number) => {
      bone.quaternion.multiply(
        new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (deg * Math.PI) / 180),
      );
    };
    swing(thighL, 20);
    swing(thighR, -20);
    applier.apply(1);
    const left = world(calfL).sub(world(thighL));
    const right = world(calfR).sub(world(thighR));
    // Both thighs horizontal and forward (without the rest blend one would point up, one down).
    for (const knee of [left, right]) {
      expect(knee.z).toBeGreaterThan(0.4);
      expect(Math.abs(knee.y)).toBeLessThan(0.08);
    }
    expect(Math.abs(left.y - right.y)).toBeLessThan(0.01);
    // Standing up again gives the animated stance back (the leg hangs, swung out of the vertical).
    applier.apply(0);
    const standing = world(calfL).sub(world(thighL));
    expect(standing.y).toBeLessThan(-0.3);
    expect(Math.abs(standing.z)).toBeGreaterThan(0.1);
  });

  it('skips missing bones (only the drop shows)', () => {
    const object = new Group();
    const applier = new SitPoseApplier(object, pose);
    expect(applier.boneCount).toBe(0);
    applier.apply(1);
    expect(object.position.y).toBeCloseTo(-0.7);
  });
});
