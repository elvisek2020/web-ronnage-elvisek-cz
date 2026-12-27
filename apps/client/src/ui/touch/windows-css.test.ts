/** M6.7: what the windows give to a finger (docs/modules/client-touch.md „Okna“), as far as it can be read in their sheets. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lengthOf, tokensOf } from '../../testing/css-lengths';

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

  it('P1: the line about the tide is a place to rest a finger on, and the buttons under it leave its words alone', () => {
    const css = read('styles/nav.css');
    const body = (selector: string) =>
      css.slice(css.indexOf(`${selector} {`)).match(/\{([^}]*)\}/)?.[1] ?? '';
    // The name above, 17 px with its gap, belongs to it and nothing moves.
    expect(body('html.is-touch .nav-minimap__tide')).toContain(
      'margin-top: -20px; padding-top: 20px;',
    );
    expect(body('html.is-touch .nav-minimap__tide:active')).toContain('color:');
    const shift = /translateY\((.+)\);/.exec(
      body(
        'html.is-touch .nav-minimap__tide:not([hidden]) ~ .nav-minimap__controls > .nav-minimap__button::before',
      ),
    )?.[1];
    const page = { width: 1373, height: 889 };
    const px = (text: string, scale: number) =>
      lengthOf(text, tokensOf('--tap: max(36px, calc(44px / var(--ui-scale, 1)));'), {
        ...page,
        scale,
      });
    for (const scale of [1, 1.15, 1.3, 1.4]) {
      // Button of 30 px, 3 px under the words, its place grown to `--tap`.
      const over = (px('var(--tap)', scale) - 30) / 2;
      expect(over - px(`${shift}`, scale), `${scale}`).toBeLessThanOrEqual(3);
    }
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
      'min(calc((100cqh - 153px) / 7.4), calc((100cqw - 295px) / 18.8)), 47px)',
    );
    const slot = (width: number, height: number) =>
      Math.min((height - 153) / 7.4, (width - 295) / 18.8, 47);
    // Room of the window: the page without the cluster (bar-size.test.ts) and 8 px, over the edge of a real iPad.
    for (const [width, height, cluster, least] of [
      [1373, 889, 211, 46.9],
      [1210, 702, 203, 46],
      [1180, 677, 197, 44],
    ] as const) {
      const place = slot(width, height - cluster);
      expect(place, `${width}`).toBeGreaterThan(least);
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
    const css = read('styles/skills.css');
    expect(css).toContain('html.is-touch .hud__skills { z-index: 5;');
    // It ends over the cluster, and on a low page it goes over the target frame for that.
    expect(css).toContain(
      'max-height: max(12em, calc(var(--hud-height) - var(--skills-at) - var(--cluster-top) - 8px));',
    );
  });

  it('over the large bar the deed of the shop still says what the thing does', () => {
    // 11″ (a room of 499 px) and mini (424): the count, the sum and the button left 60 px and nothing for the thing.
    const css = read('shop/shop.css');
    const at = css.indexOf('@container rl-room (min-width: 1001px) and (max-height: 520px) {');
    expect(at).toBeGreaterThan(0);
    const low = css.slice(at, css.indexOf('} }', at));
    expect(low).toContain('.deal-paper:not(.deal-paper--sale) .deal-kind { display: none;');
    // The purse, the price and what stays in one line, as in the narrow window.
    expect(low).toContain(
      '.deal-paper:not(.deal-paper--sale) .deal-sum:not([hidden]) { display: flex;',
    );
  });

  it('a bag that scrolls takes up and down from the finger', () => {
    expect(read('character-window/character-window.css')).toContain(
      'html.is-touch .character-window__grid.is-long > .inv-slot { touch-action: pan-y; }',
    );
  });
});
