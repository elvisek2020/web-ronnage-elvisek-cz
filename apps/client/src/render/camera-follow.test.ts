import { describe, expect, it } from 'vitest';
import {
  CAMERA_FOLLOW_DEAD_ZONE,
  CAMERA_FOLLOW_GRACE_S,
  CAMERA_FOLLOW_RATE,
  CameraFollow,
  behindYaw,
  type CameraFollowFrame,
} from './camera-follow';
import { CameraRig, wrapAngle } from './camera-rig';

const frame = (extra: Partial<CameraFollowFrame> = {}): CameraFollowFrame => ({
  dtS: 1 / 60,
  enabled: true,
  follow: { heading: 0, forward: true },
  userRotating: false,
  currentYaw: 1,
  ...extra,
});

describe('CameraFollow', () => {
  it('targets the yaw behind the heading while steering forward', () => {
    const follow = new CameraFollow();
    expect(follow.update(frame())).toBeCloseTo(behindYaw(0));
    expect(behindYaw(0)).toBeCloseTo(Math.PI);
    expect(behindYaw(Math.PI / 2)).toBeCloseTo(-Math.PI / 2);
  });

  it('does nothing when disabled, not steering, or without a forward component', () => {
    const follow = new CameraFollow();
    expect(follow.update(frame({ enabled: false }))).toBeNull();
    expect(follow.update(frame({ follow: null }))).toBeNull();
    expect(follow.update(frame({ follow: { heading: 0, forward: false } }))).toBeNull();
  });

  it('the user rotation wins, plus a grace period after it', () => {
    const follow = new CameraFollow();
    expect(follow.update(frame({ userRotating: true }))).toBeNull();
    let t = 0;
    while (t < CAMERA_FOLLOW_GRACE_S - 0.05) {
      expect(follow.update(frame({ dtS: 0.1 }))).toBeNull();
      t += 0.1;
    }
    expect(follow.update(frame({ dtS: 0.1 }))).not.toBeNull();
  });

  it('leaves the camera alone inside the dead zone', () => {
    const follow = new CameraFollow();
    const behind = behindYaw(0.3);
    expect(
      follow.update(frame({ follow: { heading: 0.3, forward: true }, currentYaw: behind + 0.01 })),
    ).toBeNull();
    expect(
      follow.update(
        frame({
          follow: { heading: 0.3, forward: true },
          currentYaw: behind + CAMERA_FOLLOW_DEAD_ZONE * 2,
        }),
      ),
    ).not.toBeNull();
  });

  it('reset forgets the grace timer', () => {
    const follow = new CameraFollow();
    follow.update(frame({ userRotating: true }));
    follow.reset();
    expect(follow.update(frame())).not.toBeNull();
  });
});

describe('CameraRig.followYaw', () => {
  it('eases along the shortest arc and converges', () => {
    const rig = new CameraRig();
    const target = wrapAngle(rig.currentYaw - 0.5);
    rig.followYaw(target, 0.1, CAMERA_FOLLOW_RATE);
    const after = wrapAngle(rig.currentYaw - target);
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThan(0.5);
    for (let i = 0; i < 100; i += 1) rig.followYaw(target, 0.1, CAMERA_FOLLOW_RATE);
    expect(Math.abs(wrapAngle(rig.currentYaw - target))).toBeLessThan(1e-6);
  });

  it('crosses ±π the short way', () => {
    const rig = new CameraRig({
      yaw: Math.PI - 0.1,
      pitch: 0.8,
      minPitch: 0.3,
      maxPitch: 1.5,
      minDistance: 10,
      maxDistance: 40,
      distance: 20,
      yawPerPixel: 0.005,
      yawPerSecond: 1.5,
      pitchPerPixel: 0.004,
      pitchPerSecond: 0.8,
    });
    rig.followYaw(-Math.PI + 0.1, 10, CAMERA_FOLLOW_RATE);
    expect(Math.abs(wrapAngle(rig.currentYaw - (-Math.PI + 0.1)))).toBeLessThan(1e-6);
    expect(Math.abs(rig.currentYawOffset)).toBeLessThan(0.21);
  });

  it('ignores invalid input', () => {
    const rig = new CameraRig();
    const yaw = rig.currentYaw;
    rig.followYaw(Number.NaN, 0.1, 2);
    rig.followYaw(0, 0, 2);
    rig.followYaw(0, 0.1, 0);
    expect(rig.currentYaw).toBe(yaw);
  });
});
