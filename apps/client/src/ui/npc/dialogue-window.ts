/**
 * M6 (docs/milestones/M6-UI.md §8, docs/modules/client-npc.md): the dialogue window: portrait in the
 * arch, the spoken words on the leaf, the answers as numbered rows. Drawing and keys only; what is
 * shown comes from `NpcController`, the order of the rows from `npc/dialogue-model.ts`.
 *
 * The hook of M6.1: rows of a `DialogueExtension` stand in their groups (M4.17: story, side quests,
 * contracts, before the shop and the questions), and `DialogueHost.openPage` puts its page (quest offer,
 * hand-in) into the same frame.
 */
// The shared parts first: this sheet builds on them.
import '../ledger/ledger.css';
import './npc-dialogue.css';
import type { NpcGuideEntry } from '@ronnage/content-schema';
import type { NpcDialogueMessage } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { keyText } from '../../input/keymap';
import type { DialogueExtension, DialogueHost } from '../../npc/contracts';
import { talkList, talkRows, type TalkGroup, type TalkRow } from '../../npc/dialogue-model';
import {
  bindShort,
  closeButton,
  digitOf,
  focusOn,
  frame,
  h,
  keyCap,
  lineIcon,
  niche,
  paper,
  pennant,
  pressesButton,
  questMark,
  scrollFade,
  setKids,
  setOff,
  setText,
  setVars,
  stepFocus,
  type Kid,
  type KeyUse,
} from '../ledger';

/** All words of a text are readable after this long (ms). */
const WORDS_MS = 600;
const WORD_STEP_MS = 40;
/** `npc_text.<person>.first`: the words of the first meeting (`.again` = every later one). */
const FIRST_WORDS = /\.first$/;
/** M4.16: a node must have been on screen this long before F or Space answers (ms): not the same press. */
const CONFIRM_AFTER_MS = 250;
const ENTER = { key: 'Enter', code: 'Enter' } as KeyboardEvent;

export interface DialogueWindowOptions {
  t: Translate;
  person: Pick<NpcGuideEntry, 'id' | 'nameKey' | 'role' | 'roleKey'>;
  extension: DialogueExtension;
  heard: ReadonlySet<string>;
  /** A row of the node was picked (option id). */
  choose: (optionId: string) => void;
  close: () => void;
  /** False while the player writes a text elsewhere (chat): the window leaves the focus there. */
  mayFocus: () => boolean;
  /** M4.16: this key is bound to „Promluvit / sebrat / použít“: it answers like `Enter`. */
  confirms: (code: string) => boolean;
  /** M4.16: name of that key, shown at the end of the focused row; null = none is bound. */
  confirmKey?: () => string | null;
  /** `performance.now` (tests: a fake clock). */
  now?: () => number;
}

/** Height of the shade with the chevron over the last row (px, npc-dialogue.css). */
const CUE_PX = 16;

export interface DialogueWindow {
  readonly element: HTMLElement;
  /** Shows a node (also the kept one after the shop). */
  show(dialogue: NpcDialogueMessage, takeFocus: boolean): void;
  key(event: KeyboardEvent): KeyUse;
  /** `Esc`: an open page of the extension first; false = nothing to close inside. */
  escape(): boolean;
  /** The window leaves the screen. */
  destroy(): void;
}

const wordsOf = (text: TalkRow['text'], t: Translate): string =>
  bindShort('key' in text ? t(text.key) : text.words);

/** The spoken text, every word in its own span so that they can appear one after the other. */
function spoken(text: string): HTMLElement {
  const words = text.split(' ');
  const element = h('p', 'dlg-text');
  setVars(element, { '--step': `${Math.min(WORD_STEP_MS, WORDS_MS / words.length)}ms` });
  words.forEach((word, index) => {
    const span = h('span', 'dlg-text__word', {}, word);
    setVars(span, { '--i': index });
    if (index > 0) element.append(' ');
    element.append(span);
  });
  return element;
}

export function createDialogueWindow(options: DialogueWindowOptions): DialogueWindow {
  const { t, person, extension } = options;
  const now = options.now ?? (() => performance.now());
  const name = bindShort(t(person.nameKey));
  const root = frame('npc-dialogue', t('ui.npc.title', { name }));
  root.dataset.testid = 'npc-dialogue';
  const body = h('div', 'dlg-body');
  const live = h('p', 'rl-sr', { 'aria-live': 'polite' });
  root.append(
    niche(person, 'rl-niche--talk'),
    h(
      'header',
      'dlg-head',
      {},
      h('div', '', {}, h('h2', 'rl-title', {}, name), pennant(person, t)),
      closeButton(t('ui.npc.close'), options.close),
    ),
    body,
    live,
  );

  let shown: NpcDialogueMessage | null = null;
  /** Back from a page (an offer, a finished quest): nobody introduces themselves twice. */
  const greetingAgain = (): string => {
    const key = shown?.textKey ?? '';
    const again = key.replace(FIRST_WORDS, '.again');
    const text = t(again);
    return text === again ? t(key) : text;
  };
  let rows: HTMLButtonElement[] = [];
  let digits: HTMLButtonElement[] = [];
  let page: { keys: (event: KeyboardEvent) => boolean } | null = null;
  let shownAtMs = 0;

  const host: DialogueHost = {
    openPage(element, keys) {
      page = { keys };
      shownAtMs = now();
      rows = [];
      digits = [];
      setKids(body, element);
      root.dataset.page = 'extension';
      if (!element.contains(document.activeElement)) host.focus(root);
    },
    closePage(say) {
      if (page || say !== undefined) drawGreeting(options.mayFocus(), say ?? greetingAgain());
    },
    refresh() {
      if (!page) refreshRows();
    },
    leave: options.close,
    focus(element) {
      if (options.mayFocus()) focusOn(element, false);
    },
  };

  /** Seen on the focused row only (npc-dialogue.css). */
  function confirmCap(): HTMLElement | null {
    const label = options.confirmKey?.() ?? null;
    if (label === null) return null;
    return h('span', 'rl-choice__confirm', { 'aria-hidden': 'true' }, keyCap(label));
  }

  /** `headed`: the heading above says „Obchod“ already. */
  function rowView(row: TalkRow, headed: boolean): HTMLButtonElement {
    const note = headed && row.kind === 'shop' ? null : row.state;
    const sign =
      row.mark !== null
        ? questMark(row.mark)
        : lineIcon(row.kind === 'shop' ? 'purse' : row.kind === 'leave' ? 'leave' : 'speech');
    const cap =
      row.kind === 'leave'
        ? keyCap(keyText('Escape', t))
        : row.digit === null
          ? h('span', 'rl-choice__nokey')
          : keyCap(String(row.digit % 10));
    const button = h(
      'button',
      `rl-choice rl-choice--${row.kind}`,
      { type: 'button', 'data-row': row.id, 'data-mark': row.mark },
      cap,
      h('span', 'rl-choice__icon', {}, sign),
      h('span', 'rl-choice__label', {}, wordsOf(row.text, t)),
      note && h('span', 'rl-choice__note', {}, wordsOf(note, t)),
      confirmCap(),
    );
    button.classList.toggle('is-strong', row.strong);
    button.classList.toggle('is-heard', row.heard);
    if (!row.enabled) setOff(button, true);
    button.addEventListener('click', () => {
      if (!row.enabled) return;
      if (row.kind === 'leave') options.close();
      else if (row.kind === 'extension') extension.open(row.id, host);
      else options.choose(row.id);
    });
    return button;
  }

  let model = '';
  let choices: HTMLElement | null = null;
  /** Leaving stands under the list and never scrolls away (M4.17). */
  const leave = h('div', 'dlg-leave');
  let fade = () => {};

  /** How many answers wait below the edge of the list, said beside the chevron of `scrollFade`. */
  function countBelow(): void {
    const cue = choices?.lastChild as HTMLElement | null;
    if (!choices || !cue || !(choices.clientHeight > 0)) return;
    const edge = choices.getBoundingClientRect().bottom - CUE_PX;
    const below = rows
      .slice(0, -1)
      .filter(
        (row) => (row.getBoundingClientRect().top + row.getBoundingClientRect().bottom) / 2 > edge,
      );
    cue.dataset.more = below.length > 0 ? t('ui.npc.more', { count: below.length }) : '';
  }

  /** The rows of one group under their heading (M4.17). */
  function groupView({ group, rows: own }: TalkGroup, headed: boolean, kids: Kid[]): HTMLElement {
    const title = t(`ui.npc.group.${group}`);
    return h(
      'div',
      `dlg-group dlg-group--${group}`,
      { role: 'group', 'aria-label': title, 'data-rows': own.length },
      headed &&
        h(
          'h3',
          'dlg-group__title',
          {},
          group === 'story' && questMark('main', true),
          h('span', '', {}, title),
        ),
      h('ol', 'dlg-group__rows', {}, kids),
    );
  }

  /** Fills the list with the rows of now; false = nothing changed. */
  function drawRows(): boolean {
    if (!shown || !choices) return false;
    const next = talkRows(shown, extension.rows(person.id), options.heard);
    const key = JSON.stringify(next);
    if (key === model) return false;
    model = key;
    const { groups, headed, size } = talkList(next);
    rows = next.map((row) => rowView(row, headed));
    digits = rows.filter((_, index) => next[index]?.digit != null);
    const viewOf = (row: TalkRow) => rows[next.indexOf(row)];
    setKids(
      choices,
      groups.map((group) =>
        groupView(
          group,
          headed,
          group.rows.map((row) => h('li', '', {}, viewOf(row))),
        ),
      ),
    );
    setKids(leave, rows.at(-1));
    choices.dataset.size = size;
    root.classList.toggle('is-dense', size === 'dense');
    fade();
    countBelow();
    return true;
  }

  /** M4.17: where the focus starts: something to hand in, whatever its group, else the first row. */
  const leading = (): HTMLButtonElement | undefined =>
    digits.find((row) => row.dataset.mark === 'ready') ?? digits[0] ?? rows[0];

  /** The focus stays on its row, or goes to the leading one when that is gone. */
  function refreshRows(): void {
    const focused = rows.find((row) => row === document.activeElement);
    if (!drawRows() || !focused) return;
    focusOn(rows.find((row) => row.dataset.row === focused.dataset.row) ?? leading(), false);
  }

  function drawGreeting(takeFocus: boolean, say?: string): void {
    if (!shown) return;
    page = null;
    shownAtMs = now();
    delete root.dataset.page;
    root.dataset.node = shown.node;
    model = '';
    choices = h('div', 'dlg-choices');
    fade = scrollFade(choices);
    choices.addEventListener('scroll', countBelow, { passive: true });
    const text = bindShort(say ?? t(shown.textKey));
    setText(live, text);
    setKids(body, paper('dlg-paper dlg-paper--say', spoken(text)), choices, leave);
    drawRows();
    // The rows have their places only after the window is laid out.
    globalThis.requestAnimationFrame?.(countBelow);
    if (takeFocus) focusRow(leading());
  }

  function focusRow(row: HTMLButtonElement | undefined): void {
    focusOn(row);
    row?.scrollIntoView({ block: 'nearest' });
  }

  function moveRow(step: number | 'first' | 'last'): void {
    const at = rows.findIndex((row) => row === document.activeElement);
    const index = step === 'first' ? 0 : step === 'last' ? rows.length - 1 : at < 0 ? 0 : at + step;
    focusRow(rows[(index + rows.length) % rows.length]);
  }

  /** M4.16: the focused button or row, else the gold button of the page or the first answer. */
  function confirm(): void {
    const { activeElement } = document;
    // A card of a reward is only a choice, as for `Enter`.
    if (pressesButton(root) && !activeElement?.matches('[role="radio"]')) {
      (activeElement as HTMLElement).click();
    } else if (page) page.keys(ENTER);
    else leading()?.click();
  }

  const detach = extension.attach?.(person.id, host);

  return {
    element: root,
    destroy: () => detach?.(),
    show(dialogue, takeFocus) {
      shown = dialogue;
      drawGreeting(takeFocus);
    },
    escape() {
      if (!page) return false;
      drawGreeting(true, greetingAgain());
      return true;
    },
    key(event) {
      if (page?.keys(event) === true) return 'used';
      if (event.key === 'Tab') {
        stepFocus(root, event.shiftKey);
        return 'used';
      }
      const digit = digitOf(event.code);
      if (digit !== null) {
        // Never the action bar, also for a number without a row.
        if (!event.repeat) digits[(digit + 9) % 10]?.click();
        return 'used';
      }
      if (options.confirms(event.code)) {
        if (!event.repeat && now() - shownAtMs >= CONFIRM_AFTER_MS) confirm();
        return 'used';
      }
      switch (event.key) {
        case 'ArrowDown':
          moveRow(1);
          return 'used';
        case 'ArrowUp':
          moveRow(-1);
          return 'used';
        case 'Home':
          moveRow('first');
          return 'used';
        case 'End':
          moveRow('last');
          return 'used';
        case 'ArrowLeft':
        case 'ArrowRight':
          return 'used';
        case 'Enter':
        case ' ':
          if (pressesButton(root)) return 'native';
          // Nothing focused (a mouse press on the frame): Enter takes the leading answer.
          if (event.key === 'Enter') leading()?.click();
          return event.key === 'Enter' ? 'used' : 'pass';
        default:
          return 'pass';
      }
    },
  };
}
