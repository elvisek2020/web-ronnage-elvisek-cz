import { describe, expect, it } from 'vitest';
import type { KeyActionId } from './keymap';
import {
  axesKey,
  hasForward,
  hasMove,
  localSteerAngle,
  moveAxesOf,
  steerHeading,
  type MoveAxes,
} from './steer-keys';

const holdingOf =
  (...held: KeyActionId[]) =>
  (action: KeyActionId) =>
    held.includes(action);

/** Unit vector of a heading in the PlayerState convention (dx = sin, dz = cos). */
const dirOf = (heading: number) => ({ x: Math.sin(heading), z: Math.cos(heading) });

/** Where the camera looks (from the camera towards the target) for a yaw. */
const viewOf = (yaw: number) => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) });
/** Screen right of that view on the ground (view × up). */
const rightOf = (yaw: number) => ({ x: Math.cos(yaw), z: -Math.sin(yaw) });

describe('moveAxesOf', () => {
  it('maps the move actions and cancels opposite keys', () => {
    expect(moveAxesOf(holdingOf())).toEqual({ forward: 0, right: 0 });
    expect(moveAxesOf(holdingOf('move_forward'))).toEqual({ forward: 1, right: 0 });
    expect(moveAxesOf(holdingOf('move_back', 'move_left'))).toEqual({ forward: -1, right: -1 });
    expect(moveAxesOf(holdingOf('move_forward', 'move_back', 'move_right'))).toEqual({
      forward: 0,
      right: 1,
    });
    expect(moveAxesOf(holdingOf('move_left', 'move_right'))).toEqual({ forward: 0, right: 0 });
  });

  it('helpers', () => {
    expect(hasMove({ forward: 0, right: 0 })).toBe(false);
    expect(hasMove({ forward: 0, right: -1 })).toBe(true);
    expect(hasForward({ forward: 1, right: -1 })).toBe(true);
    expect(hasForward({ forward: -1, right: 0 })).toBe(false);
    expect(hasForward({ forward: 0, right: 1 })).toBe(false);
    expect(axesKey({ forward: 1, right: -1 })).toBe('1,-1');
  });
});

describe('localSteerAngle', () => {
  it('is null without keys and atan2(right, forward) otherwise', () => {
    expect(localSteerAngle({ forward: 0, right: 0 })).toBeNull();
    expect(localSteerAngle({ forward: 1, right: 0 })).toBe(0);
    expect(localSteerAngle({ forward: 0, right: 1 })).toBeCloseTo(Math.PI / 2);
    expect(localSteerAngle({ forward: -1, right: 0 })).toBeCloseTo(Math.PI);
    expect(localSteerAngle({ forward: 1, right: -1 })).toBeCloseTo(-Math.PI / 4);
  });
});

describe('steerHeading (all 8 directions for 4 camera yaws)', () => {
  const directions: Array<{ axes: MoveAxes; view: number; right: number }> = [
    { axes: { forward: 1, right: 0 }, view: 1, right: 0 },
    { axes: { forward: -1, right: 0 }, view: -1, right: 0 },
    { axes: { forward: 0, right: 1 }, view: 0, right: 1 },
    { axes: { forward: 0, right: -1 }, view: 0, right: -1 },
    { axes: { forward: 1, right: 1 }, view: Math.SQRT1_2, right: Math.SQRT1_2 },
    { axes: { forward: 1, right: -1 }, view: Math.SQRT1_2, right: -Math.SQRT1_2 },
    { axes: { forward: -1, right: 1 }, view: -Math.SQRT1_2, right: Math.SQRT1_2 },
    { axes: { forward: -1, right: -1 }, view: -Math.SQRT1_2, right: -Math.SQRT1_2 },
  ];
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 4]) {
    for (const { axes, view, right } of directions) {
      it(`yaw ${yaw.toFixed(2)} keys ${axesKey(axes)}`, () => {
        const local = localSteerAngle(axes);
        expect(local).not.toBeNull();
        const d = dirOf(steerHeading(yaw, local ?? 0));
        const v = viewOf(yaw);
        const r = rightOf(yaw);
        // Components along the camera's forward and right ground axes.
        expect(d.x * v.x + d.z * v.z).toBeCloseTo(view, 9);
        expect(d.x * r.x + d.z * r.z).toBeCloseTo(right, 9);
      });
    }
  }

  it('W walks away from the camera (default yaw 45°: camera south-east, walking north-west)', () => {
    const yaw = Math.PI / 4;
    const d = dirOf(steerHeading(yaw, 0));
    expect(d.x).toBeCloseTo(-Math.SQRT1_2);
    expect(d.z).toBeCloseTo(-Math.SQRT1_2);
  });
});
