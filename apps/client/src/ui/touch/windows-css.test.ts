/** M6.7: what the windows give to a finger (docs/modules/client-touch.md „Okna“), as far as it can be read in their sheets. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (file: string) =>
  readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');

describe('windows for a finger', () => {
  it('nothing to press is lower than `--tap`', () => {
    const common = read('touch/touch.css');
    for (const name of [
      '.button:not(.hud__menu-button)',
      '.field__input',
      '.tabs__tab',
      '.rl-btn',
      '.rl-tab',
      '.rl-filter',
      '.rl-link',
    ])
      // prettier-ignore
      expect(common, name).toMatch(
        new RegExp(
          `html\\.is-touch ${name.replace(/[.()]/g, '\\$&')}[^{}]*\\{[^}]*min-height: var\\(--tap\\)`,
        ),
      );
  });

  it('in the settings the text never reacts, only the switch', () => {
    const css = read('styles/settings-tabs.css');
    const labels = 'html.is-touch .settings--tabbed :is(label.settings__toggle, .settings__option)';
    expect(css).toContain(`${labels} { pointer-events: none; }`);
    expect(css).toContain(`${labels} > input { pointer-events: auto; }`);
  });

  it('the character window is as large on an 11″ as on a 13″, left of the round buttons', () => {
    const css = read('character-window/character-window.css');
    expect(css).toContain(
      'min(calc((100cqh - 157px) / 7.4), calc((100cqw - 295px) / 18.8)), 47px)',
    );
    const slot = (width: number, height: number) =>
      Math.min((height - 157) / 7.4, (width - 295) / 18.8, 47);
    // Room of the window: the page without the bar and the row of life (166 px).
    for (const [width, height] of [
      [1373, 889],
      [1210, 702],
      [1180, 677],
    ] as const) {
      // prettier-ignore
      const place = slot(width, height - 166);
      expect(place, `${width}`).toBeGreaterThan(46.9);
      expect(18.8 * place + 87).toBeLessThanOrEqual(width - 200);
    }
  });

  it('the hover of the last tap leaves no tick on a thing that was taken out of the sale list', () => {
    const css = read('shop/shop.css');
    expect(css).toContain(
      'html.is-touch .shop-grid.is-listing .shop-cell:not(.is-in, :active) .shop-cell__tick { border-color: #d8c391; color: transparent; }',
    );
  });

  it('the skill book lies over the round buttons (z-index 4), else they cover its × in a small room', () => {
    expect(read('styles/skills.css')).toContain('html.is-touch .hud__skills { z-index: 5; }');
  });

  it('a bag that scrolls takes up and down from the finger', () => {
    expect(read('character-window/character-window.css')).toContain(
      'html.is-touch .character-window__grid.is-long > .inv-slot { touch-action: pan-y; }',
    );
  });
});
