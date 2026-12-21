import { MathUtils } from 'three';
import { describe, expect, it } from 'vitest';
import { CameraRig, DEFAULT_CAMERA_RIG } from './camera-rig';

const deg = MathUtils.degToRad;

describe('CameraRig', () => {
  it('clamps zoom to 10-40 m', () => {
    const rig = new CameraRig();
    rig.zoom(100);
    expect(rig.currentDistance).toBe(40);
    rig.zoom(-100);
    expect(rig.currentDistance).toBe(10);
    rig.zoom(Number.NaN);
    expect(rig.currentDistance).toBe(10);
    expect(DEFAULT_CAMERA_RIG.maxDistance).toBe(40);
  });

  it('keeps the camera at the current distance and 45° above the target', () => {
    const rig = new CameraRig();
    rig.target.set(5, 0, -3);
    const position = rig.position();
    expect(position.distanceTo(rig.target)).toBeCloseTo(rig.currentDistance);
    const horizontal = Math.hypot(position.x - 5, position.z + 3);
    expect(Math.atan2(position.y, horizontal)).toBeCloseTo(deg(45));
  });

  it('starts at the default yaw and clamps rotation to ±75°', () => {
    const rig = new CameraRig();
    expect(rig.currentYaw).toBeCloseTo(deg(45));
    rig.rotate(deg(200));
    expect(rig.currentYawOffset).toBeCloseTo(deg(75));
    rig.rotate(deg(-500));
    expect(rig.currentYawOffset).toBeCloseTo(deg(-75));
    rig.resetYaw();
    expect(rig.currentYaw).toBeCloseTo(deg(45));
  });

  it('turns 0.3° per dragged pixel and 90°/s while Q/E is held', () => {
    const rig = new CameraRig();
    rig.rotateByPixels(-100);
    expect(rig.currentYawOffset).toBeCloseTo(deg(30));
    rig.resetYaw();
    rig.rotateByKeys(1, 0.5);
    expect(rig.currentYawOffset).toBeCloseTo(deg(45));
    rig.rotateByKeys(-1, 1);
    expect(rig.currentYawOffset).toBeCloseTo(deg(-45));
    rig.rotateByKeys(0, 1);
    expect(rig.currentYawOffset).toBeCloseTo(deg(-45));
  });

  it('places the camera along the current yaw', () => {
    const rig = new CameraRig();
    rig.rotate(deg(-45));
    const position = rig.position();
    // Yaw 0: the camera is straight south (+z) of the target.
    expect(position.x).toBeCloseTo(0);
    expect(position.z).toBeGreaterThan(0);
  });
});
