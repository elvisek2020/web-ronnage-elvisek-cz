import { afterEach, describe, expect, it } from 'vitest';
import { frameCap, isFrameDue, setFrameCap } from './frame-pace';

afterEach(() => setFrameCap(null));
/** Times of the pictures in a second of a screen with `hz` calls that come up to `jitterMs` off. */
const drawn = (hz: number, jitterMs = 0, fromMs = 5000) => {
  const times: number[] = [];
  for (let i = 0; i < hz; i += 1) {
    const at = fromMs + (i * 1000) / hz + (i % 2 === 0 ? jitterMs : -jitterMs);
    if (isFrameDue(at)) times.push(at);
  }
  return times;
};
const steps = (times: number[]) => times.slice(1).map((at, i) => Math.round(at - times[i]!));

describe('the pace of the pictures', () => {
  it('without a cap every call of the screen is a picture', () => {
    expect(frameCap()).toBeNull();
    expect(drawn(60)).toHaveLength(60);
  });

  it('30 a second are even steps on 60 and on 120, also when the calls are not exact', () => {
    for (const [hz, jitterMs] of [
      [60, 0],
      [120, 0],
      [60, 1.5],
    ] as const) {
      setFrameCap(null);
      setFrameCap(30);
      const times = drawn(hz, jitterMs);
      expect(times).toHaveLength(30);
      expect(Math.max(...steps(times)) - Math.min(...steps(times))).toBeLessThanOrEqual(1);
    }
  });

  it('stays even on a real screen, whose 60 is a little less and never exact', () => {
    for (const [hz, calls] of [
      [59.94, 2],
      [60.05, 2],
      [119.88, 4],
    ] as const) {
      setFrameCap(null);
      setFrameCap(30);
      const drawnCalls: number[] = [];
      for (let i = 0; i < hz * 60; i += 1)
        if (isFrameDue(5000 + (i * 1000) / hz + Math.sin(i * 7.3) * (hz > 100 ? 1 : 2)))
          drawnCalls.push(i);
      expect(new Set(drawnCalls.slice(1).map((call, i) => call - drawnCalls[i]!))).toEqual(
        new Set([calls]),
      );
    }
  });

  it('a screen that gives 30 itself (low power mode) keeps all of them', () => {
    setFrameCap(30);
    expect(drawn(30, 1)).toHaveLength(30);
  });

  it('everybody who asks about one call hears the same', () => {
    setFrameCap(30);
    expect([isFrameDue(1000), isFrameDue(1000), isFrameDue(1016.7), isFrameDue(1016.7)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it('goes on from now after a long frame, it never catches up', () => {
    setFrameCap(30);
    isFrameDue(1000);
    expect(isFrameDue(9000)).toBe(true);
    expect(isFrameDue(9016.7)).toBe(false);
    expect(isFrameDue(9033.3)).toBe(true);
  });
});
