/**
 * The large bar for fingers (docs/modules/client-touch.md „Velikost lišty“): the sheets themselves, worked out for every iPad and
 * every size of the interface. How it looks shows `tools/touch-check`.
 */
import { describe, expect, it } from 'vitest';
import { lengthOf, rulesOf, tokensOf, type SheetPage } from '../../testing/css-lengths';

const TOUCH = 'html.is-touch .screen--world';
const SHEETS = [
  'hud.css',
  'styles/gauges.css',
  'styles/hud-layout.css',
  'chat/chat.css',
  'touch/action-grid.css',
];
const upright = '(orientation: portrait)';
const tokensFor = ({ width, height }: SheetPage) =>
  tokensOf(
    '--tap: max(36px, calc(44px / var(--ui-scale, 1)));',
    ...SHEETS.map((sheet) => rulesOf(sheet, '.screen--world')),
    rulesOf('styles/gauges.css', '.combat-hud'),
    rulesOf('styles/hud-layout.css', 'html.is-touch .hud-menu:not(.basics)'),
    ...SHEETS.map((sheet) => rulesOf(sheet, TOUCH)),
    height > width ? rulesOf('styles/gauges.css', TOUCH, upright) : '',
  );
const reader = (page: SheetPage) => {
  const tokens = tokensFor(page);
  return (text: string) => lengthOf(text, tokens, page);
};
const LEFT = `${/left: (min\([\s\S]*?\));/.exec(rulesOf('styles/gauges.css', '.combat-hud'))?.[1]}`
  .replace('100%', 'var(--hud-width)')
  .replace('50%', 'var(--hud-width) / 2');

/** Pages of iPads (docs/milestones/M6.7.md §3) and the place on them before: 10 of 52 px at most, one row of four windows. */
const PAGES = {
  '13″': [1373, 889, 52],
  '13″ icon': [1376, 1000, 52],
  '12.9″': [1366, 960, 52],
  '11″': [1210, 702, 49.1],
  '11″ tabs': [1180, 677, 47.3],
  mini: [1133, 612, 44.6],
  '11″ upright': [834, 1078, 47.4],
  '13″ upright': [1032, 1240, 52],
  'mini upright': [744, 1000, 42.2],
} as const;
/** The place before at the other sizes of the interface, px of the screen. */
const BEFORE: Record<string, readonly [number, number, number]> = {
  // 0.8, 1.2, 1.4
  '13″': [44, 54.3, 50],
  '13″ icon': [44, 54.5, 50.1],
  '12.9″': [44, 53.9, 49.5],
  '11″': [44, 44.8, 68.9],
  '11″ tabs': [44, 62.4, 67.1],
  mini: [44, 62.4, 64.4],
  '11″ upright': [44, 47.2, 46.9],
  '13″ upright': [44, 58.8, 58.5],
  'mini upright': [43.5, 41.9, 41.7],
};
const ALL = Object.entries(PAGES).flatMap(([name, [width, height, before]]) =>
  [0.8, 1, 1.2, 1.4].map((scale, n) => {
    const page: SheetPage = { width, height, scale, safe: 20 };
    const least = n === 1 ? before : (BEFORE[name]?.[n === 0 ? 0 : n - 1] ?? 0);
    return { name: `${name} at ${scale}`, page, least, px: reader(page) };
  }),
);

describe('the bar for fingers', () => {
  it('has places of 78 px on a 13″ and 74 px on an 11″', () => {
    const slot = (width: number, height: number) =>
      reader({ width, height, safe: 20 })('var(--slot-size)');
    expect(slot(1366, 960)).toBe(78);
    expect(slot(1373, 889)).toBe(78);
    expect(slot(1210, 702)).toBeCloseTo(74, 0);
    expect(slot(1180, 677)).toBeCloseTo(71.3, 0);
    expect(slot(1133, 612)).toBeCloseTo(66.9, 0);
    // No step between them: a page 10 px wider never has a smaller place.
    for (let width = 1130; width < 1400; width += 10)
      expect(slot(width + 10, 900), `${width}`).toBeGreaterThanOrEqual(slot(width, 900));
  });

  it.each(ALL)('$name: larger than before, nothing to tap under 44 px', ({ page, least, px }) => {
    const { scale = 1 } = page;
    expect(px('var(--slot-size)') * scale).toBeGreaterThan(least * 1.04);
    for (const side of [
      'var(--slot-size)',
      'var(--page-switch) - 4px',
      'var(--menu-w)',
      'var(--menu-btn)',
      'var(--tap)',
      'var(--fold-w)',
    ])
      expect(px(side) * scale, side).toBeGreaterThan(43.9);
  });

  it.each(ALL)('$name: chat, bar, switch and windows stand side by side', ({ page, px }) => {
    const { width, scale = 1 } = page;
    const start = px(`${LEFT} - var(--cluster-left)`);
    const end = start + px('var(--bar-width) + var(--menu-block)');
    expect(px('var(--bar-width)')).toBeCloseTo(px('10.802 * var(--slot-size) + 2px'), 3);
    expect(end).toBeLessThanOrEqual(width / scale - 11.9);
    // Stacked, the chat stands over the cluster instead.
    const stacked = px('var(--cluster-stacked)') === 1;
    expect(start).toBeGreaterThan(stacked ? 7.9 : px('12px + var(--chat-line) + 15.9px'));
    expect(px('var(--chat-line)')).toBe(
      stacked ? px('var(--chat-w)') : px('213px + 19 * var(--roomy)'),
    );
    // The row of life ends with the switch, before the four buttons.
    expect(px('var(--row-width)')).toBeCloseTo(px('var(--bar-width) + var(--page-switch)'), 3);
  });

  it.each(ALL)('$name: over the line of experience, clear of both corners', ({ page, px }) => {
    const { height, scale = 1, safe = 0 } = page;
    // From the edge of the page: 14 px of the line over the edge the tablet keeps.
    const floor = px('var(--cluster-floor) + var(--safe-b) + var(--cluster-stacked) * 8');
    expect(floor).toBeGreaterThanOrEqual(14 + safe / scale + 5.9);
    const margin = /margin-bottom: (clamp\([\s\S]*?\));/.exec(
      rulesOf('styles/hud-layout.css', 'html.is-touch .hud-menu:not(.basics)'),
    )?.[1];
    const corner = 48 / scale;
    if (px('var(--menu-free)') < corner)
      expect(floor + px(`${margin}`)).toBeGreaterThanOrEqual(corner - 0.01);
    if (px(`${LEFT} - var(--cluster-left)`) < corner)
      expect(floor + px('var(--bar-pad) + 1px')).toBeGreaterThanOrEqual(corner - 0.01);
    // Windows keep more than half of the page.
    const room = height / scale - px('var(--cluster-top) + var(--safe-b) + 8px');
    expect(room).toBeGreaterThan((height / scale) * 0.55);
  });

  it.each(ALL)('$name: the round buttons stand over the windows and the row of life', ({ px }) => {
    const bottom = px('var(--grid-bottom)');
    const lift = px('var(--cluster-floor) + var(--cluster-stacked) * 8');
    // The word under a circle ends 13 px under it.
    expect(bottom).toBeGreaterThanOrEqual(lift + px('2 * var(--menu-btn) + var(--menu-air)') + 13);
    if (px('var(--grid-low)') === 0) expect(bottom).toBeGreaterThan(px('var(--cluster-top)'));
    // Low, they stand right of the end of that row.
    else
      expect(
        px(
          `var(--hud-width) - var(--grid-right) - 186 * var(--thumb) - (${LEFT} - var(--cluster-left)) - var(--row-width)`,
        ),
      ).toBeGreaterThan(5);
  });

  it('the open chat stands over the cluster and a row of effects, its button stays under it', () => {
    const open = (page: SheetPage, more = '') => {
      const tokens = tokensOf(
        ...[...tokensFor(page)].map(([name, value]) => `${name}: ${value};`),
        rulesOf(
          'chat/chat.css',
          'html.is-touch .screen--world:has(.hud__chat > .chat:not(.chat--collapsed))',
        ),
        more,
      );
      return (text: string) => lengthOf(text, tokens, page);
    };
    const PILL = 'var(--perf-h, 0px) + var(--left-floor) + var(--tap)';
    for (const [width, height, chat] of [
      [1373, 889, 400],
      [1210, 702, 320],
      [1133, 612, 320],
    ] as const)
      for (const perf of ['', '--perf-h: 80px;', '--perf-h: 113px;']) {
        const px = open({ width, height, safe: 20 }, perf);
        const foot = px('var(--left-floor) + var(--left-lift)');
        expect(foot).toBeGreaterThanOrEqual(px('var(--cluster-top) + var(--effect-row) + 7.9px'));
        expect(foot).toBeGreaterThanOrEqual(px(PILL) + 5.9);
        expect(px('var(--chat-w)')).toBe(chat);
        // The whole place of the line; its arrow is where it was.
        expect(px('var(--fold-w)')).toBe(px('var(--chat-line)'));
        expect(px('var(--fold-right)')).toBe(px('var(--chat-w) - var(--chat-line)'));
      }
    // Upright it is one box with its line, and the button a part of that.
    const px = open({ width: 834, height: 1078, safe: 20 });
    expect(px('var(--chat-lift)')).toBe(0);
    expect([px('var(--fold-w)'), px('var(--fold-right)')]).toEqual([44, 0]);
  });
});
