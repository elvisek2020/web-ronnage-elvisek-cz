import { describe, expect, it } from 'vitest';
import { Pace } from './pace';

/** How often the stage gets less sharp over so many pictures. */
function drops(count: number, frameMs: (i: number) => number): number {
  const pace = new Pace();
  return Array.from({ length: count }, (_, i) => pace.slower(frameMs(i))).filter(Boolean).length;
}

describe('sharpness of the stage', () => {
  it('stays on a display with sixty, a hundred and twenty or thirty pictures a second', () => {
    expect(drops(1000, () => 16.7)).toBe(0);
    expect(drops(1000, () => 8.3)).toBe(0);
    // The low power mode of an iPad: 33.3 ms, now and then a picture late.
    expect(drops(1000, (i) => (i % 40 === 0 ? 50 : 33.3 + (i % 3) - 1))).toBe(0);
  });

  it('goes on a device that misses its pictures', () => {
    expect(drops(95, (i) => (i % 2 ? 16.7 : 33.3))).toBe(1);
    expect(drops(95, () => 50)).toBe(1);
    expect(drops(60, () => 50)).toBe(0);
  });
});
