/** R2.4: the words of the guardian who stands far to the north of the arena were half behind the banner of his own fight. */
import { describe, expect, it } from 'vitest';
import { downFrom } from './shout-bubbles';

const BANNER = { left: 400, right: 740, top: 52, bottom: 118 };
const words = (left: number, top: number) => ({ left, right: left + 160, top, bottom: top + 50 });

describe('words over a head near the banner of the fight', () => {
  it('go down until they stand under it, and stay there', () => {
    const down = downFrom(BANNER, words(500, 90), 0);
    expect(90 + down).toBeGreaterThan(BANNER.bottom);
    // Over it they would run out of the page.
    expect(-30 + downFrom(BANNER, words(500, -30), 0)).toBe(90 + down);
    // Measured again where they are now: no step more, none back.
    expect(downFrom(BANNER, words(500, 90 + down), down)).toBe(down);
  });

  it('go back up as soon as there is room, beside it and below it', () => {
    // He came nearer: 28 px less are enough.
    expect(downFrom(BANNER, words(500, 150), 32)).toBe(4);
    expect(downFrom(BANNER, words(500, 200), 32)).toBe(0);
    expect(downFrom(BANNER, words(200, 90), 0)).toBe(0);
    expect(downFrom(BANNER, words(760, 90), 12)).toBe(0);
  });
});
