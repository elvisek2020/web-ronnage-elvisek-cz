/**
 * M6.1 (docs/milestones/M6-UI.md §11, §14): the moment a quest or a chapter is finished: a linden wreath
 * around the rune of life, the name, the reward, in large rooms with falling leaves. Never takes a
 * click. When it shows is decided by `quests/moment-queue.ts`.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import type { QuestCompletedMessage } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { iconPaths } from '../icons';
import { bindShort, coin, h, leaf, LEAF, num, path, s, setKids, setVars, VEINS } from '../ledger';
import { itemName, rewardSlot } from './parts';
import './quest-hud.css';

const FALLING = 10;
/** Leaves of the left half: place and turn; the right half is its mirror. */
const SPOTS: readonly (readonly [number, number, number])[] = [
  [-22, 90, -70],
  [-46, 79, -110],
  [-66, 64, -48],
  [-81, 45, -92],
  [-91, 20, -22],
  [-92, -4, -62],
  [-89, -28, 4],
  [-79, -48, -36],
  [-64, -66, 26],
  [-46, -79, 62],
];
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

export function wreath(centre: SVGElement): SVGSVGElement {
  const half = (mirror: boolean) =>
    s(
      'g',
      { class: 'wreath__side', ...(mirror ? { transform: 'scale(-1 1)' } : {}) },
      path('M0 92C-52 90-92 52-92 0C-92-36-72-64-44-80', {
        class: 'wreath__stem',
        pathLength: 1,
      }),
      ...SPOTS.map(([x, y, turn], index) => {
        const blade = s(
          'g',
          { class: 'wreath__leaf' },
          s(
            'g',
            { transform: 'scale(1.42) translate(-12 -20)' },
            path(LEAF, { class: 'wreath__blade' }),
            path(VEINS, { class: 'wreath__veins' }),
          ),
        );
        blade.style.setProperty('--i', String(index));
        return s('g', { transform: `translate(${x} ${y}) rotate(${turn})` }, blade);
      }),
    );
  return s(
    'svg',
    { viewBox: '-112 -112 224 224', class: 'wreath', 'aria-hidden': 'true' },
    s('circle', { r: 64, class: 'wreath__disc' }),
    s('circle', { r: 57, class: 'wreath__inner' }),
    s('circle', { r: 51, class: 'wreath__ticks' }),
    half(false),
    half(true),
    centre,
  );
}

export const wreathRune = (): SVGElement =>
  s(
    'g',
    { class: 'wreath__rune', transform: 'translate(-41 -41) scale(3.42)' },
    ...iconPaths('rune_life').map((d) => path(d)),
  );

const numeral = (chapter: number): SVGElement => {
  const text = s('text', { class: 'wreath__numeral', y: 17, 'text-anchor': 'middle' });
  text.textContent = ROMAN[chapter] ?? String(chapter);
  return text;
};

export interface CompletionView {
  readonly element: HTMLElement;
  /** `level` = the new level this quest brought, null = none. */
  quest(message: QuestCompletedMessage, name: string, more: number, level: number | null): void;
  /** `next` = what follows, null after the last chapter. */
  chapter(number: number, name: string, next: string | null): void;
  /** R2.4: the last page of the story. */
  finale(name: string, words: FinaleWords): void;
  hide(): void;
}

/** Keys of what stands on it. */
export interface FinaleWords {
  readonly eyebrow: string;
  readonly page: string;
  readonly signed: string;
  readonly after: string;
}

/** Quests that end the story with a page of their own (content/i18n/cs.summit-ui.yaml). */
export const FINALES: Readonly<Record<string, FinaleWords>> = {
  'quest.last_ember': {
    eyebrow: 'ui.finale.last_ember.eyebrow',
    page: 'ui.finale.last_ember.page',
    signed: 'ui.finale.last_ember.signed',
    after: 'ui.finale.last_ember.after',
  },
};

/** The quiet flame of the watch in its ring. */
const flameSign = (): SVGSVGElement =>
  s(
    'svg',
    { viewBox: '-50 -50 100 100', class: 'finale__flame', 'aria-hidden': 'true' },
    s('circle', { r: 46, class: 'finale__disc' }),
    s('circle', { r: 39, class: 'finale__ring' }),
    path(
      'M2-32C6-14 24-8 20 12 18 26 8 32 0 32-10 32-20 24-20 10-20 0-12-4-10-14-4-8-4-4-2 0 4-8 4-20 2-32Z',
      {
        class: 'finale__fire',
      },
    ),
    path('M1 2C4 10 10 12 8 20 6 26 2 28 0 28-5 28-9 24-8 17-7 12-1 10 1 2Z', {
      class: 'finale__heart',
    }),
  );

export function createCompletionView(options: {
  t: Translate;
  items: ItemCatalog | null;
}): CompletionView {
  const { t, items } = options;
  // The live region stays; its content comes and goes.
  const element = h('div', 'quest-moments', { role: 'status', 'aria-live': 'polite' });

  function show(
    className: string,
    centre: SVGElement,
    eyebrow: string,
    name: string,
    line: string | null,
    loot: Node[],
  ) {
    setKids(
      element,
      h(
        'div',
        `quest-complete ${className}`.trimEnd(),
        { 'data-testid': 'quest-complete' },
        h('span', 'quest-complete__shade', { 'aria-hidden': true }),
        h(
          'div',
          'quest-complete__fall',
          { 'aria-hidden': true },
          Array.from({ length: FALLING }, (_, index) => {
            const item = h('i', '', {}, leaf('green'));
            setVars(item, { '--i': index });
            return item;
          }),
        ),
        wreath(centre),
        h(
          'div',
          'quest-complete__text',
          {},
          h('p', 'quest-complete__eyebrow', {}, eyebrow),
          h('h2', '', {}, bindShort(name)),
          line !== null && h('p', 'quest-complete__line', {}, bindShort(line)),
          loot.length > 0 && h('ul', 'quest-complete__loot', {}, loot),
        ),
      ),
    );
  }

  return {
    element,
    quest(message, name, more, level) {
      const line = (sign: Node, amount: string, words: string | null) =>
        h('li', '', {}, sign, h('b', '', {}, amount), words);
      const loot = [
        message.xp > 0 && line(leaf('xp'), `+${num(message.xp)}`, t('ui.quests.xp_word')),
        message.currency > 0 &&
          line(
            coin(),
            `+${num(message.currency)}`,
            t('ui.quests.gold_word', { gold: message.currency }),
          ),
        ...message.items.map(({ itemId, qty }) =>
          line(rewardSlot(itemId, qty, items), itemName(itemId, items, t), null),
        ),
      ].filter((node) => node !== false);
      const eyebrow = t('ui.quests.completed');
      const title = more > 0 ? `${eyebrow} ${t('ui.quests.more', { count: more })}` : eyebrow;
      show(
        '',
        wreathRune(),
        title,
        name,
        level === null ? null : t('ui.progress.level_up', { level }),
        loot,
      );
    },
    chapter(number, name, next) {
      const title = t('ui.quests.chapter_done');
      show('quest-complete--chapter', numeral(number), title, name, next, []);
    },
    finale(name, words) {
      setKids(
        element,
        h(
          'div',
          'finale',
          { 'data-testid': 'finale', 'data-hud-solid': '' },
          flameSign(),
          h(
            'div',
            'finale__text',
            {},
            h('p', 'finale__eyebrow', {}, t(words.eyebrow)),
            h('h2', '', {}, bindShort(name)),
            h(
              'blockquote',
              'finale__page',
              {},
              h('p', '', {}, bindShort(t(words.page))),
              h('footer', '', {}, bindShort(t(words.signed))),
            ),
            h('p', 'finale__after', {}, bindShort(t(words.after))),
          ),
        ),
      );
    },
    hide: () => setKids(element),
  };
}
