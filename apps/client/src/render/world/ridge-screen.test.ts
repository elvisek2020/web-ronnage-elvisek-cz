import { describe, expect, it } from 'vitest';
import { ridgeScreenOf, type ScreenBox } from './ridge-screen';

/** A ridge 60 m high along z 1024 with a pass 16 m high at x 484–516. */
const field = (x: number, z: number) =>
  Math.abs(z - 1024) > 16 ? 5 : x >= 484 && x <= 516 ? 16 : 60;
const screen = ridgeScreenOf(1024, 1536, field)!;
const lake: ScreenBox = { x0: 400, x1: 620, z0: 380, z1: 500, top: 6 };
const town: ScreenBox = { x0: 400, x1: 730, z0: 1180, z1: 1450, top: 48 };

describe('ridge screen (M6.3)', () => {
  it('hides the old land from the town, also behind the low pass', () => {
    expect(screen.hides({ x: 520, y: 10, z: 1330 }, lake)).toBe(true);
    // Higher than the floor of the pass: the lake may show through it.
    expect(screen.hides({ x: 500, y: 34, z: 1330 }, lake)).toBe(false);
    expect(screen.hides({ x: 900, y: 34, z: 1330 }, { ...lake, x0: 700, x1: 760 })).toBe(true);
  });

  it('hides the town from the old land', () => {
    expect(screen.hides({ x: 800, y: 20, z: 500 }, { ...town, x0: 700 })).toBe(true);
    // From the crater rim one looks over the ridge; in the pass and on the ridge everything counts.
    expect(screen.hides({ x: 800, y: 120, z: 900 }, town)).toBe(false);
    expect(screen.hides({ x: 500, y: 20, z: 1024 }, town)).toBe(false);
  });

  it('never hides anything on the side of the eye', () => {
    expect(screen.hides({ x: 520, y: 10, z: 1330 }, town)).toBe(false);
    expect(screen.hides({ x: 520, y: 10, z: 600 }, lake)).toBe(false);
    expect(screen.hides({ x: 520, y: 10, z: 1330 }, { ...lake, z1: 1010 })).toBe(false);
  });

  it('exists only for a zone with land beyond the ridge', () => {
    expect(ridgeScreenOf(1024, 1024, field)).toBeNull();
  });
});
