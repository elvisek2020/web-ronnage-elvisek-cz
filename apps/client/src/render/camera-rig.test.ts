import type { Quaternion } from 'three';
import { MathUtils, PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { groundPointFromRay } from '../input/pointer';
import {
  CAMERA_GROUND_CLEARANCE_M,
  CAMERA_HARD_CLEARANCE_M,
  CAMERA_MAX_LIFT,
  CAMERA_SNAP_M,
  WALL_FREE_PITCH,
  WALL_VIEW_M,
  CameraRig,
  DEFAULT_CAMERA_RIG,
  TALK_CLOSE_UP,
  vistaWeight,
  wrapAngle,
  yawOfLookHeading,
  type WallsOnRay,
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
  it('clamps zoom to 10-60 m', () => {
    const rig = new CameraRig();
    rig.zoom(100);
    expect(rig.currentDistance).toBe(60);
    rig.zoom(-100);
    expect(rig.currentDistance).toBe(10);
    rig.zoom(Number.NaN);
    expect(rig.currentDistance).toBe(10);
    expect(DEFAULT_CAMERA_RIG.maxDistance).toBe(60);
  });

  it('two fingers scale the distance within the same limits', () => {
    const rig = new CameraRig();
    const before = rig.currentDistance;
    rig.zoomBy(1.2);
    expect(rig.currentDistance).toBeCloseTo(before * 1.2);
    rig.zoomBy(100);
    expect(rig.currentDistance).toBe(60);
    rig.zoomBy(0.001);
    expect(rig.currentDistance).toBe(10);
    rig.zoomBy(Number.NaN);
    expect(rig.currentDistance).toBe(10);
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

describe('CameraRig tilt (10°–90°, M4.14)', () => {
  it('starts at the default 45° and clamps tilt to the limits', () => {
    const rig = new CameraRig();
    expect(rig.currentPitch).toBeCloseTo(deg(45));
    rig.tilt(deg(-100));
    expect(rig.currentPitch).toBeCloseTo(deg(10));
    rig.tilt(deg(200));
    expect(rig.currentPitch).toBeCloseTo(deg(90));
    rig.tilt(Number.NaN);
    expect(rig.currentPitch).toBeCloseTo(deg(90));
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
    expect(low.y).toBeCloseTo(Math.sin(deg(10)) * rig.currentDistance);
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

/** Camera of a rig at `pitch`/`yaw` degrees around (60, 0, 140), matrices current. */
function cameraAt(pitch: number, yaw: number, ground?: (x: number, z: number) => number) {
  const rig = new CameraRig({ ...DEFAULT_CAMERA_RIG, pitch: deg(pitch), yaw: deg(yaw) });
  rig.target.set(60, 0, 140);
  if (ground) rig.setGround(ground);
  const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
  rig.apply(camera);
  camera.updateMatrixWorld();
  return { rig, camera };
}

describe('CameraRig top-down view (M4.14)', () => {
  it.each([10, 45, 89.9, 90])('has a finite orthonormal camera at a tilt of %f°', (pitch) => {
    for (const yaw of [0, 90, 180, 270]) {
      const { camera } = cameraAt(pitch, yaw);
      expect(camera.matrixWorld.elements.every(Number.isFinite)).toBe(true);
      const [x, y, z] = [new Vector3(), new Vector3(), new Vector3()];
      camera.matrixWorld.extractBasis(x, y, z);
      for (const axis of [x, y, z]) expect(axis.length()).toBeCloseTo(1, 6);
      expect(x.dot(y)).toBeCloseTo(0, 6);
      expect(y.dot(z)).toBeCloseTo(0, 6);
      expect(x.dot(z)).toBeCloseTo(0, 6);
      // No roll: the right vector is level.
      expect(x.y).toBeCloseTo(0, 6);
    }
  });

  it('at 90° the look direction of the yaw is up on the screen', () => {
    for (const yaw of [0, 90, 180, 270]) {
      const { camera } = cameraAt(90, yaw);
      // 5 m ahead of the target (yaw 0 looks north, −z) and 5 m to its right.
      const ahead = new Vector3(60 - 5 * Math.sin(deg(yaw)), 0, 140 - 5 * Math.cos(deg(yaw)));
      const right = new Vector3(60 + 5 * Math.cos(deg(yaw)), 0, 140 - 5 * Math.sin(deg(yaw)));
      ahead.project(camera);
      right.project(camera);
      expect(ahead.x).toBeCloseTo(0, 6);
      expect(ahead.y).toBeGreaterThan(0.1);
      expect(right.x).toBeGreaterThan(0.1);
      expect(right.y).toBeCloseTo(0, 6);
    }
  });

  it('below 90° the picture equals the one with the world up vector', () => {
    for (const pitch of [10, 45, 80]) {
      const { camera } = cameraAt(pitch, 33);
      const old = camera.clone();
      old.up.set(0, 1, 0);
      old.lookAt(60, 0, 140);
      expect(camera.quaternion.angleTo(old.quaternion)).toBeLessThan(1e-6);
    }
  });

  it('turns smoothly into the top view (no flip at 90°)', () => {
    for (const yaw of [0, 45, 180, 300]) {
      let previous: Quaternion | null = null;
      for (let tenth = 850; tenth <= 900; tenth++) {
        const { quaternion } = cameraAt(tenth / 10, yaw).camera;
        if (previous) {
          expect(MathUtils.radToDeg(quaternion.angleTo(previous))).toBeLessThan(0.2);
        }
        previous = quaternion.clone();
      }
    }
  });

  it('click-to-move works in the top view and never above the horizon of the low view', () => {
    const top = cameraAt(90, 45).rig;
    const centre = groundUnder(top, 0, 0);
    expect(centre?.x).toBeCloseTo(60, 6);
    expect(centre?.z).toBeCloseTo(140, 6);
    // Up on the screen = where the camera looks (yaw 45: north-west).
    const up = groundUnder(top, 0, 0.5);
    expect(up!.x).toBeLessThan(60);
    expect(up!.z).toBeLessThan(140);
    // Tilt 10°, field of view 50°: the horizon lies at tan(10°)/tan(25°) = 0.38 of the half height.
    const low = cameraAt(10, 45).rig;
    expect(groundUnder(low, 0, 0.3)).not.toBeNull();
    expect(groundUnder(low, 0, 0.45)).toBeNull();
    expect(groundUnder(low, 0.8, 0.95)).toBeNull();
  });
});

describe('CameraRig in the hills (M4.14)', () => {
  /** Rolling hills with small mounds, up to about 40° steep. */
  const hills = (x: number, z: number) => 7 * Math.sin(x / 11) * Math.cos(z / 13) + Math.sin(x / 3);
  const low = (distance: number, yaw = 0) =>
    new CameraRig({ ...DEFAULT_CAMERA_RIG, pitch: deg(10), yaw: deg(yaw), distance });

  it('lifts the view over a low hill at the full distance, the own tilt stays', () => {
    const rig = low(30);
    rig.target.set(0, 0, 0);
    // A 4 m mound 10–14 m behind the character (the camera side): needs about 25°.
    rig.setGround((_x, z) => (z > 10 && z < 14 ? 4 * Math.sin(((z - 10) / 4) * Math.PI) : 0));
    const position = rig.position();
    // Close to the ground the camera is pushed up a hand's breadth, nothing more.
    expect(Math.abs(position.distanceTo(rig.target) - 30)).toBeLessThan(0.2);
    const elevation = Math.atan2(position.y, Math.hypot(position.x, position.z));
    expect(elevation).toBeGreaterThan(deg(18));
    expect(elevation).toBeLessThanOrEqual(deg(10) + CAMERA_MAX_LIFT + 1e-9);
    expect(rig.currentPitch).toBeCloseTo(deg(10));
  });

  it('is always above the ground and slides instead of jumping', () => {
    // 5 mm steps: a slide shrinks with the step, a jump (before M4.14 by whole ray samples, up to
    // 20 m on the real map) does not.
    const stepM = 0.005;
    let pulled = 0;
    for (const distance of [10, 22, 40]) {
      for (const yaw of [0, 77]) {
        const rig = low(distance, yaw);
        rig.setGround(hills);
        let previous: Vector3 | null = null;
        for (let step = 0; step < 4000; step++) {
          const x = 60 + step * stepM * 0.8;
          const z = 60 + step * stepM * 0.6;
          rig.target.set(x, hills(x, z), z);
          rig.advance(stepM / 9);
          const position = rig.position();
          const clearance = position.y - hills(position.x, position.z);
          if (clearance < CAMERA_HARD_CLEARANCE_M / 2 - 1e-9) expect.fail(`${clearance} m at ${x}`);
          const moved: number = previous ? position.distanceTo(previous) : 0;
          if (moved > 0.25) expect.fail(`jumped ${moved} m at ${x}`);
          if (position.distanceTo(rig.target) < distance - 1) pulled++;
          previous = position;
        }
      }
    }
    // The walk really passes places where the camera is pulled in.
    expect(pulled).toBeGreaterThan(100);
  });

  it('rises over a hill and comes back without a jerk; position() stays pure', () => {
    const rig = low(30);
    rig.target.set(0, 0, 0);
    let height = 0;
    rig.setGround((_x: number, z: number) =>
      z > 8 && z < 16 ? height * Math.sin(((z - 8) / 8) * Math.PI) : 0,
    );
    rig.advance(1 / 60);
    const free = rig.position();
    /** The largest change of the speed up or down between two frames (m/s) in the next `seconds`. */
    const jerk = (seconds: number, top: number) => {
      let [before, speed, worst] = [rig.position().y, 0, 0];
      for (let i = 0; i < seconds * 60; i++) {
        // The hill comes nearer and goes, as it does in a run.
        height += MathUtils.clamp(top - height, -0.04, 0.04);
        rig.advance(1 / 60);
        const { y } = rig.position();
        expect(rig.position().y).toBe(y);
        const now = (y - before) * 60;
        worst = Math.max(worst, Math.abs(now - speed));
        [before, speed] = [y, now];
      }
      return worst;
    };
    // Right behind the character, where it has to come nearer for a moment too.
    expect(jerk(3, 3)).toBeLessThan(4.5);
    expect(rig.position().y).toBeGreaterThan(free.y + 2);
    expect(jerk(5, 0)).toBeLessThan(4.5);
    expect(rig.position().distanceTo(free)).toBeLessThan(0.01);
  });

  it('a view dragged down stops at the lowest tilt the land allows, at once', () => {
    const rig = new CameraRig({ ...DEFAULT_CAMERA_RIG, pitch: deg(40), yaw: 0, distance: 22 });
    rig.setGround((_x, z) => (z > 6 ? (z - 6) * 0.4 : 0));
    for (let i = 0; i < 60; i++) rig.advance(1 / 60);
    let lowest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 12; i++) {
      rig.tilt(deg(-2));
      rig.advance(1 / 60);
      lowest = Math.min(lowest, rig.position().y);
    }
    for (let i = 0; i < 60; i++) rig.advance(1 / 60);
    // It does not sink into the slope first and come up again afterwards.
    expect(rig.position().y - lowest).toBeLessThan(0.3);
  });

  it('comes in front of a hill quickly, not in one frame', () => {
    const rig = low(30);
    let height = 0;
    rig.setGround((_x, z) => (z > 8 && z < 14 ? height : 0));
    rig.advance(1 / 60);
    height = 20;
    rig.advance(1 / 60);
    expect(rig.position().distanceTo(rig.target)).toBeGreaterThan(15);
    for (let i = 0; i < 36; i++) rig.advance(1 / 60);
    expect(rig.position().z).toBeLessThan(8.6);
    // The first frame after a jump (or on a new ground) starts with the full correction.
    rig.setGround((_x, z) => (z > 8 ? height : 0));
    expect(rig.position().z).toBeLessThan(8.6);
  });

  it('a cliff where the camera would stand puts it in front of the rock at once, never on top of it', () => {
    const rig = low(30);
    let height = 0;
    rig.setGround((_x, z) => (z > 8 ? height : 0));
    rig.advance(1 / 60);
    height = 20;
    for (let i = 0; i < 60; i++) {
      rig.advance(1 / 60);
      const eye = rig.position();
      expect(eye.z).toBeLessThan(8.6);
      expect(eye.y).toBeLessThan(12);
    }
    // And back again once it is gone.
    height = 0;
    for (let i = 0; i < 240; i++) rig.advance(1 / 60);
    expect(rig.position().distanceTo(rig.target)).toBeGreaterThan(29);
  });

  it('a view over the landscape goes down as it was drawn, on level ground as without any', () => {
    const rigs = [null, () => 0].map((ground) => {
      const rig = new CameraRig({ ...DEFAULT_CAMERA_RIG, pitch: deg(60) });
      rig.setGround(ground);
      for (let i = 0; i < 30; i++) rig.advance(1 / 60);
      rig.playVista(90, 12, 40, 6);
      return rig;
    });
    for (let i = 0; i < 400; i++) {
      for (const rig of rigs) rig.advance(1 / 60);
      const [free, level] = rigs.map((rig) => rig.position()) as [Vector3, Vector3];
      if (free.distanceTo(level) > 0.05) expect.fail(`${free.distanceTo(level)} m at ${i}`);
    }
  });

  it('a tilt by the player takes over the lift instead of adding to it', () => {
    const rig = low(30);
    rig.setGround((_x, z) => (z > 10 && z < 14 ? 4 : 0));
    rig.advance(1 / 60);
    const before = rig.position();
    rig.tilt(deg(5));
    expect(rig.position().distanceTo(before)).toBeLessThan(0.6);
  });

  it('never tilts past 90° and is not corrected in the top view', () => {
    const { rig, camera } = cameraAt(90, 0, hills);
    const ground = hills(60, 140);
    expect(camera.position.x).toBeCloseTo(60, 6);
    expect(camera.position.z).toBeCloseTo(140, 6);
    // The target of this test is not on the ground: the view keeps within a hand's breadth of it.
    expect(Math.abs(camera.position.y - Math.max(ground, 0) - rig.currentDistance)).toBeLessThan(
      0.7,
    );
  });

  it('forgets the eased rest after a jump across the world', () => {
    const rig = low(30);
    rig.setGround((_x, z) => (z > 8 && z < 60 ? 12 : 0));
    rig.advance(1 / 60);
    const far = new Vector3(500, 0, 500);
    rig.followTarget(far, 1 / 60, 6);
    expect(rig.position().distanceTo(far)).toBeCloseTo(30, 6);
  });
});

describe('CameraRig and buildings in a low view (M4.14)', () => {
  /** One building `r` m from the character on every ray, its top at `top`. */
  const building =
    (r: number, top: number): WallsOnRay =>
    (_x, _z, _dx, _dz, reach, visit) => {
      if (r < reach) visit(r, top);
    };
  const settled = (pitch: number, walls: WallsOnRay | null) => {
    const rig = new CameraRig({ ...DEFAULT_CAMERA_RIG, pitch: deg(pitch), yaw: 0 });
    rig.setGround(() => 0);
    rig.setWalls(walls);
    for (let i = 0; i < 240; i++) rig.advance(1 / 60);
    return rig;
  };

  it('looks over a wall that a lift clears, at the full distance', () => {
    const rig = settled(10, building(12, 4));
    const position = rig.position();
    expect(position.distanceTo(rig.target)).toBeCloseTo(rig.currentDistance, 3);
    // The line from the chest (1.4 m) to the camera passes above the wall.
    expect(1.4 + ((position.y - 1.4) * 12) / position.z).toBeGreaterThan(4);
    expect(rig.currentPitch).toBeCloseTo(deg(10));
  });

  it('comes in front of a house and shows the whole figure', () => {
    const rig = settled(10, building(5, 7));
    const camera = new PerspectiveCamera(45, 16 / 9, 0.1, 500);
    rig.apply(camera);
    camera.updateMatrixWorld();
    expect(camera.position.z).toBeLessThan(5);
    expect(camera.position.z).toBeGreaterThan(2);
    for (const y of [0.1, 1.8]) {
      expect(Math.abs(new Vector3(0, y, 0).project(camera).y)).toBeLessThan(1);
    }
  });

  it('rises in front of a wall right behind the character instead of passing it', () => {
    for (const pitch of [10, 15, 20, 24]) {
      let last = Number.NEGATIVE_INFINITY;
      for (const r of [0.2, 0.4, 0.6, 1, 1.5, 2, 2.6, 3.5, 5]) {
        const rig = settled(pitch, building(r, 5.7));
        const position = rig.position();
        // In front of the face, high enough to see the character, never below the player's tilt.
        expect(position.z).toBeGreaterThan(0);
        expect(position.z).toBeLessThan(r);
        expect(position.distanceTo(rig.target)).toBeGreaterThan(WALL_VIEW_M - 0.1);
        expect(Math.atan2(position.y, position.z)).toBeGreaterThan(deg(pitch) - 1e-6);
        expect(rig.currentPitch).toBeCloseTo(deg(pitch));
        // More room = a farther camera: no jump on the way from the wall.
        expect(position.z).toBeGreaterThan(last);
        last = position.z;
      }
    }
  });

  it('looks at the whole character from above next to a wall', () => {
    const rig = settled(10, building(0.5, 5.7));
    const camera = new PerspectiveCamera(45, 16 / 9, 0.1, 500);
    rig.apply(camera);
    camera.updateMatrixWorld();
    for (const y of [0.1, 1.8]) {
      const point = new Vector3(0, y, 0).project(camera);
      expect(Math.abs(point.x)).toBeLessThan(1);
      expect(Math.abs(point.y)).toBeLessThan(1);
      expect(point.z).toBeLessThan(1);
    }
  });

  it('leaves steeper views and vistas alone and eases every change', () => {
    const steep = settled(MathUtils.radToDeg(WALL_FREE_PITCH), building(5, 7));
    expect(steep.position().distanceTo(steep.target)).toBeCloseTo(steep.currentDistance, 6);
    const rig = settled(10, building(5, 7));
    let previous = rig.position();
    rig.tilt(deg(20));
    for (let i = 0; i < 240; i++) {
      rig.advance(1 / 60);
      const position = rig.position();
      expect(position.distanceTo(previous)).toBeLessThan(i === 0 ? 3 : 1.5);
      previous = position;
    }
    expect(previous.distanceTo(rig.target)).toBeCloseTo(rig.currentDistance, 1);
    const vista = settled(10, null);
    const free = vista.position();
    vista.setWalls(building(5, 7));
    vista.playVista(180, 10, vista.currentDistance, 100);
    vista.advance(5);
    expect(vista.position().distanceTo(free)).toBeLessThan(0.01);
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

describe('CameraRig.setCloseUp (M6 conversation)', () => {
  it('eases a step closer and back; the zoom of the player stays', () => {
    const rig = new CameraRig();
    const reach = () => rig.position().distanceTo(rig.target);
    const home = reach();
    rig.setCloseUp(true);
    rig.advance(1 / 60);
    expect(reach()).toBeLessThan(home);
    expect(reach()).toBeGreaterThan(home * TALK_CLOSE_UP);
    for (let i = 0; i < 240; i++) rig.advance(1 / 60);
    expect(reach()).toBeCloseTo(home * TALK_CLOSE_UP);
    expect(rig.currentDistance).toBe(DEFAULT_CAMERA_RIG.distance);
    rig.setCloseUp(false);
    for (let i = 0; i < 240; i++) rig.advance(1 / 60);
    expect(reach()).toBeCloseTo(home);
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

describe('CameraRig.endVista (M6.1)', () => {
  const yawAfter = (seconds: number, stop: number | null) => {
    const rig = new CameraRig();
    const camera = new PerspectiveCamera();
    rig.playVista(0, 5, 40, 8);
    const steps: Vector3[] = [];
    for (let t = 0; t < seconds; t += 0.05) {
      if (stop !== null && Math.abs(t - stop) < 0.025) rig.endVista();
      rig.advance(0.05);
      rig.apply(camera);
      steps.push(camera.position.clone());
    }
    return { rig, steps };
  };

  it.each([0.5, 3])('eases back from where the view is after %s s, without a jump', (stop) => {
    const { rig, steps } = yawAfter(stop + 2, stop);
    expect(rig.vistaActive).toBe(false);
    const jumps = steps.slice(1).map((at, i) => at.distanceTo(steps[i]!));
    expect(Math.max(...jumps)).toBeLessThan(5);
  });

  it('is nothing without a vista and at its end', () => {
    const rig = new CameraRig();
    rig.endVista();
    expect(rig.vistaActive).toBe(false);
    rig.playVista(0, 5, 40, 4);
    rig.advance(3.5);
    rig.endVista();
    rig.advance(0.6);
    expect(rig.vistaActive).toBe(false);
  });
});
