/**
 * M6 (docs/milestones/M6-UI.md §4, §6): the drawings of the „Runová kniha“ windows: the linden leaf
 * (the working sign of the game), the coin, the quest marks, bronze corners and clasps. Own
 * drawings, SVG nodes, decorative (`aria-hidden`); colours in ledger.css.
 */
import type { NpcMark } from '../../npc/contracts';
import { path, s } from './build';

const LEAF =
  'M12 1.8C12.9 4.1 14.3 5 16 5.7L15.9 6.7 18.4 7.8 18.2 8.9 20.3 10.9 19.8 11.9 21.1 14.3 20.2 15.1 20.1 17.3C18.7 19.6 14.6 19.9 12 17.4 9.4 19.9 5.3 19.6 3.9 17.3L3.8 15.1 2.9 14.3 4.2 11.9 3.7 10.9 5.8 8.9 5.6 7.8 8.1 6.7 8 5.7C9.7 5 11.1 4.1 12 1.8Z';
const VEINS =
  'M12 4.5V17M12 9.2L15.6 7.7M12 9.2L8.4 7.7M12 12.6L18 10.8M12 12.6L6 10.8M12 16.2L17.6 15.4M12 16.2L6.4 15.4';
const STEM = 'M12 17C12 19.5 12.3 21 13.4 22.6';

const svg = (viewBox: string, className: string, ...kids: Node[]): SVGSVGElement =>
  s('svg', { viewBox, class: className, 'aria-hidden': 'true', focusable: 'false' }, ...kids);

/** Outline leaf of empty pages and of the stamp. */
export const leaf = (): SVGSVGElement =>
  svg(
    '0 0 24 24',
    'rl-leaf',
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

const PETAL = 'M0 0C3.8-2.2 4.6-6.6 0-10-4.6-6.6-3.8-2.2 0 0Z';

/** A leaf hanging tip down, so it also points at the person below. */
const hanging = (className: string, scale: number, dy: number): SVGGElement =>
  s(
    'g',
    {
      class: className,
      transform: `translate(20 ${20 + dy}) scale(${scale}) rotate(180) translate(-12 -11.5)`,
    },
    path(STEM, { class: 'qm__stem' }),
    path(LEAF, { class: 'qm__blade' }),
    path('M12 4.5V17M12 10.5L16.6 8.3M12 10.5L7.4 8.3M12 14.7L17.2 13M12 14.7L6.8 13', {
      class: 'qm__veins',
    }),
  );

function rays(): string {
  return Array.from({ length: 8 }, (_, index) => {
    const angle = (index * Math.PI) / 4;
    const at = (radius: number) =>
      `${(20 + radius * Math.cos(angle)).toFixed(2)} ${(20 + radius * Math.sin(angle)).toFixed(2)}`;
    return `M${at(16.2)}L${at(19)}`;
  }).join('');
}

/** Quest marks: the shape alone tells the state, the colour only helps. */
export function questMark(kind: NpcMark): SVGSVGElement {
  const parts: Record<NpcMark, () => Node[]> = {
    main: () => [hanging('qm__leaf', 1.35, 3), path('M20 .8l4 5-4 5-4-5z', { class: 'qm__rune' })],
    side: () => [hanging('qm__leaf', 1.35, 0)],
    active: () => [hanging('qm__leaf qm__leaf--line', 1.15, 0)],
    soon: () => [
      s(
        'g',
        { transform: 'translate(20 19)' },
        path('M0-11C5-7 6 2 0 11-6 2-5-7 0-11Z', { class: 'qm__bud' }),
        path('M0 11V15M0-6V6', { class: 'qm__budline' }),
      ),
    ],
    daily: () => [
      s(
        'g',
        { transform: 'translate(20 20) scale(1.45)' },
        ...[0, 72, 144, 216, 288].map((angle) =>
          path(PETAL, { class: 'qm__petal', transform: `rotate(${angle})` }),
        ),
        s('circle', { r: 2.6, class: 'qm__heart' }),
      ),
    ],
    ready: () => [
      path(rays(), { class: 'qm__rays' }),
      s('circle', { cx: 20, cy: 20, r: 13.6, class: 'qm__ring' }),
      hanging('qm__leaf', 0.92, -0.5),
    ],
  };
  return svg('0 0 40 40', `qm qm--${kind}`, ...parts[kind]());
}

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
    ),
  );
}
