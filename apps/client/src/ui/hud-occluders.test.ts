import { describe, expect, it } from 'vitest';
import { HUD_OCCLUDER_SELECTOR, collectHudOccluders, rectsOverlap } from './hud-occluders';

describe('HUD rectangles for the world label fade (M4.11 polish)', () => {
  it('counts a real overlap, not a shared edge', () => {
    const panel = { left: 10, top: 10, right: 110, bottom: 60 };
    expect(rectsOverlap(panel, { left: 100, top: 50, right: 140, bottom: 80 })).toBe(true);
    expect(rectsOverlap(panel, { left: 110, top: 20, right: 140, bottom: 40 })).toBe(false);
    expect(rectsOverlap(panel, { left: 20, top: 60, right: 40, bottom: 90 })).toBe(false);
    expect(rectsOverlap(panel, { left: 0, top: 0, right: 200, bottom: 200 })).toBe(true);
  });

  it('gives the banner of a place room on every side, where no plate stays, not even the own one', () => {
    const node = (left: number, banner: boolean) => ({
      getBoundingClientRect: () => ({
        left,
        top: 100,
        right: left + 50,
        bottom: 140,
        width: 50,
        height: 40,
      }),
      matches: () => banner,
    });
    const root = { querySelectorAll: () => [node(0, false), node(200, true)] };
    expect(collectHudOccluders(root as unknown as ParentNode)).toEqual([
      { left: 0, top: 100, right: 50, bottom: 140 },
      { left: 176, top: 76, right: 274, bottom: 164, clears: true },
    ]);
  });

  it('covers the translucent pieces the labels used to show through', () => {
    for (const piece of [
      '.nav-compass',
      // The distances hang below the compass box, so they need their own rectangle (M4.13).
      '.nav-compass__distance',
      '.chat',
      '.hud__panel',
      '.hud__version',
      '.hud-menu',
      '.travel-panel',
      '.quest-window',
      '.quest-tracker',
      '.quest-complete',
      '.discovery-toast--in',
      '.nav-banner--visible',
      // M4.20: a new window sets the attribute.
      '[data-hud-solid]',
    ]) {
      expect(HUD_OCCLUDER_SELECTOR).toContain(piece);
    }
    // The hidden status box stays a live region: it must never occlude.
    expect(HUD_OCCLUDER_SELECTOR).toContain('.hud__panel:not(.hud__info--off)');
  });
});
