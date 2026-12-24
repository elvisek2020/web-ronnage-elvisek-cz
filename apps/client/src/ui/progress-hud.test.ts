import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeDocument, type FakeElement } from './admin/test-dom';
import { createProgressHud } from './progress-hud';

const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}${JSON.stringify(params)}` : key;

describe('level beside the name in the status box', () => {
  beforeEach(() => installFakeDocument());

  it('is hidden until the first progress, then follows every message', () => {
    const hud = createProgressHud(t);
    const level = hud.level as unknown as FakeElement;
    expect(level.hidden).toBe(true);
    expect(level.textContent).toBe('');
    hud.setProgress({ level: 3, xp: 40, xpToNext: 100, sp: 0 });
    expect(level.hidden).toBe(false);
    expect(level.textContent).toBe('ui.status_box.level{"level":3}');
    hud.setProgress({ level: 4, xp: 0, xpToNext: 200, sp: 1 });
    expect(level.textContent).toBe('ui.status_box.level{"level":4}');
    // At the cap too.
    hud.setProgress({ level: 20, xp: 0, xpToNext: 0, sp: 1 });
    expect(level.textContent).toBe('ui.status_box.level{"level":20}');
  });

  it('cuts a long name, never the level', () => {
    const css = readFileSync(new URL('./hud.css', import.meta.url), 'utf8');
    const rule = (selector: string) =>
      css.slice(css.indexOf(`\n${selector} {`)).split('}')[0] ?? '';
    expect(rule('.hud__identity > .hud__character')).toContain('text-overflow: ellipsis;');
    expect(rule('.hud__level')).toContain('flex: none;');
  });

  it('keeps the box clear of the compass and the banners in the middle', () => {
    const css = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
    const line =
      /max-width: max\((\d+)px, calc\(\(var\(--hud-width, 100vw\) - (\d+)px\) \/ 2 - (\d+)px\)\);/.exec(
        css('./hud.css'),
      );
    const [least, middle, rest] = (line ?? []).slice(1).map(Number) as [number, number, number];
    // Both banners: at most 440 px, on narrow widths 220 px free on each side.
    const banner = 'min(440px, calc(100vw / var(--ui-scale, 1) - 440px))';
    expect(css('./styles/events.css')).toContain(` width: ${banner};`);
    expect(css('./styles/maintenance.css')).toContain(`max-width: ${banner};`);
    for (let hud = 760; hud <= 2560; hud += 1) {
      // The column stands 12 px from the edge, the box has 10 px of padding on both sides.
      const right = 12 + 20 + Math.max(least, (hud - middle) / 2 - rest);
      expect(right).toBeLessThanOrEqual((hud - Math.min(440, hud - 440)) / 2 - 8);
      expect(right).toBeLessThanOrEqual((hud - Math.min(360, hud - 416)) / 2 - 8);
    }
  });
});
