/** R2.4: the words of the guardian who stands far to the north of the arena were half behind the banner of his own fight. */
import { describe, expect, it } from 'vitest';
import { downFrom, upFrom } from './shout-bubbles';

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

describe('words of whoever beat the character, behind the panel in the middle of the page', () => {
  const PANEL = { left: 400, right: 760, top: 300, bottom: 450 };

  it('go up until they stand over it, and stay there', () => {
    const up = upFrom(PANEL, words(500, 320), 0);
    expect(320 + 50 + up).toBeLessThan(PANEL.top);
    expect(upFrom(PANEL, words(500, 320 + up), up)).toBe(up);
  });

  it('stay where they are above it, below it and beside it', () => {
    expect(upFrom(PANEL, words(500, 200), 0)).toBe(0);
    expect(upFrom(PANEL, words(500, 460), 0)).toBe(0);
    expect(upFrom(PANEL, words(200, 320), 0)).toBe(0);
  });
});
