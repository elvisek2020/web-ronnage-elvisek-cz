import { MathUtils } from 'three';
import { describe, expect, it } from 'vitest';
import { CameraRig, DEFAULT_CAMERA_RIG, yawOfLookHeading } from '../camera-rig';
import { applyPose, checkedPose, type PhotoPose } from './photo-drive';

const POSE: PhotoPose = {
  ...{ x: 560, y: 12, z: 456, look: 270, tilt: 8, dist: 110, fov: 45 },
  ...{ time: null, tide: null, focus: null },
};

describe('the camera in the hand of a tool', () => {
  it('stands exactly where it was told, at once', () => {
    const rig = new CameraRig({
      ...DEFAULT_CAMERA_RIG,
      ...{ minPitch: MathUtils.degToRad(2), minDistance: 1, maxDistance: 900 },
    });
    applyPose(rig, POSE);
    expect(rig.target.toArray()).toEqual([560, 12, 456]);
    expect(rig.currentDistance).toBe(110);
    expect(rig.currentPitch).toBeCloseTo(MathUtils.degToRad(8));
    expect(rig.currentYaw).toBeCloseTo(yawOfLookHeading(270));
  });

  it('refuses a number that is none', () => {
    expect(checkedPose(POSE)).toBe(POSE);
    expect(() => checkedPose({ ...POSE, dist: Number.NaN })).toThrow('dist');
  });
});
