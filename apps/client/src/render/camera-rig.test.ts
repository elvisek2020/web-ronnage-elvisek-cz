import { MathUtils, PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { groundPointFromRay } from '../input/pointer';
import {
  CAMERA_GROUND_CLEARANCE_M,
  CAMERA_SNAP_M,
  CameraRig,
  DEFAULT_CAMERA_RIG,
  vistaWeight,
  wrapAngle,
  yawOfLookHeading,
} from './camera-rig';

const deg = MathUtils.degToRad;
const inHalfOpenPi = (angle: number) => angle > -Math.PI && angle <= Math.PI;

/** Ground point under a point of the screen (NDC) for the rig's current view. */
function groundUnder(rig: CameraRig, ndcX: number, ndcY: number) {
  const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
  rig.apply(camera);
  camera.updateMatrixWorld();
  const raycaster = new Raycaster();
  raycaster.setFromCamera(new Vector2(ndcX, ndcY), camera);
  return groundPointFromRay(raycaster.ray.origin, raycaster.ray.direction);
}

describe('wrapAngle', () => {
  it('wraps into (-π, π]', () => {
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(deg(190))).toBeCloseTo(deg(-170));
    expect(wrapAngle(deg(-190))).toBeCloseTo(deg(170));
    expect(wrapAngle(deg(720 + 30))).toBeCloseTo(deg(30));
    for (let a = -20; a <= 20; a += 0.37) expect(inHalfOpenPi(wrapAngle(a))).toBe(true);
  });
});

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

  it('starts at the default yaw and turns without any limit', () => {
    const rig = new CameraRig();
    expect(rig.currentYaw).toBeCloseTo(deg(45));
    rig.rotate(deg(120));
    expect(rig.currentYawOffset).toBeCloseTo(deg(120));
    // 45 + 120 + 30 = 195° -> -165°.
    rig.rotate(deg(30));
    expect(rig.currentYawOffset).toBeCloseTo(deg(150));
    expect(rig.currentYaw).toBeCloseTo(deg(-165));
    rig.rotate(deg(-500));
    expect(rig.currentYawOffset).toBeCloseTo(deg(10));
    rig.rotate(Number.NaN);
    expect(rig.currentYawOffset).toBeCloseTo(deg(10));
    rig.resetYaw();
    expect(rig.currentYaw).toBeCloseTo(deg(45));
  });

  it('comes back to the same place after a full turn', () => {
    const rig = new CameraRig();
    rig.target.set(60, 0, 140);
    const before = rig.position();
    for (let i = 0; i < 36; i++) rig.rotate(deg(10));
    expect(rig.position().distanceTo(before)).toBeLessThan(1e-6);
    // Q held for 4 s at 90°/s.
    for (let i = 0; i < 240; i++) rig.rotateByKeys(1, 1 / 60);
    expect(rig.position().distanceTo(before)).toBeLessThan(1e-6);
  });

  it('moves continuously across ±180° (no jump at the wrap)', () => {
    const rig = new CameraRig();
    const step = deg(1);
    const chord = 2 * Math.sin(step / 2) * Math.cos(DEFAULT_CAMERA_RIG.pitch) * rig.currentDistance;
    let previous = rig.position();
    let crossed = false;
    for (let i = 0; i < 400; i++) {
      const yawBefore = rig.currentYaw;
      rig.rotate(step);
      if (rig.currentYaw < yawBefore) crossed = true;
      const position = rig.position();
      expect(position.distanceTo(previous)).toBeLessThan(chord + 1e-6);
      previous = position;
    }
    expect(crossed).toBe(true);
  });

  it('keeps the angles wrapped after many turns either way', () => {
    const rig = new CameraRig();
    for (let i = 0; i < 100; i++) {
      rig.rotate(deg(37));
      expect(inHalfOpenPi(rig.currentYawOffset)).toBe(true);
      expect(inHalfOpenPi(rig.currentYaw)).toBe(true);
    }
    expect(rig.currentYawOffset).toBeCloseTo(wrapAngle(deg(3700)));
    for (let i = 0; i < 100; i++) rig.rotateByPixels(250);
    expect(inHalfOpenPi(rig.currentYawOffset)).toBe(true);
    expect(rig.currentYawOffset).toBeCloseTo(wrapAngle(deg(3700) - deg(0.3 * 250 * 100)));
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
    rig.rotate(deg(180));
    // Yaw 180°: straight north (-z), the view looks south.
    expect(rig.position().x).toBeCloseTo(0);
    expect(rig.position().z).toBeLessThan(0);
  });

  it.each([0, 90, 180, 270, 359])(
    'click picking stays correct at yaw %i°: the screen centre hits the target',
    (yawDeg) => {
      const rig = new CameraRig();
      rig.target.set(60, 0, 140);
      rig.rotate(deg(yawDeg) - DEFAULT_CAMERA_RIG.yaw);
      expect(rig.currentYaw).toBeCloseTo(wrapAngle(deg(yawDeg)));
      const hit = groundUnder(rig, 0, 0);
      expect(hit?.x).toBeCloseTo(60, 6);
      expect(hit?.z).toBeCloseTo(140, 6);
    },
  );

  it.each([90, 180, 270, 359])('an off-centre click turns with the view at yaw %i°', (yawDeg) => {
    const reference = new CameraRig();
    reference.target.set(60, 0, 140);
    reference.rotate(-DEFAULT_CAMERA_RIG.yaw);
    const base = groundUnder(reference, 0.4, -0.3);
    const rig = new CameraRig();
    rig.target.set(60, 0, 140);
    rig.rotate(deg(yawDeg) - DEFAULT_CAMERA_RIG.yaw);
    const hit = groundUnder(rig, 0.4, -0.3);
    expect(base).not.toBeNull();
    expect(hit).not.toBeNull();
    // The same screen point maps to the reference ground point rotated by the yaw around the
    // target (camera position (sin yaw, cos yaw): rotation by yaw in the x/z plane).
    const yaw = deg(yawDeg);
    const dx = base!.x - 60;
    const dz = base!.z - 140;
    expect(hit!.x - 60).toBeCloseTo(dx * Math.cos(yaw) + dz * Math.sin(yaw), 5);
    expect(hit!.z - 140).toBeCloseTo(-dx * Math.sin(yaw) + dz * Math.cos(yaw), 5);
  });
});

describe('CameraRig tilt (20°–89°)', () => {
  it('starts at the default 45° and clamps tilt to the limits', () => {
    const rig = new CameraRig();
    expect(rig.currentPitch).toBeCloseTo(deg(45));
    rig.tilt(deg(-100));
    expect(rig.currentPitch).toBeCloseTo(deg(20));
    rig.tilt(deg(200));
    expect(rig.currentPitch).toBeCloseTo(deg(89));
    rig.tilt(Number.NaN);
    expect(rig.currentPitch).toBeCloseTo(deg(89));
    rig.resetPitch();
    expect(rig.currentPitch).toBeCloseTo(deg(45));
  });

  it('drag up (negative dy) lowers the view, ↓ held makes it steeper over time', () => {
    const rig = new CameraRig();
    rig.tiltByPixels(-40);
    expect(rig.currentPitch).toBeCloseTo(deg(45) - 40 * DEFAULT_CAMERA_RIG.pitchPerPixel);
    rig.resetPitch();
    rig.tiltByKeys(1, 0.5);
    expect(rig.currentPitch).toBeCloseTo(deg(45) + 0.5 * DEFAULT_CAMERA_RIG.pitchPerSecond);
    rig.tiltByKeys(0, 1);
    rig.tiltByKeys(-1, 0);
    expect(rig.currentPitch).toBeCloseTo(deg(45) + 0.5 * DEFAULT_CAMERA_RIG.pitchPerSecond);
  });

  it('keeps the distance and puts the camera higher when the view is steeper', () => {
    const rig = new CameraRig();
    rig.target.set(60, 0, 140);
    rig.tilt(deg(-100));
    const low = rig.position();
    rig.tilt(deg(200));
    const high = rig.position();
    expect(low.distanceTo(rig.target)).toBeCloseTo(rig.currentDistance);
    expect(high.distanceTo(rig.target)).toBeCloseTo(rig.currentDistance);
    expect(high.y).toBeGreaterThan(low.y);
    expect(low.y).toBeCloseTo(Math.sin(deg(20)) * rig.currentDistance);
  });

  it('click-to-move still hits the ground under the screen centre at both limits', () => {
    const rig = new CameraRig();
    rig.target.set(60, 0, 140);
    for (const pitch of [-100, 200]) {
      rig.tilt(deg(pitch));
      const hit = groundUnder(rig, 0, 0);
      expect(hit).not.toBeNull();
      expect(hit!.x).toBeCloseTo(60, 3);
      expect(hit!.z).toBeCloseTo(140, 3);
    }
  });
});

describe('CameraRig terrain and vista (M6.2 §11.8)', () => {
  it('converts a look heading into the rig yaw', () => {
    // Looking north (180°) = camera south of the target = yaw 0.
    expect(yawOfLookHeading(180)).toBeCloseTo(0);
    expect(yawOfLookHeading(0)).toBeCloseTo(Math.PI);
    expect(yawOfLookHeading(270)).toBeCloseTo(deg(90));
  });

  it('keeps the look-at point on the ground and the camera above it', () => {
    const rig = new CameraRig();
    rig.target.set(10, 0, 10);
    rig.setGround(() => 30);
    const camera = new PerspectiveCamera();
    rig.apply(camera);
    expect(camera.position.y).toBeGreaterThanOrEqual(30 + CAMERA_GROUND_CLEARANCE_M);
    const dir = camera.getWorldDirection(camera.position.clone());
    expect(dir.y).toBeLessThan(0);
  });

  it('keeps the full distance over flat ground (target standing on it)', () => {
    // Regression: the in-game camera sat at the feet of the character (first ray sample below the
    // full clearance) on a flat town square.
    for (const pitch of [20, 45, 80]) {
      const rig = new CameraRig({ ...DEFAULT_CAMERA_RIG, distance: 22, pitch: deg(pitch) });
      rig.target.set(60, 0, 140);
      const free = rig.position().clone();
      rig.setGround(() => 0);
      expect(rig.position().distanceTo(free)).toBeCloseTo(0);
      rig.setGround(() => 3.2);
      rig.target.y = 3.2;
      expect(rig.position().distanceTo(rig.target)).toBeCloseTo(22);
    }
  });

  it('pulls in along the view ray behind a hill', () => {
    const rig = new CameraRig({ ...DEFAULT_CAMERA_RIG, distance: 40, pitch: deg(20) });
    rig.target.set(0, 0, 0);
    const free = rig.position();
    // A ridge between 10 and 30 m from the target on the camera side (height 25 m).
    rig.setGround((x, z) => (Math.hypot(x, z) > 10 && Math.hypot(x, z) < 30 ? 25 : 0));
    const pulled = rig.position();
    expect(pulled.distanceTo(rig.target)).toBeLessThan(free.distanceTo(rig.target));
    rig.setGround(null);
    expect(rig.position().distanceTo(free)).toBeCloseTo(0);
  });

  it('plays a vista out and back without losing the player view', () => {
    const rig = new CameraRig();
    const before = rig.position().clone();
    rig.playVista(90, 30, 120, 6);
    expect(rig.vistaActive).toBe(true);
    rig.advance(3);
    const out = rig.position();
    expect(out.distanceTo(rig.target)).toBeCloseTo(120, 0);
    rig.advance(3.1);
    expect(rig.vistaActive).toBe(false);
    expect(rig.position().distanceTo(before)).toBeCloseTo(0);
    expect(vistaWeight(0, 6)).toBe(0);
    expect(vistaWeight(3, 6)).toBe(1);
    expect(vistaWeight(0.7, 6)).toBeGreaterThan(0);
    rig.playVista(Number.NaN, 30, 120, 6);
    expect(rig.vistaActive).toBe(false);
  });

  it('drops a running vista at once (leaving the world in the middle of it)', () => {
    const rig = new CameraRig();
    const before = rig.position().clone();
    rig.playVista(90, 30, 120, 6);
    rig.advance(3);
    rig.cancelVista();
    expect(rig.vistaActive).toBe(false);
    expect(rig.position().distanceTo(before)).toBeCloseTo(0);
    rig.advance(1);
    expect(rig.position().distanceTo(before)).toBeCloseTo(0);
  });
});

describe('CameraRig.followTarget', () => {
  it('eases to a near focus and jumps to one across the world', () => {
    const rig = new CameraRig();
    rig.target.set(60, 0, 140);
    const near = new Vector3(60 + CAMERA_SNAP_M - 1, 2, 140);
    rig.followTarget(near, 1 / 60, 6);
    expect(rig.target.x).toBeGreaterThan(60);
    expect(rig.target.x).toBeLessThan(65);
    for (let i = 0; i < 180; i++) rig.followTarget(near, 1 / 60, 6);
    expect(rig.target.distanceTo(near)).toBeLessThan(0.01);
    const far = new Vector3(830, 40, 762);
    rig.followTarget(far, 1 / 60, 6);
    expect(rig.target.distanceTo(far)).toBe(0);
    // The focus is copied, never shared.
    far.x = 0;
    expect(rig.target.x).toBe(830);
  });
});
