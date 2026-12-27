/**
 * M4.19 (ADR 0065, docs/milestones/M4.19.md §7, docs/modules/client-fame.md): the window „Síň slávy“ at a totem:
 * an iron frame with three tabs and one linen leaf with the names. One question to the server per opening.
 * Parts: ui/ledger; when it opens and closes is `fame-hud.ts`.
 */
import {
  HALL_OF_FAME_BOARDS,
  type HallOfFameBoard,
  type HallOfFameResponse,
} from '@ronnage/protocol';
import { famePage, type FameLine } from '../../fame/fame-model';
import type { Translate } from '../../i18n/translator';
import {
  closeButton,
  frame,
  h,
  leaf,
  paper,
  pressesButton,
  s,
  scrollFade,
  setKids,
  setText,
  setVars,
  stepFocus,
  tabStrip,
  textButton,
  type KeyUse,
} from '../ledger';
import '../ledger/ledger.css';
import { classEmblem } from '../lobby/class-emblem';
import { wreath } from '../quests/completion';
import './fame.css';

export interface FameWindowOptions {
  t: Translate;
  /** `GET /api/hall-of-fame` for the own character. */
  load: () => Promise<HallOfFameResponse>;
  /** `#rrggbb` of a class (`/api/meta`). */
  classColor: (classId: string) => string | undefined;
  /** The × of the window. */
  close: () => void;
  /** G1: a guest is not in it: the window says so and asks nobody. */
  guest?: boolean;
}

export interface FameWindow {
  readonly element: HTMLElement;
  /** Keys of the open window (`bindWindowKeys`). */
  key(event: KeyboardEvent): KeyUse;
  focus(): void;
  /** An answer still on its way changes nothing any more. */
  destroy(): void;
}

/** The first three stand in a wreath. */
const WREATHS = 3;
/** One press of ↑ or ↓ (rows of about this height), and the share of the list PageUp and PageDown go. */
const LINE_PX = 56;
const PAGE_SHARE = 0.9;

export function createFameWindow(options: FameWindowOptions): FameWindow {
  const { t } = options;
  let answer: HallOfFameResponse | null = null;
  let board: HallOfFameBoard = 'level';
  let request = 0;

  const tabs = tabStrip(
    t('ui.fame.title'),
    HALL_OF_FAME_BOARDS.map((id) => ({ id, text: t(`ui.fame.tab_${id}`) })),
    show,
  );
  const list = h('ol', 'fame-list', { role: 'list', tabindex: 0, 'data-testid': 'fame-list' });
  const updateFade = scrollFade(list);
  const below = h('div', 'fame-below');
  const note = h('p', 'fame-note__own', { 'data-testid': 'fame-own' });
  const age = h('small', '', {}, t('ui.fame.updated'));
  const page = h(
    'div',
    'fame-page',
    { role: 'tabpanel', 'aria-label': t('ui.fame.title') },
    list,
    below,
    h('footer', 'fame-note', {}, note, age),
  );
  const message = h('div', 'rl-empty rl-empty--ink fame-message', { role: 'status' });
  const element = frame('fame-window', t('ui.fame.title'));
  element.setAttribute('data-testid', 'fame-window');
  element.append(
    h(
      'header',
      'fame-head',
      {},
      h(
        'div',
        '',
        {},
        h('h2', 'rl-title', {}, t('ui.fame.title')),
        h('p', 'rl-sub', {}, t('ui.fame.intro')),
      ),
      closeButton(t('ui.fame.close'), options.close),
    ),
    tabs.element,
    paper('fame-paper', message, page),
  );

  const placeOf = ({ rank }: FameLine): Node => {
    const text = t('ui.fame.rank', { rank });
    if (rank > WREATHS) return h('span', 'fame-row__rank', {}, text);
    const numeral = s('text', { class: 'wreath__numeral', y: 17, 'text-anchor': 'middle' });
    numeral.textContent = String(rank);
    return h(
      'span',
      'fame-row__rank',
      { 'data-place': rank },
      wreath(numeral),
      h('span', 'rl-sr', {}, text),
    );
  };

  const row = <Tag extends 'li' | 'div'>(tag: Tag, line: FameLine) => {
    const { name, classId, result, side, xpPct, own } = line;
    const bar =
      xpPct === null
        ? null
        : h(
            'span',
            'fame-bar',
            { role: 'img', 'aria-label': t('ui.fame.xp_label', { pct: xpPct }) },
            h('span', 'fame-bar__track', {}, h('i')),
            t('ui.fame.xp_value', { pct: xpPct }),
          );
    if (bar && xpPct !== null) setVars(bar, { '--pct': xpPct / 100 });
    const className = t(`${classId}.name`);
    const emblem = classEmblem(classId, options.classColor(classId));
    emblem.setAttribute('title', className);
    return h(
      tag,
      own ? 'fame-row is-own' : 'fame-row',
      {},
      placeOf(line),
      emblem,
      h(
        'span',
        'fame-row__who',
        {},
        h('b', '', {}, name),
        h('small', '', {}, own ? `${className}, ${t('ui.fame.own')}` : className),
      ),
      h('span', 'fame-row__side', {}, bar ?? side),
      h('strong', 'fame-row__result', {}, result),
    );
  };

  function show(next: HallOfFameBoard): void {
    board = next;
    tabs.select(board);
    page.hidden = answer === null;
    message.hidden = answer !== null;
    if (!answer) return;
    const { lines, below: mine, note: words, empty } = famePage(answer, board, t);
    setKids(
      list,
      empty
        ? h('li', 'rl-empty rl-empty--ink', {}, leaf(), h('p', '', {}, t('ui.fame.empty')))
        : lines.map((line) => row('li', line)),
    );
    list.scrollTop = 0;
    setKids(below, mine && row('div', mine));
    below.hidden = mine === null;
    setText(note, words);
    updateFade();
  }

  async function ask(): Promise<void> {
    const mine = (request += 1);
    answer = null;
    if (options.guest) {
      setKids(message, leaf(), h('p', '', {}, t('ui.guest.fame')));
      show(board);
      return;
    }
    setKids(message, leaf(), h('p', '', {}, t('ui.fame.loading')));
    show(board);
    try {
      const got = await options.load();
      if (mine !== request) return;
      answer = got;
      show(board);
    } catch {
      if (mine !== request) return;
      const again = textButton('ink', retry, t('ui.fame.retry'));
      setKids(message, leaf(), h('p', '', {}, t('ui.fame.failed')), again);
    }
  }

  /** The button goes with its message: the focus stays in the window. */
  function retry(): void {
    tabs.focus(board);
    void ask();
  }

  const scrollTo = (top: number) => list.scrollTo({ top });
  void ask();

  return {
    element,
    focus: () => tabs.focus(board),
    key(event) {
      switch (event.key) {
        case 'Tab':
          stepFocus(element, event.shiftKey);
          return 'used';
        case 'ArrowLeft':
        case 'ArrowRight': {
          const next = tabs.beside(event.key === 'ArrowLeft' ? -1 : 1);
          if (next === null) return 'pass';
          show(next);
          tabs.focus(next);
          return 'used';
        }
        case 'ArrowUp':
        case 'ArrowDown':
          scrollTo(list.scrollTop + (event.key === 'ArrowUp' ? -LINE_PX : LINE_PX));
          return 'used';
        case 'PageUp':
        case 'PageDown': {
          const page = list.clientHeight * PAGE_SHARE;
          scrollTo(list.scrollTop + (event.key === 'PageUp' ? -page : page));
          return 'used';
        }
        case 'Home':
        case 'End':
          scrollTo(event.key === 'Home' ? 0 : list.scrollHeight);
          return 'used';
        case 'Enter':
          return pressesButton(element) ? 'native' : 'used';
        case ' ':
          // Space also picks up and talks: it belongs to the window only on one of its buttons.
          return pressesButton(element) ? 'native' : 'pass';
        default:
          return 'pass';
      }
    },
    destroy() {
      request += 1;
      element.remove();
    },
  };
}
