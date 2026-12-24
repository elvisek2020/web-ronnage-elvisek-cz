/**
 * M4.19 (ADR 0065, docs/milestones/M4.19.md §7, docs/modules/client-fame.md): the window „Síň slávy“ above
 * the game menu: an iron frame with three tabs and one linen leaf with the names. One question to the
 * server per opening. Parts: ui/ledger.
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
  s,
  scrollFade,
  setKids,
  setText,
  setVars,
  tabStrip,
  textButton,
} from '../ledger';
import '../ledger/ledger.css';
import { classEmblem } from '../lobby/class-emblem';
import { wreath } from '../quests/completion';
import type { OverlayHandle, OverlayHost } from '../overlay';
import './fame.css';

export interface FameWindowOptions {
  t: Translate;
  overlays: OverlayHost;
  /** `GET /api/hall-of-fame` for the own character. */
  load: () => Promise<HallOfFameResponse>;
  /** `#rrggbb` of a class (`/api/meta`). */
  classColor: (classId: string) => string | undefined;
}

/** The first three stand in a wreath. */
const WREATHS = 3;

export function openFameWindow(options: FameWindowOptions): OverlayHandle {
  const { t } = options;
  let answer: HallOfFameResponse | null = null;
  let board: HallOfFameBoard = 'level';
  let handle: OverlayHandle | null = null;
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
  // The overlay is the dialog.
  element.removeAttribute('role');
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
      closeButton(t('ui.fame.close'), () => handle?.close()),
    ),
    tabs.element,
    paper('fame-paper', message, page),
  );

  // Enter and Space press the tab, the arrows walk along them (as in every window of the family).
  tabs.element.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : null;
    const next = step === null ? null : tabs.beside(step);
    if (next === null) return;
    event.preventDefault();
    show(next);
    tabs.focus(next);
  });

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

  handle = options.overlays.open({
    content: element,
    label: t('ui.fame.title'),
    variant: 'center',
    onClose: () => {
      request += 1;
    },
  });
  void ask();
  tabs.focus(board);
  return handle;
}
