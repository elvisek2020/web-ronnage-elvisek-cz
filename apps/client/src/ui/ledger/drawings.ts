/**
 * M6 (docs/milestones/M6-UI.md §4, §6): the drawings of the „Runová kniha“ windows: the linden leaf
 * (the working sign of the game), the coin, bronze corners and clasps (quest marks: quest-mark.ts). Own
 * drawings, SVG nodes, decorative (`aria-hidden`); colours in ledger.css.
 */
import { path, s } from './build';

/** Blade, veins and stem of the leaf on a 24 × 24 grid. */
export const LEAF =
  'M12 1.8C12.9 4.1 14.3 5 16 5.7L15.9 6.7 18.4 7.8 18.2 8.9 20.3 10.9 19.8 11.9 21.1 14.3 20.2 15.1 20.1 17.3C18.7 19.6 14.6 19.9 12 17.4 9.4 19.9 5.3 19.6 3.9 17.3L3.8 15.1 2.9 14.3 4.2 11.9 3.7 10.9 5.8 8.9 5.6 7.8 8.1 6.7 8 5.7C9.7 5 11.1 4.1 12 1.8Z';
export const VEINS =
  'M12 4.5V17M12 9.2L15.6 7.7M12 9.2L8.4 7.7M12 12.6L18 10.8M12 12.6L6 10.8M12 16.2L17.6 15.4M12 16.2L6.4 15.4';
export const STEM = 'M12 17C12 19.5 12.3 21 13.4 22.6';

export const svg = (viewBox: string, className: string, ...kids: Node[]): SVGSVGElement =>
  s('svg', { viewBox, class: className, 'aria-hidden': 'true', focusable: 'false' }, ...kids);

/** Leaf of empty pages, of the stamp and (coloured, M6.1) of the chapter twig and the rewards. */
export const leaf = (look?: 'gold' | 'green' | 'xp'): SVGSVGElement =>
  svg(
    '0 0 24 24',
    look ? `rl-leaf is-${look}` : 'rl-leaf',
    path(STEM, { class: 'rl-leaf__stem' }),
    path(LEAF, { class: 'rl-leaf__blade' }),
    path(VEINS, { class: 'rl-leaf__veins' }),
  );

/** Money: a coin with the leaf. */
export const coin = (): SVGSVGElement =>
  svg(
    '0 0 24 24',
    'rl-coin',
    s('circle', { cx: 12, cy: 12, r: 10, class: 'rl-coin__rim' }),
    s('circle', { cx: 12, cy: 12, r: 7.6, class: 'rl-coin__face' }),
    s(
      'g',
      { transform: 'translate(12 12) rotate(28) scale(.5) translate(-12 -11.5)' },
      path(LEAF, { class: 'rl-coin__leaf' }),
      path('M12 5V23M12 12L17 9.5M12 12L7 9.5', { class: 'rl-coin__vein' }),
    ),
  );

/** Points down at the end of a list that goes on (`scrollFade`). */
export const chevron = (): SVGSVGElement =>
  svg('0 0 24 12', 'rl-chevron', path('M4 2.5L12 9.5L20 2.5'));

const rivet = (cx: number, cy: number, r: number): SVGCircleElement =>
  s('circle', { cx, cy, r, class: 'rl-corner__rivet' });

export const corner = (place: 'tl' | 'tr' | 'bl' | 'br'): SVGSVGElement =>
  svg(
    '0 0 64 64',
    `rl-corner rl-corner--${place}`,
    path('M1 3H58L52 11H38C34 11 33 14 30 16C24 20 18 26 14 32C12 35 9 36 9 40V54L1 60Z', {
      class: 'rl-corner__shade',
    }),
    path('M1 1H58L52 9H38C34 9 33 12 30 14C24 18 18 24 14 30C12 33 9 34 9 38V52L1 58Z', {
      class: 'rl-corner__plate',
    }),
    path('M4 4H50M4 4V50', { class: 'rl-corner__shine' }),
    s(
      'g',
      { transform: 'translate(14.2 14.2) rotate(135) scale(.72) translate(-12 -11.5)' },
      path(LEAF, { class: 'rl-corner__leaf' }),
      path(VEINS, { class: 'rl-corner__veins' }),
    ),
    rivet(46, 5, 1.7),
    rivet(5, 46, 1.7),
  );

export const clasp = (side: 'l' | 'r'): SVGSVGElement =>
  svg(
    '0 0 44 32',
    `rl-clasp rl-clasp--${side}`,
    path('M6 3H38L42 8V19L36 31H8L2 19V8Z', { class: 'rl-corner__shade' }),
    path('M6 1H38L42 6V17L36 28H8L2 17V6Z', { class: 'rl-corner__plate' }),
    path('M8 3.5H36', { class: 'rl-corner__shine' }),
    path('M22 7l5 6-5 8-5-8z', { class: 'rl-clasp__rune' }),
    rivet(8, 10, 1.6),
    rivet(36, 10, 1.6),
  );

/** Shared gradients, once per layer (`fill: url('#rl-bronze')` in ledger.css). */
export function gradients(): SVGSVGElement {
  const gradient = (id: string, x2: number, stops: readonly [number, string][]) =>
    s(
      'linearGradient',
      { id, x1: 0, y1: 0, x2, y2: 1 },
      ...stops.map(([offset, color]) => s('stop', { offset, 'stop-color': color })),
    );
  return s(
    'svg',
    { class: 'rl-defs', 'aria-hidden': 'true', width: 0, height: 0 },
    s(
      'defs',
      {},
      gradient('rl-bronze', 0.7, [
        [0, '#f1d68e'],
        [0.28, '#b08c45'],
        [0.6, '#5f4a25'],
        [0.84, '#8f7238'],
        [1, '#cfae62'],
      ]),
      gradient('rl-gold-leaf', 0.4, [
        [0, '#fdeeb8'],
        [0.45, '#e6bf5c'],
        [1, '#a27a2e'],
      ]),
      gradient('rl-pale-leaf', 0.4, [
        [0, '#ffffff'],
        [0.5, '#d9d6c6'],
        [1, '#97927c'],
      ]),
      gradient('rl-green-leaf', 0.4, [
        [0, '#cfe08d'],
        [0.5, '#8fae52'],
        [1, '#4e6a2a'],
      ]),
    ),
  );
}
