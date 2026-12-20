import { describe, expect, it } from 'vitest';
import { CameraRig, DEFAULT_CAMERA_RIG } from './camera-rig';

describe('CameraRig', () => {
  it('clamps zoom to the configured range', () => {
    const rig = new CameraRig();
    rig.zoom(100);
    expect(rig.currentDistance).toBe(DEFAULT_CAMERA_RIG.maxDistance);
    rig.zoom(-100);
    expect(rig.currentDistance).toBe(DEFAULT_CAMERA_RIG.minDistance);
  });

  it('keeps the camera at the current distance above and behind the target', () => {
    const rig = new CameraRig();
    rig.target.set(5, 0, -3);
    const position = rig.position();
    expect(position.distanceTo(rig.target)).toBeCloseTo(rig.currentDistance);
    expect(position.y).toBeGreaterThan(rig.target.y);
  });
});
