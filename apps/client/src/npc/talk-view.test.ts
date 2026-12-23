import { describe, expect, it } from 'vitest';
import { talkShift, type Box } from './talk-view';

const moved = (pair: Box, windowTop: number, width: number) => {
  const { x, y } = talkShift(pair, windowTop, width);
  return {
    top: pair.top - y,
    bottom: pair.bottom - y,
    middle: (pair.left + pair.right) / 2 - x,
  };
};

describe('talkShift', () => {
  it('stands both above the window, whoever is lower on the screen', () => {
    // [person south-west of the character, person behind the character] × [1280 × 720, 1920 × 1080]
    for (const [pair, windowTop, width] of [
      [{ left: 560, right: 640, top: 300, bottom: 455 }, 236, 1280],
      [{ left: 830, right: 960, top: 470, bottom: 690 }, 415, 1920],
      [{ left: 960, right: 1090, top: 330, bottom: 545 }, 415, 1920],
    ] as const) {
      const at = moved(pair, windowTop, width);
      expect(at.bottom).toBeLessThanOrEqual(windowTop - 28);
      expect(at.top).toBeGreaterThan(40);
      expect(at.middle).toBeCloseTo(width / 2, 0);
    }
  });

  it('leaves more air under the feet where there is room', () => {
    const small = { left: 1200, right: 1320, top: 600, bottom: 760 };
    expect(moved(small, 900, 2560).bottom).toBeLessThan(900 - 150);
  });

  it('keeps the feet free even when the pair is taller than the band', () => {
    const tall = { left: 0, right: 100, top: 100, bottom: 500 };
    expect(moved(tall, 300, 1280).bottom).toBe(272);
  });
});
