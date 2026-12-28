/**
 * D1 (docs/modules/client-party.md): the window „Družina“: a card that waits, who goes along, and who is in the game now. A press on a row invites, so nobody
 * types a name on glass. It stands in the slot of the large windows, the world runs on beside it.
 */
import type { PartyListMessage } from '@ronnage/protocol';
import { oneWindow, type ClientFeaturePart } from '../../host/parts';
import type { Translate } from '../../i18n/translator';
import { isTextEntry } from '../../input/escape-key';
import type { Friend, Invitation } from '../../party/party-store';
import { seatColor } from '../../party/seats';
import { leftInHud } from '../dom';
import {
  bindWindowKeys,
  closeButton,
  focusOn,
  frame,
  h,
  paper,
  pressesButton,
  scrollFade,
  setKids,
  setOff,
  setVars,
  stepFocus,
  textButton,
  type KeyUse,
} from '../ledger';
import '../ledger/ledger.css';
import { classEmblem } from '../lobby/class-emblem';
import './party-window.css';

export interface PartyWindowView {
  readonly invite: Invitation | null;
  readonly friends: readonly Friend[];
  /** The own bond has room for another one. */
  readonly room: boolean;
  /** Null = the answer is still on its way. */
  readonly people: PartyListMessage['people'] | null;
  /** Names that got an invitation a moment ago. */
  readonly asked: ReadonlySet<string>;
  /** After a restart: for whom the bond waits. */
  readonly awaited: readonly string[] | null;
}

export interface PartyWindowOptions {
  readonly t: Translate;
  /** Layer of the large windows. */
  readonly slot: HTMLElement;
  readonly classColor: (classId: string) => string | undefined;
  readonly view: () => PartyWindowView;
  readonly invite: (name: string) => void;
  /** A row was pressed that cannot be invited. */
  readonly refused: (i18nKey: string) => void;
  readonly answer: (id: number, yes: boolean) => void;
  readonly remove: (member: number) => void;
  readonly leave: () => void;
  /** Asks the server who is in the game. */
  readonly ask: () => void;
  readonly changed: (open: boolean) => void;
  readonly sounds: { open(): void; close(): void };
  readonly keysEnabled: () => boolean;
}

export interface PartyWindow {
  readonly isOpen: boolean;
  toggle(): void;
  close(): void;
  /** What it shows has changed; nothing while it is closed. */
  refresh(): void;
  readonly part: ClientFeaturePart;
  destroy(): void;
}

const ENTER_MS = 450;
/** So often the open window asks again who is in the game (ms). */
const ASK_EVERY_MS = 15_000;

export function createPartyWindow(options: PartyWindowOptions): PartyWindow {
  const { slot, sounds, t } = options;
  let element: HTMLElement | null = null;
  let body: HTMLElement | null = null;
  let updateFade: () => void = () => undefined;
  let timer: ReturnType<typeof setInterval> | null = null;
  let shown = '';
  let asks = false;

  const emblem = (classId: string) => classEmblem(classId, options.classColor(classId));
  const facts = ({ classId, level }: { classId: string; level: number }) =>
    t('ui.party.list_row', { class: t(`${classId}.name`), level });
  const who = (name: string, words: string) =>
    h('span', 'party-row__who', {}, h('b', '', {}, name), h('small', '', {}, words));

  const inviteRow = ({ id, name }: Invitation) => {
    const yes = textButton('ink', () => options.answer(id, true), t('ui.party.accept'));
    yes.dataset.row = 'yes';
    const no = textButton('ink', () => options.answer(id, false), t('ui.party.decline'));
    no.dataset.row = 'no';
    return h(
      'section',
      'party-asked',
      {},
      h('p', '', {}, t('ui.party.card', { name })),
      h('div', 'party-asked__answers', {}, yes, no),
    );
  };
  const friendRow = (friend: Friend) => {
    const { classId, member, mine, name, seat } = friend;
    const remove = mine && textButton('ink', () => options.remove(member), t('ui.party.remove'));
    if (remove) remove.dataset.row = `remove:${member}`;
    const row = h(
      'li',
      'party-row party-row--friend',
      {},
      emblem(classId),
      who(name, facts(friend)),
      remove,
    );
    setVars(row, { '--seat': seatColor(seat) });
    return row;
  };
  const leaveRow = () => {
    if (!asks) {
      const leave = textButton('ink', () => ask(true), t('ui.party.leave'));
      leave.dataset.row = 'leave';
      return h('div', 'party-leave', {}, leave);
    }
    const yes = textButton('danger', () => options.leave(), t('ui.party.leave_confirm'));
    yes.dataset.row = 'leave-yes';
    const no = textButton('ink', () => ask(false), t('ui.party.leave_cancel'));
    no.dataset.row = 'leave';
    return h('div', 'party-leave', {}, h('p', '', {}, t('ui.party.leave_question')), yes, no);
  };
  const personRow = (
    person: PartyListMessage['people'][number],
    { asked, friends, room }: PartyWindowView,
  ) => {
    const { classId, name, taken } = person;
    const waits = asked.has(name);
    const words = taken ? t('ui.party.list_taken') : waits ? t('ui.party.list_asked') : '';
    const row = h(
      'button',
      'party-row party-row--person',
      { type: 'button', 'data-testid': 'party-person' },
      emblem(classId),
      who(name, facts(person)),
      words === ''
        ? room && h('span', 'party-row__invite', {}, t('ui.party.list_invite'))
        : h('span', 'party-row__words', {}, words),
    );
    row.dataset.row = `person:${name}`;
    const off = taken === true || waits || !room;
    setOff(row, off);
    row.addEventListener('click', () => {
      if (row.getAttribute('aria-disabled') !== 'true') options.invite(name);
      // He cannot come here, but he can ask for the own character.
      else if (taken && room)
        options.refused(friends.length === 0 ? 'ui.party.nobody_free' : 'error.party.taken');
    });
    return h('li', '', {}, row);
  };

  function ask(on: boolean): void {
    asks = on;
    refresh();
    focusRow(on ? 'leave-yes' : 'leave');
  }
  const focusRow = (row: string | undefined) => {
    const next = [...(body?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].find(
      (node) => node.dataset.row === row,
    );
    focusOn(next ?? element);
  };

  function refresh(): void {
    if (!element || !body) return;
    const view = options.view();
    if (view.friends.length === 0) asks = false;
    const { asked, awaited, friends, invite, people, room } = view;
    // Only what a row says: places and health change all the time.
    const key = JSON.stringify([
      [...asked, asks, awaited, invite?.id, people, room],
      friends.map(({ level, member, mine }) => [level, member, mine]),
    ]);
    if (key === shown) return;
    shown = key;
    const active = document.activeElement;
    const focused = active instanceof HTMLElement && element.contains(active) ? active : null;
    const list = body.querySelector('.party-people');
    const top = list?.scrollTop ?? 0;
    const others = people?.filter(({ name }) => !friends.some((friend) => friend.name === name));
    const nobodyFree =
      others !== undefined && others.length > 0 && others.every((one) => one.taken);
    const rows = h('ol', 'party-people', { role: 'list', 'data-testid': 'party-people' });
    setKids(
      rows,
      !others
        ? null
        : others.length === 0
          ? h('li', 'party-people__empty', {}, t('ui.party.list_empty'))
          : others.map((person) => personRow(person, view)),
    );
    // Three rows and a button need no whole leaf.
    element.classList.toggle('is-full', !room);
    const again = textButton('ink', options.ask, t('ui.party.list_refresh'));
    again.dataset.row = 'refresh';
    setKids(
      body,
      invite && inviteRow(invite),
      friends.length > 0
        ? h(
            'section',
            'party-together',
            {},
            h('ul', '', { role: 'list' }, friends.map(friendRow)),
            leaveRow(),
          )
        : !invite &&
            h(
              'p',
              'party-window__words',
              {},
              awaited
                ? t('ui.party.again', { names: awaited.join(', ') })
                : t(nobodyFree ? 'ui.party.nobody_free' : 'ui.party.nobody'),
            ),
      // With no room for another one nobody can be invited.
      room && [
        h('header', 'party-list-head', {}, h('h3', '', {}, t('ui.party.list')), again),
        rows,
      ],
    );
    rows.scrollTop = top;
    updateFade = scrollFade(rows);
    updateFade();
    if (focused) focusRow(focused.dataset.row);
  }

  function open(): void {
    if (element) return;
    const takeFocus = !isTextEntry(document.activeElement);
    body = h('div', 'party-window__body');
    element = frame('party-window', t('ui.party.title'));
    element.setAttribute('data-testid', 'party-window');
    element.append(
      h(
        'header',
        'party-head',
        {},
        h('h2', 'rl-title', {}, t('ui.party.title')),
        closeButton(t('ui.common.close'), close),
      ),
      paper('party-paper', body),
    );
    const opened = element;
    opened.classList.add('is-entering');
    setTimeout(() => opened.classList.remove('is-entering'), ENTER_MS);
    shown = '';
    asks = false;
    options.ask();
    timer = setInterval(options.ask, ASK_EVERY_MS);
    slot.append(opened);
    refresh();
    options.changed(true);
    sounds.open();
    if (takeFocus) focusOn(opened);
  }

  function close(): void {
    if (!element) return;
    const { activeElement } = document;
    const focused = activeElement instanceof HTMLElement && element.contains(activeElement);
    element.remove();
    element = null;
    body = null;
    if (timer !== null) clearInterval(timer);
    timer = null;
    // The keys go back to the world.
    if (focused) activeElement.blur();
    sounds.close();
    options.changed(false);
  }

  const key = (event: KeyboardEvent): KeyUse => {
    if (!element) return 'pass';
    switch (event.key) {
      case 'Tab':
        stepFocus(element, event.shiftKey);
        return 'used';
      case 'ArrowUp':
      case 'ArrowDown':
        stepFocus(element, event.key === 'ArrowUp');
        return 'used';
      case 'Enter':
        return pressesButton(element) ? 'native' : 'pass';
      case ' ':
        // It also picks up and talks: it belongs to the window only on one of its buttons.
        return pressesButton(element) ? 'native' : 'pass';
      default:
        return 'pass';
    }
  };
  const unbindKeys = bindWindowKeys(window, {
    current: () => (element && options.keysEnabled() ? { element, key } : null),
  });

  return {
    get isOpen() {
      return element !== null;
    },
    toggle: () => (element ? close() : open()),
    close,
    refresh,
    part: oneWindow({
      id: 'party',
      group: 'large',
      isOpen: () => element !== null,
      close,
      rect: () => element?.getBoundingClientRect() ?? null,
      left: () => leftInHud(element),
      coversChat: 'when_narrow',
    }),
    destroy() {
      close();
      unbindKeys();
    },
  };
}
