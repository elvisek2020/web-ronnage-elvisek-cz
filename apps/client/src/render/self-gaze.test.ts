import { describe, expect, it } from 'vitest';
import type { Pose } from './interpolation';
import { SelfGaze } from './self-gaze';

const pose = (over: Partial<Pose> = {}): Pose => ({
  x: 0,
  z: 0,
  heading: 0,
  moving: false,
  ...over,
});
/** East of the character. */
const STONE = { x: 2, z: 0 };
const EAST = Math.PI / 2;

const settled = (gaze: SelfGaze, own: Pose) => {
  let drawn = own;
  for (let i = 0; i < 60; i += 1) drawn = gaze.apply(own, 0.05);
  return drawn.heading;
};

describe('SelfGaze (M6.1)', () => {
  it('turns to the object and looks on after the work', () => {
    const gaze = new SelfGaze();
    expect(gaze.apply(pose(), 0.05)).toEqual(pose());
    gaze.work(STONE);
    const first = gaze.apply(pose(), 0.05).heading;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(EAST);
    expect(settled(gaze, pose())).toBeCloseTo(EAST);
    gaze.work(null);
    expect(settled(gaze, pose())).toBeCloseTo(EAST);
  });

  it('follows the server again once it turns the character (a cast, a blow, a talk)', () => {
    const gaze = new SelfGaze();
    gaze.work(STONE);
    settled(gaze, pose());
    gaze.work(null);
    expect(gaze.apply(pose({ heading: Math.PI }), 0.05).heading).toBe(Math.PI);
    // And it does not look back when the heading returns.
    expect(gaze.apply(pose(), 0.05).heading).toBe(0);
  });

  it('waits for the last steps when the work begins on the way (a totem opens on arrival)', () => {
    const gaze = new SelfGaze();
    gaze.work(STONE);
    const walking = pose({ moving: true, heading: 0.4 });
    for (let i = 0; i < 10; i += 1) expect(gaze.apply(walking, 0.05).heading).toBe(0.4);
    expect(settled(gaze, pose({ heading: 0.4 }))).toBeCloseTo(EAST);
    // The next walk ends it as ever.
    gaze.apply(walking, 0.05);
    expect(settled(gaze, pose({ heading: 0.4 }))).toBe(0.4);
    // Closed before the character stood: it looks nowhere.
    gaze.work(STONE);
    gaze.apply(walking, 0.05);
    gaze.work(null);
    expect(settled(gaze, pose({ heading: 0.4 }))).toBe(0.4);
  });

  it('gives up when the character walks, and with a new self', () => {
    const gaze = new SelfGaze();
    gaze.work(STONE);
    settled(gaze, pose());
    expect(gaze.apply(pose({ moving: true }), 0.05).heading).toBe(0);
    gaze.work(STONE);
    gaze.clear();
    expect(gaze.apply(pose(), 0.05).heading).toBe(0);
  });
});
