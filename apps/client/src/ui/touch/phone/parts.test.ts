/**
 * The places of the phone (docs/modules/client-phone.md), worked out from its sheets for every page sideways: nothing to tap is under 44 px,
 * what stands there all the time does not touch, and the own character stays free. That every part of the screen has a place at all asks the
 * client trace (`testing/app-trace.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import { lengthOf, rulesOf, tokensOf, type SheetPage } from '../../../testing/css-lengths';
import { PHONE_PARTS, withoutPlace } from './parts';

const SHEETS = ['touch/phone/phone.css', 'touch/phone/phone-lanes.css'];
/** The page without what the phone keeps for itself: left and right, at the bottom (tools/touch-check/phone.mjs). */
const PAGES = {
  'Safari with tabs': [956, 330, 62, 20],
  Safari: [956, 380, 62, 20],
  'icon on the home screen': [956, 440, 62, 20],
  'small iPhone': [812, 325, 47, 20],
  Android: [800, 312, 0, 0],
  'small iPhone with tabs': [844, 280, 47, 20],
  'the smallest iPhone with tabs': [812, 265, 47, 20],
  'iPhone SE': [667, 331, 0, 0],
  'small Android': [640, 360, 0, 0],
  'small Android with the bars of its browser': [640, 280, 0, 0],
} as const;
const LOW = '(height < 312px)';
/** What the sheets say of small pages only. */
const SMALL = [
  ['(width < 680px)', SHEETS, (width: number) => width < 680],
  ['(width < 830px)', SHEETS.slice(0, 1), (width: number) => width < 830],
  [LOW, SHEETS, (_: number, height: number) => height < 312],
] as const;

const SCREEN = 'html.is-phone .screen--world';
const IN_FIGHT = `${SCREEN}:has(.hud__target:not([hidden]))`;
const SHORT_WORD = `${IN_FIGHT}:has(:is(.hud__notice, .hud__toast):not([hidden]))`;
interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const layout = ([page, height, sides, safe]: readonly [number, number, number, number]) => {
  const width = page - 2 * sides;
  const sheet: SheetPage = { width, height: height - safe, safe, sides };
  const small = SMALL.filter(([, , applies]) => applies(page, height));
  const rules = (selector: string) =>
    [
      ...SHEETS.map((file) => rulesOf(file, selector)),
      ...small.flatMap(([media, files]) => files.map((file) => rulesOf(file, selector, media))),
    ].join('\n');
  const tokens = tokensOf(
    `--hud-width: ${width}px; --hud-height: ${height - safe}px; --events-top: 0px; --event-stack-h: 0px;`,
    rules(SCREEN),
  );
  const px = (text: string) =>
    lengthOf(
      text.replace(/(\d+)%/g, (_, part) => `calc(var(--hud-width) * ${part} / 100)`),
      tokens,
      sheet,
    );
  /** The last word of the sheets about it. */
  const said = (selector: string, name: string) => {
    const all = [...rules(selector).matchAll(new RegExp(`(?:^|[\\s;])${name}: ([^;]+);`, 'g'))];
    const value = all.at(-1)?.[1];
    if (value === undefined) throw new Error(`${selector} says no ${name}`);
    return px(value);
  };
  const at = (left: number, top: number, wide: number, high: number): Box => ({
    ...{ left, top },
    ...{ right: left + wide, bottom: top + high },
  });
  /** A circle of the right corner, by its distance from the lower right one. */
  const circle = (selector: string, size: number) => {
    const right = said(selector, 'right') + px('var(--grid-right)');
    const bottom = said(selector, 'bottom') + px('var(--grid-bottom)');
    return at(width - right - size, sheet.height - bottom - size, size, size);
  };
  const thumb = px('var(--thumb)');
  const outer = said('.round--outer', '--size');
  const circles = {
    attack: at(
      width - px('var(--grid-right)') - 101 * thumb,
      sheet.height - px('var(--grid-bottom)') - 101 * thumb,
      101 * thumb,
      101 * thumb,
    ),
    first: circle('html.is-phone .round--p1', 77 * thumb),
    second: circle('html.is-phone .round--p2', 77 * thumb),
    third: circle('html.is-phone .round--p3', 77 * thumb),
    take: circle('html.is-phone .round--take', said('html.is-phone .round--take', '--size')),
    next: circle('html.is-phone .round--next', said('html.is-phone .round--next', '--size')),
    skill: circle('.round--outer.round--skill.round--outer', outer),
    healing: circle('.round--outer.round--healing.round--healing', outer),
    mana: circle('.round--outer.round--mana.round--mana', outer),
  };
  const lane = (selector: string) => {
    const own = tokensOf(rules(selector));
    const wide = px('var(--lane-wide)');
    const top = px((own.get('--lane-first') ?? 'var(--lane-first)').replace(/^$/, '0px'));
    return { left: width / 2 - wide / 2, top, wide };
  };
  const vitals = 'html.is-phone .vitals';
  const top = {
    menu: at(px('var(--rim-l)'), 4, 44, 44),
    vitals: at(said(vitals, 'left'), said(vitals, 'top'), said(vitals, 'width'), 44),
    lane: at(lane(SCREEN).left, 4, lane(SCREEN).wide, 44),
    chat: at(width - said('html.is-phone .chat.chat--line', 'right') - 46, 4, 46, 46),
    map: at(
      width - px('var(--rim-x)') - px('var(--map-size)'),
      2,
      px('var(--map-size)'),
      px('var(--map-size)'),
    ),
  };
  const more = at(
    width - said('html.is-phone .phone-more', 'right') - px('var(--grid-right)') - 44,
    sheet.height - px('var(--grid-bottom)') - 44,
    44,
    44,
  );
  return { width, height: sheet.height, circles, top, more, rules, said, px, lane };
};

const apart = (a: Box, b: Box): boolean =>
  a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
const middle = ({ left, right, top, bottom }: Box) => [(left + right) / 2, (top + bottom) / 2];
/** Free glass between two circles. */
const between = (a: Box, b: Box): number => {
  const [ax = 0, ay = 0] = middle(a);
  const [bx = 0, by = 0] = middle(b);
  return Math.hypot(ax - bx, ay - by) - (a.right - a.left) / 2 - (b.right - b.left) / 2;
};

describe.each(Object.entries(PAGES))('a phone on its side: %s', (_, page) => {
  const { circles, height, lane, more, px, rules, said, top, width } = layout(page);
  /** The own character with the ring at its feet and the head: it stands in the middle of the whole page (input/phone-camera.ts). */
  const own = {
    left: width / 2 - 32,
    right: width / 2 + 32,
    top: page[1] / 2 - 54,
    bottom: page[1] / 2 + 32,
  };

  it('has an attack of 76 px, skills of 58 and nothing under 44', () => {
    const size = ({ left, right }: Box) => right - left;
    expect(size(circles.attack)).toBeCloseTo(76, 0);
    for (const one of [circles.first, circles.second, circles.third])
      expect(size(one)).toBeCloseTo(58, 0);
    for (const one of Object.values(circles)) expect(size(one)).toBeGreaterThanOrEqual(44);
  });

  it('keeps 12 px between two circles, and all of them on the page', () => {
    const all = Object.entries(circles);
    for (const [n, [name, one]] of all.entries()) {
      for (const [other, two] of all.slice(n + 1))
        expect(between(one, two), `${name} and ${other}`).toBeGreaterThanOrEqual(12);
      expect(one.right, name).toBeLessThanOrEqual(width);
      expect(one.bottom, name).toBeLessThanOrEqual(height);
      expect(apart(one, top.map) || between(one, top.map) > 0, `${name} and the map`).toBe(true);
      expect(apart(one, own), `${name} and the character`).toBe(true);
    }
    // What the sea does, under the button of the chat: two lines, on the lowest pages one. `100%` is the small map there.
    const sea = rules('html.is-phone .nav-minimap .nav-minimap__tide');
    const beside = [...sea.matchAll(/right: calc\(100% \+ (\d+)px\)/g)].at(-1)!;
    const [wide, high] = sea.includes('white-space: nowrap') ? [140, 24] : [100, 40];
    const right = top.map.left - Number(beside[1]);
    const tide = { left: right - wide, right, top: 52, bottom: 52 + high };
    for (const [name, one] of all) expect(apart(one, tide), `${name} and the sea`).toBe(true);
    expect(more.right).toBeLessThanOrEqual(circles.take.left - 8);
    for (const [name, one] of all) expect(apart(one, more), name).toBe(true);
    expect(apart(more, own)).toBe(true);
    // The own cast, by its middle.
    const cast = 'html.is-phone .cast-bar--own';
    expect(said(cast, 'left') + said(cast, 'width') / 2).toBeLessThanOrEqual(more.left);
  });

  it('has room for everything in the top row', () => {
    const row = [top.menu, top.vitals, top.lane, top.chat, top.map];
    row.forEach((one, n) => {
      const next = row[n + 1];
      if (next) expect(one.right, `${n}`).toBeLessThanOrEqual(next.left);
    });
    expect(top.menu.left).toBeGreaterThanOrEqual(4);
  });

  it('has the frame of a target and its buttons between the own bars and the chat', () => {
    const wide = said('html.is-phone .hud__target.hud__target', 'width');
    const [left, right] = [(width - wide) / 2, (width + wide) / 2];
    // „⋯“ of a player, 44 px and 4 px of air: left of the frame, or on a small phone under the ×.
    const isUnder = rules('html.is-phone .target-button--menu').includes('top: 48px;');
    expect(left - (isUnder ? 0 : 48)).toBeGreaterThanOrEqual(top.vitals.right);
    expect(right + 48).toBeLessThanOrEqual(top.chat.left);
  });

  it('leaves the character free in a fight: a target, an event as a line and one short notice', () => {
    const { top: from } = lane(IN_FIGHT);
    const event = px(
      tokensOf(rulesOf(SHEETS[1]!, `${IN_FIGHT}:not([data-event-banner='2'])`)).get(
        '--event-banner-h',
      ) ?? '0px',
    );
    const notice = 4 + 13 * 1.3 + 4;
    // On the lowest pages a short word takes the line of the event.
    const alone =
      page[1] < 312 &&
      /^\s*visibility: hidden;\s*$/.test(rulesOf(SHEETS[1]!, `${SHORT_WORD} .event-banner`, LOW));
    expect(from + (alone ? 0 : event) + notice).toBeLessThan(own.top);
  });

  it('leaves it free of the frames of friends, the first steps and an invitation', () => {
    const left = px('var(--rim-l)');
    const frame = said('html.is-phone .friend-frame', 'width');
    expect(left + frame).toBeLessThan(own.left);
    const narrow = said(
      'html.is-phone .hud__friends:has(.party-frame ~ .party-frame):has(.companion-frame) .friend-frame',
      'width',
    );
    expect(left + narrow + 4 + narrow).toBeLessThan(own.left);
    for (const card of ['.hud__tutorial', '.screen--world .party-card'])
      expect(left + said(`html.is-phone ${card}`, 'width')).toBeLessThan(own.left);
  });
});

describe('the parts of the screen of a phone', () => {
  it('one without a place is named, also inside of a part that holds others', () => {
    const part = (className: string, ...children: object[]) => ({ className, children });
    const screen = part(
      'screen',
      part('hud__panel hud__target', part('whatever')),
      part('hud__panel hud__new'),
      part('hud__left', part('stick-area is-new'), part('newcomer')),
      part('hud-menu basics', part('button')),
    ) as unknown as Parameters<typeof withoutPlace>[0];
    expect(withoutPlace(screen)).toEqual(['screen > hud__panel.hud__new', 'hud__left > newcomer']);
  });

  it('those that are not there on a phone are hidden by its sheets', () => {
    const sheets = SHEETS.map((file) =>
      rulesOf(
        file,
        'html.is-phone .nav-compass, html.is-phone .nav-minimap__plinth > :not(.nav-minimap__tide)',
      ),
    ).join('');
    expect(sheets).toContain('display: none');
    const hidden = Object.entries(PHONE_PARTS).flatMap(([name, at]) =>
      at === 'hidden' ? [name] : [],
    );
    // The first four stand in `.hud__meta` and in the bar of the cluster, which come only with the open bar.
    expect(hidden.sort()).toEqual(['basics', 'hud__lag', 'hud__run', 'nav-compass']);
  });
});
