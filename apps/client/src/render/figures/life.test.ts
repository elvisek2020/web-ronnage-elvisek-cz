import { describe, expect, it } from 'vitest';
import { Life, lidsAt } from './life';

/** The same chances every time. */
const chances = () => {
  let i = 0;
  return () => ((i = (i * 73 + 41) % 997), i / 997);
};

describe('Life', () => {
  it('shuts the lids for a moment and opens them again', () => {
    expect(lidsAt(-1)).toBe(0);
    expect(lidsAt(0.08)).toBe(1);
    expect(lidsAt(0.18)).toBeGreaterThan(0);
    expect(lidsAt(0.3)).toBe(0);
  });

  it('mostly looks at you, blinks several times a minute and never jumps in the body', () => {
    const life = new Life(chances());
    let [atYou, blinks, shut] = [0, 0, false];
    let last = life.step(0);
    for (let frame = 0; frame < 60 * 60; frame += 1) {
      const now = life.step(1 / 60);
      if (now.yaw === 0 && now.pitch === 0) atYou += 1;
      if (now.lids > 0.9 && !shut) blinks += 1;
      shut = now.lids > 0.9;
      expect(Math.abs(now.breath - last.breath)).toBeLessThan(0.05);
      expect(Math.abs(now.weight - last.weight)).toBeLessThan(0.05);
      last = now;
    }
    expect(atYou / 3600).toBeGreaterThan(0.6);
    expect(blinks).toBeGreaterThan(8);
    expect(blinks).toBeLessThan(35);
  });
});
