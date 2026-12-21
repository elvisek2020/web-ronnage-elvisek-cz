import { describe, expect, it } from 'vitest';
import {
  bearingTo,
  circleToWorld,
  clampToRadius,
  clampToZone,
  headingOnScreen,
  projectToCircle,
  screenToWorld,
  wrapPi,
  wrapTau,
  worldToScreen,
  type CircleView,
} from './geometry';

const close = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 9);

describe('angles', () => {
  it('wraps into [0, 2π) and [−π, π)', () => {
    close(wrapTau(-Math.PI / 2), (3 * Math.PI) / 2);
    close(wrapTau(5 * Math.PI), Math.PI);
    expect(wrapTau(0)).toBe(0);
    close(wrapPi(Math.PI), -Math.PI);
    close(wrapPi((3 * Math.PI) / 2), -Math.PI / 2);
  });

  it('measures bearings clockwise from north (−z)', () => {
    close(bearingTo(10, 10, 10, 0), 0); // north
    close(bearingTo(10, 10, 20, 10), Math.PI / 2); // east
    close(bearingTo(10, 10, 10, 20), Math.PI); // south
    close(bearingTo(10, 10, 0, 10), (3 * Math.PI) / 2); // west
    expect(bearingTo(1, 1, 1, 1)).toBe(0);
  });
});

describe('map projection', () => {
  it('is north-up without rotation (x right, z down)', () => {
    expect(worldToScreen(3, 4, 0)).toEqual({ sx: 3, sy: 4 });
  });

  it('puts the camera forward direction up in rotating mode', () => {
    for (const bearing of [0, 0.4, Math.PI / 2, 2.5, Math.PI, 4, 5.9]) {
      // Camera forward = (sin b, −cos b) in x/z.
      const { sx, sy } = worldToScreen(Math.sin(bearing), -Math.cos(bearing), bearing);
      close(sx, 0);
      close(sy, -1);
    }
  });

  it('looking east shows north on the left', () => {
    const { sx, sy } = worldToScreen(0, -1, Math.PI / 2);
    close(sx, -1);
    close(sy, 0);
  });

  it('screenToWorld inverts worldToScreen', () => {
    for (const bearing of [0, 1, 2.2, -0.7, 6]) {
      const s = worldToScreen(7.5, -3.25, bearing);
      const w = screenToWorld(s.sx, s.sy, bearing);
      close(w.dx, 7.5);
      close(w.dz, -3.25);
    }
  });

  it('turns the self arrow with the map', () => {
    close(headingOnScreen(Math.PI, 0), 0); // facing north (−z) on a north-up map → up
    close(headingOnScreen(Math.PI / 2, 0), Math.PI / 2); // facing east → right
    close(headingOnScreen(Math.PI / 2, Math.PI / 2), 0); // facing east, camera east → up
  });
});

describe('round view', () => {
  const view: CircleView = { centerX: 100, centerZ: 50, bearing: 0, radiusM: 40, radiusPx: 80 };

  it('projects metres to pixels around the centre', () => {
    expect(projectToCircle(view, 110, 40)).toEqual({ sx: 20, sy: -20 });
  });

  it('maps a click back to the world, ignoring clicks outside the circle', () => {
    expect(circleToWorld(view, 20, -20)).toEqual({ x: 110, z: 40 });
    expect(circleToWorld(view, 79, 0)).not.toBeNull();
    expect(circleToWorld(view, 60, 60)).toBeNull();
    expect(circleToWorld({ ...view, radiusPx: 0 }, 0, 0)).toBeNull();
  });

  it('round-trips with rotation', () => {
    const turned = { ...view, bearing: 2.1 };
    const p = projectToCircle(turned, 87, 61);
    const back = circleToWorld(turned, p.sx, p.sy);
    close(back?.x ?? NaN, 87);
    close(back?.z ?? NaN, 61);
  });

  it('clamps far marks onto the rim', () => {
    expect(clampToRadius(3, 4, 10)).toEqual({ sx: 3, sy: 4, clamped: false });
    const c = clampToRadius(30, 40, 10);
    close(c.sx, 6);
    close(c.sy, 8);
    expect(c.clamped).toBe(true);
  });

  it('keeps points inside the zone', () => {
    expect(clampToZone(-5, 300, 256, 256)).toEqual({ x: 0, z: 255.99 });
  });
});
