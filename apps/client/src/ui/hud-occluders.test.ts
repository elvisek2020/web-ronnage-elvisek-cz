import { describe, expect, it } from 'vitest';
import { HUD_OCCLUDER_SELECTOR, rectsOverlap } from './hud-occluders';

describe('HUD rectangles for the world label fade (M4.11 polish)', () => {
  it('counts a real overlap, not a shared edge', () => {
    const panel = { left: 10, top: 10, right: 110, bottom: 60 };
    expect(rectsOverlap(panel, { left: 100, top: 50, right: 140, bottom: 80 })).toBe(true);
    expect(rectsOverlap(panel, { left: 110, top: 20, right: 140, bottom: 40 })).toBe(false);
    expect(rectsOverlap(panel, { left: 20, top: 60, right: 40, bottom: 90 })).toBe(false);
    expect(rectsOverlap(panel, { left: 0, top: 0, right: 200, bottom: 200 })).toBe(true);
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
      '.quest-tracker:not(.is-covered)',
      '.quest-complete',
      '.discovery-toast--in',
      '.nav-banner--visible',
    ]) {
      expect(HUD_OCCLUDER_SELECTOR).toContain(piece);
    }
    // The hidden status box stays a live region: it must never occlude.
    expect(HUD_OCCLUDER_SELECTOR).toContain('.hud__panel:not(.hud__info--off)');
  });
});
