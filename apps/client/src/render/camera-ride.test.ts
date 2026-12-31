/**
 * How calm the camera is (docs/modules/client-camera.md): runs over the real map, measured frame by frame.
 * Before 31 Dec 2026 the view turned between up and down seven times a second even on a meadow.
 */
import { existsSync } from 'node:fs';
import { CASTLE } from '@ronnage/shared';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_MAX_LIFT, CameraRig, TARGET_FOLLOW_RATE } from './camera-rig';
import {
  BUNDLE,
  FPS,
  pictureClear,
  realGround,
  ride,
  shakeOf,
  wander,
  type Frame,
  type Point,
  type View,
} from './camera-testing';
import { smoothingFactor } from './smoothing';
import { WALKS } from './town/castle-testing';

/** The roughest open ground of the zone, two long climbs and an ordinary meadow (90 m each). */
const WAYS: Readonly<Record<string, readonly [Point, Point]>> = {
  'rough 1': [
    [980, 1360],
    [980, 1450],
  ],
  'rough 2': [
    [800, 520],
    [710, 520],
  ],
  'rough 3': [
    [800, 340],
    [890, 340],
  ],
  'rough 4': [
    [740, 960],
    [650, 960],
  ],
  'rough 5': [
    [700, 780],
    [700, 870],
  ],
  'climb 1': [
    [460, 1040],
    [460, 1130],
  ],
  'climb 2': [
    [780, 1140],
    [780, 1050],
  ],
  meadow: [
    [680, 620],
    [616.4, 683.6],
  ],
};
const VIEWS: readonly View[] = [
  { distance: 10, tilt: 12, side: 0 },
  { distance: 10, tilt: 45, side: 90 },
  { distance: 22, tilt: 15, side: 180 },
  { distance: 22, tilt: 45, side: 0 },
  { distance: 45, tilt: 30, side: 0 },
];
const nameOf = (way: string, { distance, tilt, side }: View) =>
  `${way}, ${distance} m, ${tilt}°, ${side}° aside`;
const hiddenS = (frames: readonly Frame[]) => {
  let [longest, now] = [0, 0];
  for (const { hidden } of frames) longest = Math.max(longest, (now = hidden ? now + 1 : 0));
  return longest / FPS;
};

describe.skipIf(!existsSync(BUNDLE))('a run over the real map', () => {
  const ground = realGround();

  it('the view does not follow the bumps, from near, from the middle and from afar', () => {
    for (const [way, points] of Object.entries(WAYS))
      for (const view of VIEWS) {
        const frames = ride(ground, points, view);
        const shake = shakeOf(frames);
        const name = nameOf(way, view);
        // It was 4 to 9 cm (at a low tilt 80), up to 87 turns and a jerk of 2 to 110 m/s.
        expect(shake.bobCm, name).toBeLessThan(7);
        expect(shake.turns, name).toBeLessThan(20);
        expect(shake.jerk99, name).toBeLessThan(0.4);
        // The character stays where it belongs on the picture and no hill comes before it.
        expect(shake.away, name).toBeLessThan(0.22);
        expect(hiddenS(frames), name).toBeLessThan(0.4);
        expect(Math.min(...frames.map((frame) => frame.clear)), name).toBeGreaterThan(0.59);
      }
  });

  /** In the crater and behind the castle, at the foot of the steepest rocks of the zone. */
  const ROCKS: readonly Point[] = [
    [870.5, 914.6],
    [897.6, 859.8],
    [914, 876],
    [955, 470],
    [906.6, 392.2],
    [546.5, 65.7],
    [754, 559],
    [713.7, 638.1],
  ];

  it('along rocks the player never looks through the hill and the character is not hidden for long', () => {
    for (const [i, from] of ROCKS.entries())
      for (const view of VIEWS)
        for (const side of [0, 120, 240]) {
          const way = wander(ground, from, i + side, 5);
          const frames = ride(ground, way, { ...view, side });
          const name = `${from.join(', ')}: ${view.distance} m, ${view.tilt}°, ${side}°`;
          // Before 31 Dec 2026 a hole as large as a third of the picture, for up to a second.
          expect(Math.min(...frames.map((frame) => frame.pictureClear)), name).toBeGreaterThan(
            -0.1,
          );
          expect(hiddenS(frames), name).toBeLessThan(0.4);
        }
  });

  it('a steeper view that ends in front of a rock still counts the rock the shallower one ran into', () => {
    for (const [x, z, look, distance] of [
      [914, 876, 337, 22],
      [901, 392, 306, 60],
    ] as const) {
      const rig = new CameraRig();
      rig.setGround(ground.landAt);
      rig.setFooting(ground.heightAt);
      rig.setView(look, 45, distance);
      rig.target.set(x, ground.heightAt(x, z), z);
      for (let i = 0; i < FPS; i++) rig.advance(1 / FPS);
      const eye = rig.position();
      // Risen over the rock at the whole distance, not pulled in and pressed to it.
      expect(eye.distanceTo(rig.target), `${x}, ${z}`).toBeCloseTo(distance, 1);
      expect(eye.y - ground.landAt(eye.x, eye.z), `${x}, ${z}`).toBeGreaterThan(6);
    }
  });

  it('a view turned, lowered or drawn out into a rock stops in front of it instead of jumping on top', () => {
    const second = FPS;
    const moves: Readonly<Record<string, readonly [View, (rig: CameraRig) => void]>> = {
      turned: [{ distance: 22, tilt: 45, side: 0 }, (rig) => rig.rotate((Math.PI * 2) / second)],
      'turned low': [
        { distance: 30, tilt: 25, side: 0 },
        (rig) => rig.rotate((Math.PI * 2) / second),
      ],
      lowered: [{ distance: 22, tilt: 60, side: 0 }, (rig) => rig.tilt(-2 / second)],
      'drawn out': [{ distance: 12, tilt: 30, side: 0 }, (rig) => rig.zoomBy(1.05)],
    };
    const eye = new Vector3();
    for (const from of ROCKS)
      for (const [move, [view, act]] of Object.entries(moves))
        for (const look of [0, 90, 180, 270]) {
          const rig = new CameraRig();
          rig.setGround(ground.landAt);
          rig.setFooting(ground.heightAt);
          rig.setView(look, view.tilt, view.distance);
          const focus = new Vector3(from[0], ground.heightAt(...from), from[1]);
          rig.target.copy(focus);
          for (let i = 0; i < 1.5 * second; i++) {
            if (i < second) act(rig);
            rig.followTarget(focus, 1 / FPS, TARGET_FOLLOW_RATE);
            rig.advance(1 / FPS);
            rig.position(eye);
            const name = `${from.join(', ')} ${move}, look ${look}°, frame ${i}`;
            const steepest = Math.min(rig.currentPitch + CAMERA_MAX_LIFT, Math.PI / 2);
            const distance = rig.currentDistance;
            const highest = rig.target.y + Math.sin(steepest) * distance + 0.12 * distance + 1.5;
            expect(eye.y, name).toBeLessThan(highest);
            expect(pictureClear(rig, ground.landAt), name).toBeGreaterThan(-0.1);
          }
        }
  });

  it('stands still when the character does, on the stairs and on the battlements it keeps to the feet', () => {
    for (const [name, walk] of Object.entries(WALKS)) {
      const points = walk.map(([x, z]): Point => [CASTLE.x + x, CASTLE.z + z]);
      for (const view of VIEWS.filter(({ tilt }) => tilt === 45)) {
        const shake = shakeOf(ride(ground, points, view));
        expect(shake.jerk, nameOf(name, view)).toBeLessThan(0.6);
        expect(shake.away, nameOf(name, view)).toBeLessThan(0.26);
      }
    }
  });

  it('turning is as quick as before: only up and down has its own pace', () => {
    const rig = new CameraRig();
    rig.setGround(ground.landAt);
    rig.setFooting(ground.heightAt);
    const [from] = WAYS.meadow!;
    rig.target.set(from[0], ground.heightAt(...from), from[1]);
    const plain = rig.target.clone();
    const focus = new Vector3();
    for (let i = 0; i < 120; i++) {
      const turn = i / 20;
      focus.set(from[0] + 6 * Math.sin(turn), 0, from[1] + 6 * Math.cos(turn));
      focus.y = ground.heightAt(focus.x, focus.z);
      rig.followTarget(focus, 1 / FPS, TARGET_FOLLOW_RATE);
      plain.lerp(focus, smoothingFactor(1 / FPS, TARGET_FOLLOW_RATE));
      expect(Math.hypot(rig.target.x - plain.x, rig.target.z - plain.z)).toBeLessThan(1e-9);
    }
  });

  it('a journey is a jump, up and down too', () => {
    const rig = new CameraRig();
    rig.setGround(ground.landAt);
    rig.setFooting(ground.heightAt);
    const [from] = WAYS.meadow!;
    rig.target.set(from[0], ground.heightAt(...from), from[1]);
    const [x, z] = [CASTLE.x, CASTLE.z + 18];
    rig.followTarget(new Vector3(x, ground.heightAt(x, z), z), 1 / FPS, TARGET_FOLLOW_RATE);
    expect(Math.hypot(rig.target.x - x, rig.target.z - z)).toBe(0);
    expect(Math.abs(rig.target.y - ground.heightAt(x, z))).toBeLessThan(0.5);
    // Up an arch onto a rock right beside: near on the map, far above.
    const high = new Vector3(x + 5, ground.heightAt(x, z) + 25, z);
    rig.setFooting(() => high.y);
    rig.setGround(() => high.y);
    rig.followTarget(high, 1 / FPS, TARGET_FOLLOW_RATE);
    expect(rig.target.y).toBe(high.y);
  });
});
