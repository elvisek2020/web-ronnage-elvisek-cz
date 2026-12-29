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
  'touch/skill-buttons.css',
];
const upright = '(orientation: portrait)';
const tokensFor = ({ width, height }: SheetPage) =>
  tokensOf(
    '--tap: max(36px, calc(44px / var(--ui-scale, 1)));',
    ...SHEETS.map((sheet) => rulesOf(sheet, '.screen--world')),
    rulesOf('styles/gauges.css', '.combat-hud'),
    ...SHEETS.map((sheet) => rulesOf(sheet, TOUCH)),
    height > width ? rulesOf('styles/gauges.css', TOUCH, upright) : '',
  );
const reader = (page: SheetPage) => {
  const tokens = tokensFor(page);
  return (text: string) => lengthOf(text, tokens, page);
};
/** Middle of the ten places. */
const LEFT =
  `${/left: ([^;]+);/.exec(rulesOf('styles/gauges.css', 'html.is-touch .combat-hud'))?.[1]}`.replace(
    '50%',
    'var(--hud-width) / 2',
  );
const MENU = rulesOf('styles/hud-layout.css', 'html.is-touch .hud-menu:not(.basics)').replace(
  /\s+/g,
  ' ',
);
/** The four window buttons: where they begin right of the bar, and the gap between their two columns. */
const MENU_AT = `${/margin-left: ([^;]+);/.exec(MENU)?.[1]}`;
const MENU_GAP = `${/ gap: var\(--menu-air\) ([^;]+);/.exec(MENU)?.[1]}`;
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

  it.each(ALL)('$name: as large as before the bar stood in the middle', ({ page, px }) => {
    const { width, scale = 1 } = page;
    const tap = Math.max(36, 44 / scale);
    const roomy = Math.min(1, Math.max(0, (width / scale - 1210) / 156));
    const block = 4 + Math.max(tap, 46 + 6 * roomy) + 8 + 6 * roomy + 5 + roomy;
    const beside = px('var(--cluster-stacked)') === 1 ? 20 : 253 + 64 * roomy;
    const windows = 2 * Math.max(tap, 46 + 18 * roomy);
    const before = (width / scale - block - beside - windows - 2) / 10.802;
    expect(px('var(--slot-size)')).toBeGreaterThanOrEqual(
      Math.min(78, before, px('var(--hud-height) * 0.115')) - 0.01,
    );
  });

  it.each(ALL)('$name: the bar stands in the middle of the page, all beside it fits', (one) => {
    const { page, px } = one;
    const { width, scale = 1 } = page;
    const start = px(`${LEFT} - var(--cluster-left)`);
    const row = px('var(--row-width)');
    // The medallion is the middle of the row of life, which is as wide as the bar with its switch.
    expect(start + row / 2).toBeCloseTo(width / scale / 2, 3);
    expect(row).toBeCloseTo(px('var(--bar-width) + var(--page-switch)'), 3);
    expect(px('var(--bar-width)')).toBeCloseTo(px('10.802 * var(--slot-size) + 2px'), 3);
    expect(px('var(--cluster-side)')).toBeCloseTo(start, 3);

    const first = start + px(`var(--bar-width) + ${MENU_AT}`);
    const second = first + px(`var(--menu-w) + ${MENU_GAP}`);
    const end = second + px('var(--menu-w)');
    if (px('var(--cluster-stacked)') === 1) {
      // The chat stands over it. A pair of buttons at each end, 8 px from the bar and from the edge at least.
      expect(px('var(--chat-line)')).toBe(px('var(--chat-w)'));
      expect(first).toBeGreaterThan(7.9);
      expect(first + px('var(--menu-w)')).toBeLessThan(start - 7.9);
      expect(second).toBeGreaterThan(start + row + 7.9);
      expect(end).toBeCloseTo(width / scale - first, 3);
    } else {
      expect(px('var(--chat-line)')).toBeGreaterThan(150.9);
      // Up to the bar and 16 px of air, never wider than the open chat.
      const air = start - px('12px + var(--chat-line)');
      if (px('var(--chat-line)') < px('var(--chat-w)')) expect(air).toBeCloseTo(16, 3);
      else expect(air).toBeGreaterThan(15.9);
      expect(first).toBeGreaterThan(start + row + 7.9);
      expect(second - first).toBeCloseTo(px('var(--menu-w) + var(--menu-air)'), 3);
      // The corner of iPadOS stays free.
      expect((width / scale - end) * scale).toBeGreaterThan(47.9);
    }
  });

  it.each(ALL)('$name: a slim line of experience, clear of the swipes of iPadOS', (one) => {
    const { page, px } = one;
    const { height, scale = 1, safe = 0 } = page;
    const line = rulesOf('hud.css', 'html.is-touch .xpbar');
    const LINE = 14;
    expect(line).toContain(`height: ${LINE}px;`);
    // Its words stand in the middle of it, as with a mouse (the owner, 28 Dec 2026).
    expect(line).not.toMatch(/padding|text-align/);
    expect(rulesOf('hud.css', '.xpbar')).toContain('text-align: center;');

    // From the edge of the page. A swipe home begins in its lowest 10 px (measured in the simulator); 20 px are the system's.
    const floor = px('var(--cluster-floor) + var(--safe-b) + var(--cluster-stacked) * 8');
    expect(floor).toBeGreaterThan(LINE + 5.9);
    expect(floor * scale).toBeGreaterThan(safe + 4.7);
    expect((floor + px('var(--bar-pad) + 1px')) * scale).toBeGreaterThan(safe + 11);
    // Stacked, the bar and the buttons at its ends stand over both corners.
    if (px('var(--cluster-stacked)') === 1) expect(floor * scale).toBeGreaterThan(47.9);
    // Windows keep more than half of the page.
    const room = height / scale - px('var(--cluster-top) + var(--safe-b) + 8px');
    expect(room).toBeGreaterThan((height / scale) * 0.55);
  });

  it('the number of the line has a dark edge all around: left of the middle it mostly lies on the gold', () => {
    const label = rulesOf('hud.css', 'html.is-touch .xpbar__label');
    expect(label.match(/0 0 [23]px rgb\(0 0 0 \/ (?:9\d|100)%\)/g)?.length).toBeGreaterThan(1);
  });

  it.each(ALL)(
    '$name: a finger that lands under the bar does not send the character away',
    (one) => {
      const { page, px } = one;
      const under = rulesOf('styles/gauges.css', 'html.is-touch .combat-hud::after');
      const of = (name: string) => px(`${new RegExp(`${name}: ([^;]+);`).exec(under)?.[1]}`);
      expect(under).toContain('pointer-events: auto;');
      expect(under).toContain('top: 100%;');
      // From the bar down to the line of experience, 14 px high at the edge of the page.
      const floor = px('var(--cluster-floor) + var(--safe-b) + var(--cluster-stacked) * 8');
      expect(of('height')).toBeCloseTo(floor - 14, 3);
      // Under everything of the row: places, switch and window buttons.
      const first = px(`var(--bar-width) + ${MENU_AT}`);
      const second = first + px(`var(--menu-w) + ${MENU_GAP}`);
      expect(of('left')).toBeLessThan(Math.min(0, first) + 0.01);
      const end = of('left') + of('width');
      expect(end).toBeGreaterThan(second + px('var(--menu-w)') - 0.01);
      // The corners belong to the thumbs and to iPadOS.
      const start = px(`${LEFT} - var(--cluster-left)`);
      expect(start + of('left')).toBeGreaterThan(7.9);
      expect(start + end).toBeLessThan(page.width / (page.scale ?? 1) - 7.9);
    },
  );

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

  /** Upright with a large interface the chat ends where the button would stand: there it stays as near as it was. */
  const NEAR = ['11″ upright at 1.4', 'mini upright at 1.4'];

  it.each(ALL)('$name: three skills on the arc of the thumb', (one) => {
    const { name: pageName, page, px } = one;
    const width = page.width / (page.scale ?? 1);
    const thumb = px('var(--thumb)');
    const size = 77 * thumb;
    const place = (n: number) => {
      const rule = rulesOf('touch/skill-buttons.css', `.round--p${n}`);
      const of = (name: string) => px(`${new RegExp(`${name}: ([^;]+);`).exec(rule)?.[1]}`);
      return { right: of('right'), bottom: of('bottom') };
    };
    const skills = [1, 2, 3].map(place);
    const isThere = skills.map(({ right }) => right < width);
    // No room beside the minimap: they leave the page, the places on the bar work.
    if (px('var(--grid-beside)') === 1) {
      expect(isThere).toEqual([false, false, false]);
      return;
    }
    // Two of them are always there, the third where the tracked quests keep their room.
    expect(isThere).toEqual([true, true, px('var(--grid-third)') === 1]);
    /** Middle of a round button from the lower right corner of the group. */
    const middle = (from: number, up: number, wide: number) => [from + wide / 2, up + wide / 2];
    const apart = ([ax = 0, ay = 0]: number[], [bx = 0, by = 0]: number[]) =>
      Math.hypot(ax - bx, ay - by);
    const middles = skills.map(({ right, bottom }) => middle(right, bottom, size));
    const isNear = NEAR.includes(pageName);
    middles.forEach((own, n) => {
      if (!isThere[n]) return;
      // The thumb that attacks lies over its neighbours too: it must not cast by accident (a note of the owner).
      const [first, air] = [n === 0, isNear ? 82 : 98];
      const attack = middle(0, 0, 101 * thumb);
      expect(apart(own, attack) - size / 2 - 50.5 * thumb).toBeGreaterThan(
        (first ? air : 98) * thumb,
      );
      const take = middle(109 * thumb, 5 * thumb, size);
      expect(apart(own, take) - size).toBeGreaterThan((first && isNear ? 9.5 : 20) * thumb);
      const next = middle(7 * thumb, 118 * thumb, size);
      expect(apart(own, next) - size).toBeGreaterThan(20 * thumb);
      for (const other of middles.slice(0, n))
        expect(apart(own, other) - size).toBeGreaterThan((isNear ? 9.5 : 20) * thumb);
    });
    expect(size * (page.scale ?? 1)).toBeGreaterThan(43.9);
    // The word of the first one ends over the row of life, whose end it may reach over on a large page.
    expect(px('var(--grid-bottom)') + skills[0]!.bottom - 13).toBeGreaterThan(
      px('var(--cluster-top)'),
    );
    // The tracked quests end over the highest of them.
    const highest = isThere[2] ? skills[2]! : skills[1]!;
    const top = px('var(--grid-bottom)') + highest.bottom + size;
    expect(px('var(--topright-floor)')).toBeCloseTo(top + 8, 3);
    if (isThere[2])
      expect(px('var(--hud-height) - var(--topright-bottom)') - top - 8).toBeGreaterThan(119.9);
    // The own character stands in the middle of the page, upright far above.
    if (page.height > page.width) return;
    const left = width - px('var(--grid-right)') - skills[0]!.right - size;
    expect(left).toBeGreaterThan(width / 2 + 40);
  });

  it.each(ALL)('$name: the first skill never goes further over the chat', ({ page, px }) => {
    const atStone = tokensOf(
      ...[...tokensFor(page)].map(([name, value]) => `${name}: ${value};`),
      rulesOf(
        'touch/action-grid.css',
        'html.is-touch .screen--world:has(.travel-panel:not([hidden])):not( :has(.character-window:not([hidden]), .hud__skills:not([hidden])) )',
      ),
    );
    expect(atStone.get('--topright-floor')).toBe('0px');
    for (const read of [px, (text: string) => lengthOf(text, atStone, page)]) {
      const thumb = read('var(--thumb)');
      const right = read('var(--p1-right)');
      const left = read('var(--hud-width) - var(--grid-right)') - right - 77 * thumb;
      // It stands clear of the chat, whose button to fold it is at that end, or where it always stood.
      if (right > 178 * thumb + 0.01)
        expect(left).toBeGreaterThan(12 + read('var(--chat-w)') + 7.9);
      expect(right).toBeGreaterThan(178 * thumb - 0.01);
      expect(right).toBeLessThan(196 * thumb + 0.01);
      // On its side a tablet has room for the whole distance.
      if (page.width > page.height) expect(right).toBeCloseTo(196 * thumb, 3);
    }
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
      [1373, 889, 360],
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
