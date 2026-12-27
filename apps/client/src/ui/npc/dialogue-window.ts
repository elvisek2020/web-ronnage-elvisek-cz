/**
 * M6 (docs/milestones/M6-UI.md §8, docs/modules/client-npc.md): the dialogue window. M4.20: under the portrait in
 * the arch the tabs, the same three at every person and a fourth at a keeper of the chests (`talk-tabs.ts`), right of them the spoken words on the leaf and the
 * rows of the chosen tab, or a page of the extension (quest offer, hand-in) in place of both. Drawing and keys only:
 * the node comes from `NpcController`, what stands in a tab and which row is lit from `npc/dialogue-model.ts`.
 *
 * V3: a tab may belong to another feature (`TalkTabPart`): what it mounts stands in the place of the leaf and the rows while the tab is chosen.
 *
 * The number keys are the tabs in the whole conversation. The lit row is the one the focus is on, or would go to; it
 * carries the key that presses it.
 */
// The shared parts first: this sheet builds on them.
import '../ledger/ledger.css';
import './npc-dialogue.css';
import type { NpcGuideEntry } from '@ronnage/content-schema';
import type { NpcDialogueMessage } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { keyText } from '../../input/keymap';
import type {
  DialogueExtension,
  DialogueGroup,
  DialogueHost,
  DialogueRow,
  GuestTab,
  TalkTabContent,
  TalkTabHost,
  TalkTabPart,
} from '../../npc/contracts';
import {
  isEmpty,
  keptRow,
  leadingRow,
  openingTab,
  rowsOf,
  stepRow,
  tabOfDigit,
  talkView,
  waitingCount,
  type TalkRow,
  type TalkSection,
  type TalkTab,
  type TalkView,
  type TalkWords,
} from '../../npc/dialogue-model';
import type { IconName } from '../icons';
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
  setText,
  stepFocus,
  type KeyUse,
} from '../ledger';
import { spoken } from './spoken';
import { createTalkTabs } from './talk-tabs';

/** `npc_text.<person>.first`: the words of the first meeting (`.again` = every later one). */
const FIRST_WORDS = /\.first$/;
/** Words a talk begins with; everything else a person says is an answer. */
const GREETING = /\.(?:first|again|after)$/;
/**
 * M4.16, M4.20: a row or a button must have been on screen this long before a key, a click or a tap presses it (ms):
 * not the press that brought it there, nor the second half of a double tap.
 */
export const CONFIRM_AFTER_MS = 250;
/** How far an arrow moves the text of a page that is longer than its leaf (px). */
const SCROLL_PX = 60;
/** Rows without a mark; a question has the speech bubble. */
const ROW_ICONS: Partial<Record<DialogueGroup, IconName>> = { shop: 'purse', chest: 'chest' };
const PANEL_ID = 'dlg-panel';
const ENTER = { key: 'Enter', code: 'Enter' } as KeyboardEvent;

export interface DialogueWindowOptions {
  t: Translate;
  person: Pick<NpcGuideEntry, 'id' | 'nameKey' | 'role' | 'roleKey'>;
  extension: DialogueExtension;
  /** V3: the tabs other features draw at this person. */
  tabs?: readonly TalkTabPart[];
  heard: ReadonlySet<string>;
  /** A question, the shop or the chests were picked (option id of the node); false = not sent, an answer is still out. */
  choose: (optionId: string) => boolean;
  close: () => void;
  /** R2.2: the greeting comes on the leaf only now, because a page of the extension stood in front of it. */
  greeted?: (textKey: string) => void;
  /** False while the player writes a text elsewhere (chat): the window leaves the focus there. */
  mayFocus: () => boolean;
  /** M4.16: this key is bound to „Promluvit / sebrat / použít“: it answers like `Enter`. */
  confirms: (code: string) => boolean;
  /** M4.16: name of that key, shown at the end of the lit row; null = none is bound (`Enter` always answers). */
  confirmKey?: () => string | null;
  /** `performance.now` (tests: a fake clock). */
  now?: () => number;
}

export interface DialogueWindow {
  readonly element: HTMLElement;
  /** R2.2: nobody has seen the greeting yet, the page of a quest stands (or comes at once) in front of it. */
  readonly greetingWaits: boolean;
  /** Shows a node. The same one again (something changed) leaves the tab, the light and an open page. */
  show(dialogue: NpcDialogueMessage, takeFocus: boolean): void;
  key(event: KeyboardEvent): KeyUse;
  /** `Esc`: an open page of the extension first; false = nothing to close inside. */
  escape(): boolean;
  /** The window leaves the screen. */
  destroy(): void;
}

const wordsOf = (text: TalkWords, t: Translate): string =>
  bindShort('key' in text ? t(text.key) : text.words);

export function createDialogueWindow(options: DialogueWindowOptions): DialogueWindow {
  const { t, person, extension, tabs: guests = [] } = options;
  const now = options.now ?? (() => performance.now());
  const name = bindShort(t(person.nameKey));
  const root = frame('npc-dialogue', t('ui.npc.title', { name }));
  root.dataset.testid = 'npc-dialogue';
  const live = h('p', 'rl-sr', { 'aria-live': 'polite' });
  /** Right of the tabs: the leaf and the rows, or a page. */
  const panel = h('div', 'dlg-panel', { role: 'tabpanel', id: PANEL_ID });
  const tooSoon = () => now() - shownAtMs < CONFIRM_AFTER_MS;
  panel.addEventListener('click', (event) => tooSoon() && event.stopImmediatePropagation(), {
    capture: true,
  });
  const list = h('div', 'dlg-choices');
  const fade = scrollFade(list);
  /** Why a tab has nothing, after a press on it. */
  const why = h('p', 'dlg-why', { role: 'status' });
  const tabs = createTalkTabs({
    t,
    panelId: PANEL_ID,
    guests: guests.map(({ id }) => id),
    press: pick,
    leave: options.close,
  });
  root.append(
    h(
      'div',
      'dlg-side',
      {},
      h('div', 'dlg-face', {}, niche(person, 'rl-niche--talk')),
      tabs.element,
    ),
    h(
      'div',
      'dlg-main',
      {},
      h('header', 'dlg-head', {}, h('h2', 'rl-title', {}, name), pennant(person, t)),
      panel,
      why,
    ),
    closeButton(t('ui.npc.close'), options.close),
    live,
  );

  let shown: NpcDialogueMessage | null = null;
  /** The node the conversation began with: the tabs go back to its words. */
  let start = { node: '', textKey: '' };
  let view: TalkView = talkView({ npcId: person.id, options: [] }, [], options.heard);
  let tab: TalkTab = 'quests';
  /** Id of the lit row, null = the tab has none. */
  let lit: string | null = null;
  let rows: { id: string; button: HTMLButtonElement }[] = [];
  /** On the leaf; `question` = the words are the answer to it. */
  let said: { text: string; question: string | null } = { text: '', question: null };
  /**
   * A question on its way to the server; `wanted` false = the player went elsewhere before the answer came, and `door`
   * = the shop or the chests he pressed meanwhile: nothing else is sent before the answer, so they open with it.
   */
  let asked: { id: string; question: string; wanted: boolean; door: string | null } | null = null;
  let page: { keys: (event: KeyboardEvent) => boolean } | null = null;
  /** V3: what the chosen tab of another feature shows. */
  let own: { readonly tab: GuestTab; readonly content: TalkTabContent } | null = null;
  let greetingWaits = false;
  let shownAtMs = 0;
  let leafText = '';
  let model = '';

  // --- drawing ----------------------------------------------------------------------------------------

  const confirmKey = (): string => options.confirmKey?.() ?? keyText('Enter', t);
  /** The key at the end of a row; seen on the lit one only (npc-dialogue.css). */
  const confirmCap = (): HTMLElement =>
    h('span', 'rl-choice__confirm', { 'aria-hidden': true }, keyCap(confirmKey()));

  function rowView(row: TalkRow): HTMLButtonElement {
    const button = h(
      'button',
      `rl-choice rl-choice--${row.group}`,
      { type: 'button', 'data-row': row.id, 'data-mark': row.mark },
      h(
        'span',
        'rl-choice__icon',
        {},
        row.mark === null ? lineIcon(ROW_ICONS[row.group] ?? 'speech') : questMark(row.mark),
      ),
      h('span', 'rl-choice__label', {}, wordsOf(row.text, t)),
      row.state && h('span', 'rl-choice__note', {}, wordsOf(row.state, t)),
      confirmCap(),
    );
    button.classList.toggle('is-heard', row.heard);
    button.addEventListener('click', () => {
      light(row.id);
      // Safari leaves the focus where it was; the light and the focus stay on one row.
      if (options.mayFocus()) focusOn(button, false);
      if (tab === 'quests') extension.open(row.id, host);
      else {
        const question = tab === 'ask' ? { id: row.id, question: wordsOf(row.text, t) } : null;
        const sent = options.choose(row.id);
        // Another question is still out: its answer must not stand under this one.
        if (question && (sent || asked?.id === row.id)) {
          asked = { ...question, wanted: true, door: null };
        }
      }
    });
    return button;
  }

  const sectionView = ({ title, rows: own }: TalkSection): HTMLElement => {
    const heading = title === null ? null : t(title);
    return h(
      'section',
      'dlg-group',
      { 'aria-label': heading },
      heading !== null && h('h3', 'dlg-group__title', {}, h('span', '', {}, heading)),
      h(
        'ol',
        'dlg-group__rows',
        {},
        own.map((row) => {
          const button = rowView(row);
          rows.push({ id: row.id, button });
          return h('li', '', {}, button);
        }),
      ),
    );
  };

  /** „Rozdělané: Cesta patří lidem“: a line, no button. */
  const greyLine = ({ state, text, mark }: DialogueRow): HTMLElement =>
    h(
      'li',
      'dlg-grey__line',
      {},
      mark && questMark(mark, true),
      h('span', '', {}, state !== null && `${bindShort(state)}: `, h('b', '', {}, bindShort(text))),
    );

  /** How many lines wait under the shade of `scrollFade` and below it, said beside its chevron. */
  function countBelow(): void {
    const cue = list.lastChild as HTMLElement | null;
    if (!cue || !(list.clientHeight > 0)) return;
    const edge = cue.getBoundingClientRect().top;
    const below = [...list.querySelectorAll('.rl-choice, .dlg-grey__line')].filter((line) => {
      const { top, bottom } = line.getBoundingClientRect();
      return (top + bottom) / 2 > edge;
    });
    cue.dataset.more = below.length > 0 ? t('ui.npc.more', { count: below.length }) : '';
  }
  list.addEventListener('scroll', countBelow, { passive: true });

  /** Now, and once the window is laid out: only then the rows have their places. */
  function measure(): void {
    const run = () => {
      fade();
      countBelow();
    };
    run();
    globalThis.requestAnimationFrame?.(run);
  }

  /** The leaf with what the person says; the same words are not said again. */
  function drawLeaf(): HTMLElement {
    const { text, question } = said;
    const eyebrow = question !== null && h('p', 'rl-eyebrow', {}, question);
    return paper('dlg-paper dlg-paper--say', eyebrow, spoken(text));
  }

  /** Everything as it is now; only what changed is built again. */
  function draw(): void {
    if (!shown) return;
    view = talkView(shown, extension.rows(person.id), options.heard);
    const calls = (one: TalkTab) => guests.find(({ id }) => id === one)?.calls?.() ?? null;
    tabs.set({ selected: tab, empty: isBare, waiting: waitingCount(view), calls });
    panel.setAttribute('aria-labelledby', tabs.idOf(tab));
    root.dataset.tab = tab;
    // One tab more needs a higher window (npc-dialogue.css).
    root.classList.toggle('is-keeper', !isEmpty(view.chest) || guests.length > 0);
    if (page || own) return;
    const leaf = JSON.stringify(said);
    if (leaf !== leafText || list.parentElement !== panel) {
      leafText = leaf;
      setText(live, said.text);
      setKids(panel, drawLeaf(), list);
    }
    lit = keptRow(view[tab], lit);
    const key = JSON.stringify([tab, view[tab]]);
    if (key !== model) {
      const focused = rows.some(({ button }) => button === document.activeElement);
      const before = rows.map(({ id }) => id).join();
      model = key;
      rows = [];
      const { sections, grey } = view[tab];
      setKids(
        list,
        sections.map(sectionView),
        grey.length > 0 && h('ul', 'dlg-grey', {}, grey.map(greyLine)),
        isEmpty(view[tab]) && h('p', 'dlg-grey dlg-grey--none', {}, t(`ui.npc.none.${tab}`)),
      );
      // Another row may lie under the finger or the light now.
      if (rows.map(({ id }) => id).join() !== before) shownAtMs = now();
      list.scrollTop = 0;
      if (focused) focusLit(false);
    }
    light(lit);
    measure();
  }

  // --- the light and the focus --------------------------------------------------------------------------

  /** Lights a row; while another control of the window has the focus, none carries the key. */
  function light(id: string | null): void {
    lit = id;
    const { activeElement } = document;
    const elsewhere = pressesButton(root) && !rows.some(({ button }) => button === activeElement);
    for (const row of rows) {
      row.button.classList.toggle('is-lit', row.id === id && !elsewhere);
      row.button.tabIndex = row.id === id ? 0 : -1;
    }
  }
  const relight = () => {
    const on = rows.find(({ button }) => button === document.activeElement);
    light(on ? on.id : lit);
  };
  root.addEventListener('focusin', relight);
  root.addEventListener('focusout', relight);

  /** The focus goes to the lit row; without one to the window, so that no old button keeps the keys. */
  function focusLit(ring = true): void {
    const button = rows.find(({ id }) => id === lit)?.button;
    if (button) focusOn(button, ring);
    else focusOn(root, false);
    // The first and the last row bring what stands above and below them.
    if (button && lit === stepRow(view[tab], null, 'last')) {
      list.querySelector('.dlg-grey')?.scrollIntoView({ block: 'nearest' });
    }
    button?.scrollIntoView({ block: 'nearest' });
  }

  function moveLight(step: -1 | 1 | 'first' | 'last'): void {
    light(stepRow(view[tab], lit, step));
    focusLit();
  }

  // --- where the player is --------------------------------------------------------------------------------

  /** Nobody introduces themselves twice. */
  const greetingAgain = (): string => {
    const key = start.textKey;
    const again = key.replace(FIRST_WORDS, '.again');
    const text = t(again);
    return text === again ? t(key) : text;
  };

  const say = (text: string, question: string | null = null) => {
    said = { text: bindShort(text), question };
  };

  /** Another node, page or tab: the reason of an empty tab goes, a question still out is not waited for. */
  function turn(): void {
    setText(why, '');
    if (asked) Object.assign(asked, { wanted: false, door: null });
  }

  function dropPage(): void {
    page = null;
    delete root.dataset.page;
    dropOwn();
  }

  function dropOwn(): void {
    own?.content.destroy();
    own = null;
  }

  /** From a page or an answer back to the greeting. */
  function toStart(words?: string): void {
    const unseen = greetingWaits && (page ?? own) !== null && words === undefined;
    if (unseen) say(t(start.textKey));
    else if (page || own || said.question !== null || words !== undefined)
      say(words ?? greetingAgain());
    dropPage();
    if (!unseen) return;
    greetingWaits = false;
    options.greeted?.(start.textKey);
  }

  /** The person has nothing for this tab; one of another feature has no rows. */
  const isBare = (one: TalkTab): boolean =>
    isEmpty(view[one]) && !guests.some(({ id }) => id === one);
  /** The chosen tab stays one also when its last quest is gone. */
  const isGrey = (one: TalkTab): boolean => one !== tab && isBare(one);

  /** A tab was pressed. */
  function pick(to: TalkTab): void {
    if (isGrey(to)) {
      setText(why, t(`ui.npc.none.${to}`));
      measure();
      return;
    }
    const guest = guests.find(({ id }) => id === to);
    if (guest) {
      mountTab(guest);
      return;
    }
    turn();
    toStart();
    if (to !== tab) lit = null;
    tab = to;
    shownAtMs = now();
    draw();
    if (options.mayFocus()) focusLit();
    // „Obchod“ and „Úschova“ open theirs at once; only several shops have to be told apart.
    const [door, ...others] = to === 'shop' || to === 'chest' ? rowsOf(view[to]) : [];
    if (!door || others.length > 0) return;
    if (!options.choose(door.id) && asked) asked.door = door.id;
  }

  /** V3: a tab of another feature. The words on the leaf wait behind it, as behind a page. */
  function mountTab(guest: TalkTabPart): void {
    turn();
    if (own?.tab !== guest.id) {
      dropPage();
      own = { tab: guest.id, content: guest.mount(person.id, tabHost) };
      tab = guest.id;
      shownAtMs = now();
      model = '';
      rows = [];
      setKids(panel, own.content.element);
      draw();
      measure();
    }
    own.content.focus();
  }

  const host: DialogueHost = {
    openPage(element, keys) {
      turn();
      dropOwn();
      page = { keys };
      // Also over an answer: the words of a quest belong to „Úkoly“, and so does the way back.
      tab = 'quests';
      shownAtMs = now();
      model = '';
      rows = [];
      setKids(panel, element);
      root.dataset.page = 'extension';
      draw();
      if (!element.contains(document.activeElement)) host.focus(root);
    },
    closePage(words) {
      if (!page && words === undefined) return;
      turn();
      toStart(words);
      tab = 'quests';
      shownAtMs = now();
      draw();
      if (options.mayFocus()) focusLit();
    },
    refresh: draw,
    leave: options.close,
    confirmKey,
    focus(element) {
      if (options.mayFocus()) focusOn(element, false);
    },
  };

  const tabHost: TalkTabHost = {
    confirmKey,
    changed: () => (shownAtMs = now()),
    focus: (element) => host.focus(element),
  };

  function show(dialogue: NpcDialogueMessage, takeFocus: boolean): void {
    const before = shown?.node;
    // A greeting is no answer; behind the same one again it may still be on its way.
    const same = dialogue.node === start.node;
    const question = same || GREETING.test(dialogue.textKey) ? null : asked;
    if (!same) asked = null;
    shown = dialogue;
    root.dataset.node = dialogue.node;
    if (question?.wanted) {
      say(t(dialogue.textKey), question.question);
      draw();
      light(leadingRow(view.ask));
    } else if (!question && dialogue.node !== before) {
      start = dialogue;
      greetingWaits = extension.speaksFirst?.(person.id) === true;
      say(t(dialogue.textKey));
      dropPage();
      tab = openingTab(talkView(dialogue, extension.rows(person.id), options.heard));
      lit = null;
      draw();
    } else {
      draw();
      if (question?.door) options.choose(question.door);
      return;
    }
    setText(why, '');
    shownAtMs = now();
    if (takeFocus) focusLit();
  }

  // --- keys -----------------------------------------------------------------------------------------------

  /** A button of the window that is no part of an open page has the focus: a tab, „Odejít“, ×. */
  const beside = (): boolean => pressesButton(root) && !panel.contains(document.activeElement);

  /** M4.16: the focused button or row, else the gold button of the page or the lit row. */
  function confirm(): void {
    const { activeElement } = document;
    // A card of a reward is only a choice, as for `Enter`.
    if (pressesButton(root) && !activeElement?.matches('[role="radio"]')) {
      (activeElement as HTMLElement).click();
    } else if (page) page.keys(ENTER);
    else if (own) own.content.keys(ENTER);
    else rows.find(({ id }) => id === lit)?.button.click();
  }

  /** Arrows, `Home` and `End`. */
  function move(event: KeyboardEvent): KeyUse {
    const back = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
    const step = event.key === 'Home' ? 'first' : event.key === 'End' ? 'last' : back ? -1 : 1;
    const sideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    if (tabs.hasFocus()) tabs.step(step);
    else if (page) {
      if (typeof step === 'number' && !sideways) {
        // The text on the leaf, or in a low room the whole leaf (quest-page.css).
        for (const part of panel.querySelectorAll('.rl-scroll, .rl-paper__body')) {
          part.scrollBy({ top: step * SCROLL_PX });
        }
      }
    } else if (!own && !sideways) moveLight(step);
    return 'used';
  }

  const detach = extension.attach?.(person.id, host);

  return {
    element: root,
    get greetingWaits() {
      return greetingWaits;
    },
    destroy() {
      dropPage();
      detach?.();
    },
    show,
    escape() {
      if (own?.content.escape()) return true;
      if (!page) return false;
      host.closePage();
      return true;
    },
    key(event) {
      const digit = digitOf(event.code);
      if (digit !== null) {
        const to = tabOfDigit(digit, guests[0]?.id ?? null);
        // Never the action bar, also for a number without a tab; the key of a grey tab does nothing.
        if (to !== null && !event.repeat && !isGrey(to)) tabs.press(to);
        return 'used';
      }
      if (!beside() && (page ?? own?.content)?.keys(event) === true) return 'used';
      if (event.key === 'Tab') {
        stepFocus(root, event.shiftKey);
        return 'used';
      }
      if (options.confirms(event.code)) {
        if (!event.repeat && !tooSoon()) confirm();
        return 'used';
      }
      switch (event.key) {
        case 'ArrowDown':
        case 'ArrowUp':
        case 'ArrowLeft':
        case 'ArrowRight':
        case 'Home':
        case 'End':
          return move(event);
        case 'Enter':
        case ' ':
          if (pressesButton(root)) return 'native';
          // Nothing focused (a mouse press on the frame): Enter takes the lit answer.
          if (event.key === 'Enter' && !page) confirm();
          return event.key === 'Enter' ? 'used' : 'pass';
        default:
          return 'pass';
      }
    },
  };
}
