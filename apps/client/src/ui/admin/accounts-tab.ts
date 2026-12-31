/**
 * The tab „Uživatelé“ of „Správa hry“ (docs/milestones/U1.md, docs/modules/client-admin.md), for an admin only: the people behind the characters, what
 * these own, and the guests. An own chunk with its style (`accounts-panel.ts` loads it).
 *
 * It reads. Whatever changes somebody goes through the buttons and dialogs of the panel (`actionButton`). All it knows lives in this closure and goes
 * with it: never into the storage of the browser, the chat, the console or a bug report. Texts of the server only through `textContent`.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import {
  ACCOUNT_LIST_KINDS,
  ACCOUNT_LIST_ORDERS,
  type AccountListKind,
  type AccountPlace,
  type GmAccountCharacter,
  type GmAccountItem,
  type GmAccountItemsMessage,
  type GmAccountMessage,
  type GmAccountRow,
  type GmAccountsMessage,
  type GmCommandPayload,
  type GmGuestsMessage,
} from '@ronnage/protocol';
import {
  accountActions,
  ACCOUNTS_SEARCH_PAUSE_MS,
  characterActions,
  FIRST_WISH,
  isAnswerTo,
  isOwnAccount,
  isSamePlace,
  itemsCommand,
  lastPageOf,
  listCommand,
  namesake,
  pagesAround,
  placeView,
  searchText,
  seenText,
  toGmAccount,
  toGmAccountItems,
  toGmAccounts,
  type AccountsWish,
  type CharacterAction,
  type PlaceRef,
} from '../../admin/accounts';
import { ADMIN_PENDING_TIMEOUT_MS, type AdminViewer } from '../../admin/admin-model';
import {
  isBannedAt,
  isMutedUntilAt,
  lookupBanText,
  lookupMuteText,
  type AdminLookupAction,
} from '../../admin/admin-sanctions';
import { rowAfterKey } from '../../admin/quest-overview';
import type { Translate } from '../../i18n/translator';
import { catalogItem, currencyAmountText, itemDisplayName } from '../../inventory/item-catalog';
import { rarityColor } from '../../inventory/loot-model';
import { itemArt } from '../art-icon';
import { el } from '../dom';
import { nextIndex } from '../overlay';
import type { DialogTarget } from './admin-dialogs';
import {
  adminButton,
  adminInput,
  adminSelect,
  copyableValue,
  keepFocus,
  muted,
  selectBox,
  tx,
} from './admin-dom';
import { createGuestsCard } from './guests-card';
import './accounts-tab.css';

export type AccountsAction = CharacterAction | AdminLookupAction;

export interface AccountsTabOptions {
  t: Translate;
  items: ItemCatalog | null;
  now: () => number;
  viewer: () => AdminViewer;
  command: (payload: GmCommandPayload) => void;
  /** Forgets the questions of this name that still wait for their turn. */
  drop: (cmd: 'account_show' | 'account_items') => void;
  /** A button of the panel that does this to somebody, with its dialog. */
  actionButton: (action: AccountsAction, target: DialogTarget) => HTMLButtonElement;
}

export interface AccountsTab {
  readonly element: HTMLElement;
  /** Asks again for all that is on screen. */
  refresh(): void;
  /** One of the three messages of the server. `asked` = the oldest `accounts_list` without an answer. */
  hear(type: string, payload: unknown, asked: GmCommandPayload | null): void;
  /** `gm_result` of one of the three commands. */
  answered(command: GmCommandPayload, ok: boolean, text: string): void;
  renderGuests(guests: GmGuestsMessage | null): void;
  dispose(): void;
}

/** The turn in the queue of the panel comes on top of the time the server gets. */
const LOST_MS = ADMIN_PENDING_TIMEOUT_MS + 3_000;

/** One question on its way: `about` until the answer is here, or nobody waits for it any more. */
class Question<T> {
  about: T | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly lost: () => void) {}

  ask(about: T): void {
    this.end();
    this.about = about;
    this.timer = setTimeout(() => {
      this.about = null;
      this.lost();
    }, LOST_MS);
  }

  end(): void {
    clearTimeout(this.timer);
    this.about = null;
  }
}

const PLACE_ACTION = 'place-';

export function createAccountsTab(options: AccountsTabOptions): AccountsTab {
  const { t, items, command } = options;
  const text = (key: string, params?: Record<string, string | number>) =>
    t(`ui.admin.accounts.${key}`, params);
  const when = (at: number) => t('ui.admin.history.datetime', { at });
  const noAnswer = () => text('no_answer');

  // --- what it knows --------------------------------------------------------------------------------

  let wish: AccountsWish = FIRST_WISH;
  let page: GmAccountsMessage | null = null;
  let listFailed: string | null = null;
  let selected: string | null = null;
  let account: GmAccountMessage | null = null;
  let accountFailed: string | null = null;
  let open: PlaceRef | null = null;
  let things: GmAccountItemsMessage | null = null;
  let thingsFailed: string | null = null;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  /** One at a time: its answer does not say what was searched for. */
  const listQuestion = new Question<{ wish: AccountsWish; payload: GmCommandPayload }>(() => {
    listFailed = noAnswer();
    paintList();
  });
  const accountQuestion = new Question<string>(() => {
    accountFailed = noAnswer();
    paintDetail();
  });
  const thingsQuestion = new Question<PlaceRef>(() => {
    thingsFailed = noAnswer();
    paintDetail();
  });

  function askList(): void {
    listFailed = null;
    // The answer to the one on its way asks the next one.
    if (listQuestion.about === null) {
      const payload = listCommand(wish);
      listQuestion.ask({ wish, payload });
      command(payload);
    }
    paintList();
  }
  function askAccount(id: string): void {
    accountFailed = null;
    accountQuestion.ask(id);
    options.drop('account_show');
    command({ cmd: 'account_show', account: id });
  }
  function askThings(place: PlaceRef): void {
    thingsFailed = null;
    thingsQuestion.ask(place);
    options.drop('account_items');
    command(itemsCommand(place));
  }

  function setWish(next: Partial<AccountsWish>): void {
    clearTimeout(searchTimer);
    if (next.kind !== undefined && next.kind !== wish.kind) forgetAccount();
    // What stands in the field counts, also when nobody has waited for the pause of the search.
    const query = searchText(search.value);
    // Anything but turning a page starts at the first one; a page of another search is not one of this.
    const offset = query === wish.query ? (next.offset ?? 0) : 0;
    wish = { ...wish, ...next, query, offset };
    paintFilter();
    askList();
  }
  function forgetAccount(): void {
    selected = account = accountFailed = null;
    accountQuestion.end();
    options.drop('account_show');
    closePlace();
    paintDetail();
  }
  function select(id: string): void {
    if (id !== selected) {
      selected = id;
      account = null;
      closePlace();
    }
    askAccount(id);
    paintSelection();
    paintDetail();
  }
  function closePlace(): void {
    open = null;
    things = null;
    thingsFailed = null;
    thingsQuestion.end();
    options.drop('account_items');
  }
  function togglePlace(place: PlaceRef): void {
    const isOpen = isSamePlace(open, place);
    closePlace();
    if (!isOpen) {
      open = place;
      askThings(place);
    }
    paintDetail();
  }

  // --- filter ---------------------------------------------------------------------------------------

  const kinds = ACCOUNT_LIST_KINDS.map((kind) => {
    const count = el('span', { className: 'admin-accounts__count' });
    const pick = () => {
      if (kind !== wish.kind) setWish({ kind });
    };
    const node = adminButton('', pick, 'secondary', true);
    node.append(el('span', { text: text(`kind.${kind}`) }), count);
    node.setAttribute('role', 'radio');
    node.setAttribute('data-kind', kind);
    return { kind, node, count };
  });
  const kindGroup = el(
    'div',
    {
      className: 'admin__chips admin-accounts__kinds',
      attrs: { role: 'radiogroup', 'aria-label': text('kinds') },
    },
    ...kinds.map(({ node }) => node),
  );
  kindGroup.addEventListener('keydown', (event) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const at = kinds.findIndex(({ kind }) => kind === wish.kind);
    const next = by === undefined ? undefined : kinds[nextIndex(at, by, kinds.length)];
    if (!next) return;
    event.preventDefault();
    setWish({ kind: next.kind });
    next.node.focus();
  });

  const search = adminInput({
    type: 'text',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
    'aria-label': text('search'),
    'data-testid': 'admin-accounts-search',
  });
  const searchNow = () => {
    clearTimeout(searchTimer);
    const query = searchText(search.value);
    if (query !== wish.query) setWish({});
  };
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(searchNow, ACCOUNTS_SEARCH_PAUSE_MS);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    searchNow();
  });

  const order = adminSelect({
    'aria-label': text('orders'),
    'data-testid': 'admin-accounts-order',
  });
  order.append(
    ...ACCOUNT_LIST_ORDERS.map((one) =>
      el('option', { attrs: { value: one }, text: text(`order.${one}`) }),
    ),
  );
  order.addEventListener('change', () => {
    const next = ACCOUNT_LIST_ORDERS.find((one) => one === order.value);
    if (next) setWish({ order: next });
  });

  const refresh = () => {
    askList();
    if (selected !== null) askAccount(selected);
    if (open !== null) askThings(open);
  };
  const refreshButton = adminButton(text('refresh'), () => {
    if (wish.kind === 'guest') command({ cmd: 'guests' });
    refresh();
  });
  refreshButton.setAttribute('data-testid', 'admin-accounts-refresh');
  const numbers = el('p', {
    className: 'admin__muted admin-accounts__numbers',
    attrs: { 'data-testid': 'admin-accounts-numbers' },
  });
  const door = createGuestsCard(t, command);
  const doorBox = el('div', { className: 'admin-accounts__door' }, door.element);

  function paintFilter(): void {
    const counts = page?.counts;
    for (const { kind, node, count } of kinds) {
      const on = kind === wish.kind;
      const people = counts && (kind === 'guest' ? counts.guests : counts.players);
      count.textContent = people === undefined ? '' : String(people);
      node.setAttribute('aria-checked', String(on));
      node.setAttribute('tabindex', on ? '0' : '-1');
    }
    search.setAttribute('placeholder', text(`search_${wish.kind}`));
    numbers.textContent = counts
      ? text('numbers', { new: counts.newInWeek, active: counts.activeInDay })
      : '';
    // They count players; the card of the guests has its own.
    numbers.hidden = wish.kind === 'guest';
    doorBox.hidden = wish.kind !== 'guest';
  }

  // --- list -----------------------------------------------------------------------------------------

  const rows = el('ul', { className: 'admin__bug-rows' });
  const said = el('div', { className: 'admin-accounts__said', attrs: { role: 'status' } });
  const range = el('span', {
    className: 'admin__muted',
    attrs: { 'data-testid': 'admin-accounts-range' },
  });
  const turn = (to: 'previous' | 'next') => {
    const node = adminButton(
      text(to),
      () => {
        const offset = page && pagesAround(page)[to];
        if (offset === null || node.getAttribute('aria-disabled') === 'true') return;
        list.scrollTop = 0;
        // On a phone the box around it scrolls (accounts-tab.css).
        listBox.scrollTop = 0;
        setWish({ offset });
      },
      'secondary',
      true,
    );
    node.setAttribute('data-turn', to);
    return node;
  };
  const [earlier, later] = [turn('previous'), turn('next')];
  const pages = el('div', { className: 'admin__bug-more' }, earlier, range, later);
  const list = el(
    'div',
    {
      className: 'admin-accounts__rows',
      attrs: { role: 'group', 'aria-label': text('list'), 'data-testid': 'admin-accounts-list' },
    },
    rows,
    said,
  );
  const listBox = el('div', { className: 'admin__bug-list admin-accounts__list' }, list, pages);
  list.addEventListener('keydown', (event) => {
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    const ids = page?.rows.map(({ id }) => id) ?? [];
    const next = rowAfterKey(ids, selected, event.key);
    if (next === null) return;
    event.preventDefault();
    if (next !== selected) select(next);
    rows.querySelector<HTMLElement>(`[data-account="${next}"]`)?.focus();
  });

  const chip = (tone: string, words: string) =>
    el('span', { className: `admin__chip admin__chip--${tone}`, text: words });
  const tag = (words: string, isOwn = false) =>
    el('span', { className: `admin__tag${isOwn ? ' admin__tag--own' : ''}`, text: words });
  const heading = (email: string | null, characters: readonly { name: string }[]) =>
    email ?? characters[0]?.name ?? text('guest_without_character');
  const tagsOf = (
    role: GmAccountRow['role'],
    characters: Parameters<typeof isOwnAccount>[0],
  ): HTMLElement[] => [
    ...(role === 'player' ? [] : [tag(t(`ui.admin.role_${role}`))]),
    ...(isOwnAccount(characters, options.viewer().ownName)
      ? [tag(t('ui.admin.own_tag'), true)]
      : []),
  ];

  const rowOf = (row: GmAccountRow, kind: AccountListKind, nowMs: number): HTMLElement => {
    const { characters, email } = row;
    const name = heading(email, characters);
    const chips = [
      row.online ? chip('ok', t('ui.admin.lookup.online')) : null,
      isBannedAt(row.bannedUntil, nowMs) ? chip('danger', t('ui.admin.lookup.kind_ban')) : null,
      isMutedUntilAt(row.mutedUntil, nowMs) ? chip('warn', t('ui.admin.lookup.kind_mute')) : null,
      kind === 'player' && !row.emailVerified ? chip('quiet', text('unverified')) : null,
    ];
    const last =
      kind === 'guest' && !row.online
        ? `${tx(t, seenText(row))} · ${leavesText(row.leavesAt)}`
        : tx(t, seenText(row));
    const node = el(
      'button',
      {
        className: 'admin__bug-row admin-accounts__row',
        attrs: { type: 'button', 'data-account': row.id },
      },
      el(
        'span',
        { className: 'admin__bug-row-head' },
        el(
          'span',
          { className: 'admin-accounts__who' },
          el('span', { className: 'admin-accounts__name', text: name, attrs: { title: name } }),
          ...tagsOf(row.role, characters),
        ),
        el('span', { className: 'admin-accounts__chips' }, ...chips),
      ),
      el('span', { className: 'admin-accounts__characters', text: charactersText(row) }),
      row.deletedMatch === undefined
        ? null
        : el('span', {
            className: 'admin-accounts__characters admin-accounts__found',
            text: text('found_deleted', { name: row.deletedMatch }),
          }),
      el('span', { className: 'admin__bug-meta', text: last }),
    );
    node.addEventListener('click', () => select(row.id));
    return el('li', {}, node);
  };

  /** The row of a guest has the name of his one character for a heading. */
  const charactersText = ({ email, characters }: GmAccountRow) =>
    characters.length === 0
      ? text('no_character')
      : characters
          .map(({ name, level, classId }) =>
            email === null
              ? `${text('level', { level })} · ${t(`${classId}.name`)}`
              : text('short', { name, level }),
          )
          .join(' · ');
  /** In the past = the next clean-up of the server takes him. */
  const leavesText = (at: number | null | undefined) =>
    typeof at !== 'number'
      ? text('leaves_unknown')
      : at <= options.now()
        ? text('leaves_soon')
        : text('leaves', { at });

  function paintSelection(): void {
    const ids = page?.rows.map(({ id }) => id) ?? [];
    const reachable = selected !== null && ids.includes(selected) ? selected : ids[0];
    for (const item of Array.from(rows.children)) {
      const node = item.children[0];
      if (!node) continue;
      const id = node.getAttribute('data-account');
      node.classList.toggle('admin__bug-row--selected', id === selected);
      if (id === selected) node.setAttribute('aria-current', 'true');
      else node.removeAttribute('aria-current');
      node.setAttribute('tabindex', id === reachable ? '0' : '-1');
    }
  }

  function paintList(): void {
    const isWaiting = listQuestion.about !== null;
    // Of the other kind, or from before a failure: gone at once, else the old rows stay until the new ones are here.
    const shown = page?.kind === wish.kind && listFailed === null ? page : null;
    const nowMs = options.now();
    keepFocus(
      list,
      () => {
        rows.replaceChildren(
          ...(shown?.rows ?? []).map((row) => rowOf(row, shown?.kind ?? 'player', nowMs)),
        );
        const isEmpty = (shown?.rows.length ?? 0) === 0;
        said.hidden = !isEmpty;
        if (isEmpty) said.replaceChildren(...saidOfList(shown));
      },
      ['data-account', 'data-action'],
      () => rows.querySelector<HTMLElement>('[data-account]') ?? refreshButton,
    );
    paintSelection();
    list.setAttribute('aria-busy', String(isWaiting));
    list.classList.toggle('admin-accounts__rows--old', isWaiting && shown !== null);
    const around = shown ? pagesAround(shown) : { previous: null, next: null };
    pages.hidden = shown === null || (around.previous === null && shown.total === 0);
    // `aria-disabled`: a button that is off would lose the focus of whoever turns the pages.
    earlier.setAttribute('aria-disabled', String(around.previous === null || isWaiting));
    later.setAttribute('aria-disabled', String(around.next === null || isWaiting));
    range.textContent =
      shown && shown.rows.length > 0
        ? text('range', {
            from: shown.offset + 1,
            to: shown.offset + shown.rows.length,
            total: shown.total,
          })
        : '';
  }
  function saidOfList(shown: GmAccountsMessage | null): HTMLElement[] {
    if (listFailed !== null) {
      const retry = adminButton(text('retry'), askList);
      retry.setAttribute('data-action', 'retry');
      return [muted(listFailed), retry];
    }
    if (shown === null || listQuestion.about !== null) return [muted(t('ui.loading'))];
    if (wish.query === '') return [muted(text(`nobody_${wish.kind}`))];
    const everybody = adminButton(text('clear_search'), () => {
      search.value = '';
      search.focus();
      searchNow();
    });
    everybody.setAttribute('data-action', 'everybody');
    return [muted(text('no_match')), everybody];
  }

  // --- one account ----------------------------------------------------------------------------------

  const detail = el('section', {
    className: 'admin__bug-detail admin-accounts__detail',
    attrs: { 'aria-label': text('detail'), 'data-testid': 'admin-accounts-detail' },
  });
  let drawnFor: string | null = null;

  const copied = (value: string, title: string, action: string) => {
    const node = copyableValue(value, {
      copy: t('ui.admin.tools.copy'),
      copied: t('ui.admin.tools.copied'),
      title,
    });
    node.querySelector('[data-testid="admin-copy"]')?.setAttribute('data-action', action);
    return node;
  };
  const field = (key: string, ...value: (Node | null)[]): HTMLElement[] => [
    el('dt', { text: text(key) }),
    el('dd', { className: key === 'email' ? 'admin__field-wide' : '' }, ...value),
  ];
  const words = (value: string) => el('span', { text: value });

  function fieldsOf(one: GmAccountMessage, nowMs: number): HTMLElement {
    const { email, bannedUntil, mutedUntil, lastLoginAt, lastPlayedAt } = one;
    const isBanned = isBannedAt(bannedUntil, nowMs);
    const isMuted = isMutedUntilAt(mutedUntil, nowMs);
    const isGuest = one.kind === 'guest';
    return el(
      'dl',
      { className: 'admin__fields admin-accounts__fields' },
      ...(email === null
        ? []
        : [
            ...field(
              'email',
              copied(email, text('copy_email'), 'copy-email'),
              one.emailVerified ? null : chip('quiet', text('unverified')),
            ),
            ...field('role', words(t(`ui.admin.role_${one.role}`))),
          ]),
      ...field('login', words(lastLoginAt === null ? text('login_unknown') : when(lastLoginAt))),
      ...field(
        'played',
        words(
          one.online
            ? text('played_now')
            : lastPlayedAt === null
              ? text('played_never')
              : when(lastPlayedAt),
        ),
      ),
      ...field('created', words(when(one.createdAt))),
      ...(isGuest ? field('goes', words(goesText(one))) : []),
      ...field(
        'sanctions',
        isBanned ? chip('danger', tx(t, lookupBanText(bannedUntil, nowMs))) : null,
        isMuted ? chip('warn', tx(t, lookupMuteText(mutedUntil, nowMs))) : null,
        isBanned || isMuted ? null : words(text('no_sanctions')),
      ),
      ...field('ref', copied(one.ref, t('ui.admin.tools.copy_account_hint'), 'copy-ref')),
    );
  }
  const goesText = ({ online, leavesAt }: GmAccountMessage) =>
    online
      ? text('goes_later')
      : typeof leavesAt !== 'number'
        ? text('goes_unknown')
        : leavesAt <= options.now()
          ? text('goes_soon')
          : when(leavesAt);

  /** What the dialogs of the panel say about somebody. */
  const targetOf = (one: GmAccountMessage, { name, online }: GmAccountCharacter): DialogTarget => ({
    ...{ name, online, role: one.role, account: one.ref },
    ...{ mutedUntil: one.mutedUntil, bannedUntil: one.bannedUntil },
    ...(one.kind === 'guest' ? { guest: true } : {}),
  });

  function sanctionsOf(one: GmAccountMessage, nowMs: number): HTMLElement {
    const viewer = options.viewer();
    if (isOwnAccount(one.characters, viewer.ownName)) return muted(t('ui.admin.lookup.own_note'));
    const actions = accountActions(one, viewer, nowMs);
    if (actions.length === 0) return muted(t('ui.admin.lookup.protected_note'));
    const named = namesake(one.characters);
    if (named === null) return muted(text('nobody_to_name'));
    return el(
      'div',
      { className: 'admin__row-actions' },
      ...actions.map((action) => options.actionButton(action, targetOf(one, named))),
    );
  }

  const placeButton = (label: string, ref: PlaceRef): HTMLButtonElement => {
    const node = adminButton(label, () => togglePlace(ref), 'secondary', true);
    node.setAttribute('data-action', `${PLACE_ACTION}${ref.place}`);
    node.setAttribute('aria-expanded', String(isSamePlace(open, ref)));
    node.classList.add('admin-accounts__open');
    return node;
  };

  function characterOf(
    one: GmAccountMessage,
    character: GmAccountCharacter,
    nowMs: number,
  ): HTMLElement {
    const { id, name, level, classId, deletedAt, lastPlayedAt } = character;
    const isDeleted = deletedAt !== null;
    const ref = (place: AccountPlace): PlaceRef => ({ account: one.id, character: id, place });
    const last = isDeleted
      ? text('deleted_at', { at: deletedAt })
      : lastPlayedAt === null
        ? text('never_in_world')
        : text('last_in_world', { at: lastPlayedAt });
    const tools = characterActions(one, character, options.viewer(), nowMs);
    const isOpen = open !== null && open.character === id;
    return el(
      'li',
      {
        className: `admin-accounts__character${isDeleted ? ' admin-accounts__character--deleted' : ''}`,
        attrs: { 'data-character': id },
      },
      el(
        'div',
        { className: 'admin__card-head' },
        el(
          'span',
          {},
          el('span', { className: 'admin-accounts__name', text: name }),
          isDeleted ? tag(t('ui.admin.lookup.deleted_tag'), true) : null,
        ),
        character.online ? chip('ok', t('ui.admin.lookup.online')) : null,
      ),
      el('p', {
        className: 'admin__muted',
        text: [
          text('level', { level }),
          t(`${classId}.name`),
          currencyAmountText(items, character.currency, t),
          ...(character.online ? [] : [last]),
        ].join(' · '),
      }),
      el(
        'div',
        { className: 'admin__row-actions' },
        placeButton(text('bag', { bag: character.bag, worn: character.worn }), ref('bag')),
        placeButton(text('chest', { count: character.chest }), ref('chest')),
      ),
      tools.length === 0
        ? null
        : el(
            'div',
            { className: 'admin__row-actions' },
            ...tools.map((action) => options.actionButton(action, targetOf(one, character))),
          ),
      isOpen ? placeOf() : null,
    );
  }

  function sharedOf(one: GmAccountMessage): HTMLElement | null {
    const { shared } = one;
    // One guest, one character: nobody to share it with.
    if (one.kind === 'guest' && shared === null) return null;
    const ref: PlaceRef = { account: one.id, character: null, place: 'shared' };
    return el(
      'section',
      { className: 'admin-accounts__character' },
      el('span', { className: 'admin-accounts__name', text: text('shared') }),
      shared === null
        ? muted(text('shared_never'))
        : el(
            'div',
            { className: 'admin__row-actions' },
            placeButton(text('shared_things', { count: shared.stacks }), ref),
            words(currencyAmountText(items, shared.currency, t)),
          ),
      shared !== null && isSamePlace(open, ref) ? placeOf() : null,
    );
  }

  // --- things ---------------------------------------------------------------------------------------

  const thingOf = ({ itemId, qty }: GmAccountItem, slot: string | null): HTMLElement => {
    const item = items ? catalogItem(items, itemId) : undefined;
    const rarity = item?.rarity ?? 'common';
    const label = [
      slot === null ? null : `${slot}:`,
      itemDisplayName(items, itemId, t),
      qty > 1 ? `(${t('ui.inventory.qty', { qty })})` : null,
      item ? `· ${t(`ui.inventory.rarity.${rarity}`)}` : null,
    ];
    const name = label.filter(Boolean).join(' ');
    const node = el(
      'span',
      {
        className: 'inv-slot admin-accounts__thing',
        attrs: { role: 'img', 'aria-label': name, title: name, 'data-rarity': rarity },
      },
      itemArt(itemId, item?.icon ?? 'junk'),
      qty > 1 ? el('span', { className: 'inv-slot__qty', text: String(qty) }) : null,
    );
    node.style.setProperty('--rarity-color', rarityColor(items, rarity));
    return el('li', {}, node);
  };
  const emptyPlace = () =>
    el(
      'li',
      { attrs: { 'aria-hidden': 'true' } },
      el('span', { className: 'inv-slot inv-slot--empty admin-accounts__thing' }),
    );

  /** What lies in the open bag or chest. */
  function placeOf(): HTMLElement {
    const box = (...content: (HTMLElement | null)[]) =>
      el(
        'div',
        { className: 'admin-accounts__place', attrs: { 'data-testid': 'admin-accounts-place' } },
        ...content,
      );
    if (thingsFailed !== null) {
      const retry = adminButton(
        text('retry'),
        () => {
          if (open) askThings(open);
          paintDetail();
        },
        'secondary',
        true,
      );
      retry.setAttribute('data-action', 'retry');
      return box(muted(thingsFailed), retry);
    }
    if (things === null) return box(muted(t('ui.loading')));
    const { worn, cells } = placeView(things);
    const count = cells.filter(Boolean).length;
    const title = (key: string, params?: Record<string, number>) =>
      el('h4', { className: 'admin__subheading', text: text(key, params) });
    const grid = (label: string, nodes: HTMLElement[]) =>
      el('ul', { className: 'admin-accounts__things', attrs: { 'aria-label': label } }, ...nodes);
    const isBag = things.place === 'bag';
    const inside = text(isBag ? 'in_bag' : 'in_chest', { count, slots: cells.length });
    return box(
      isBag ? title('worn') : null,
      !isBag
        ? null
        : worn.length === 0
          ? muted(text('worn_nothing'))
          : grid(
              text('worn'),
              worn.map(({ slot, item }) => thingOf(item, t(`ui.inventory.slot.${slot}`))),
            ),
      el('h4', { className: 'admin__subheading', text: inside }),
      count === 0
        ? muted(text('empty'))
        : grid(
            inside,
            cells.map((item) => (item ? thingOf(item, null) : emptyPlace())),
          ),
    );
  }

  // --- detail ---------------------------------------------------------------------------------------

  function drawDetail(): void {
    if (selected === null) {
      detail.replaceChildren(muted(text('choose')));
      return;
    }
    const row = page?.rows.find(({ id }) => id === selected);
    const title = account
      ? heading(account.email, account.characters)
      : row
        ? heading(row.email, row.characters)
        : null;
    const head =
      title === null
        ? null
        : el(
            'div',
            { className: 'admin__card-head' },
            el(
              'h3',
              { className: 'admin__card-title admin-accounts__title' },
              el('span', { text: title }),
              ...(account ? tagsOf(account.role, account.characters) : []),
            ),
            account?.online ? chip('ok', t('ui.admin.lookup.online')) : null,
          );
    if (accountFailed !== null) {
      const retry = adminButton(text('retry'), () => {
        if (selected !== null) select(selected);
      });
      retry.setAttribute('data-action', 'retry');
      detail.replaceChildren(
        ...(head ? [head] : []),
        muted(accountFailed),
        el('div', { className: 'admin__row-actions' }, retry),
      );
      return;
    }
    if (account === null) {
      detail.replaceChildren(...(head ? [head] : []), muted(t('ui.loading')));
      return;
    }
    const one = account;
    const nowMs = options.now();
    const shared = sharedOf(one);
    const characters = (isDeleted: boolean) =>
      one.characters
        .filter(({ deletedAt }) => (deletedAt !== null) === isDeleted)
        .map((character) => characterOf(one, character, nowMs));
    const [living, deleted] = [characters(false), characters(true)];
    const listOf = (nodes: HTMLElement[], label: string) =>
      el('ul', { className: 'admin-accounts__people', attrs: { 'aria-label': label } }, ...nodes);
    detail.replaceChildren(
      ...(head ? [head] : []),
      fieldsOf(one, nowMs),
      sanctionsOf(one, nowMs),
      el('h4', { className: 'admin__subheading', text: text('characters') }),
      living.length > 0 ? listOf(living, text('characters')) : muted(text('no_character')),
      ...(shared ? [shared] : []),
      ...(deleted.length > 0
        ? [
            el('h4', { className: 'admin__subheading', text: text('deleted') }),
            listOf(deleted, text('deleted')),
          ]
        : []),
    );
  }

  function paintDetail(): void {
    const { scrollTop } = detail;
    keepFocus(detail, drawDetail, ['data-character', 'data-action'], () =>
      rows.querySelector<HTMLElement>('[aria-current="true"]'),
    );
    detail.scrollTop = drawnFor === selected ? scrollTop : 0;
    drawnFor = selected;
    detail.setAttribute('aria-busy', String(accountQuestion.about !== null));
  }

  // --- answers --------------------------------------------------------------------------------------

  const element = el(
    'div',
    { className: 'admin-accounts' },
    el(
      'div',
      { className: 'admin-accounts__filter' },
      kindGroup,
      search,
      selectBox(order),
      refreshButton,
    ),
    numbers,
    doorBox,
    el('div', { className: 'admin__bugs admin-accounts__split' }, listBox, detail),
  );
  paintFilter();
  paintDetail();
  askList();

  return {
    element,
    refresh,
    hear(type, payload, asked) {
      if (type === 'gm_accounts') {
        const heard = toGmAccounts(payload);
        const question = listQuestion.about;
        // Asked by a panel that is closed by now, or not what is wanted any more: `answered` asks for that.
        if (!heard || !question || asked !== question.payload || question.wish !== wish) return;
        if (!isAnswerTo(wish, heard)) return;
        // The rows of the last page went meanwhile: `answered` asks for the last one there is.
        const last = lastPageOf(heard.total);
        if (heard.rows.length === 0 && last < heard.offset) {
          wish = { ...wish, offset: last };
          return;
        }
        page = heard;
        paintFilter();
        paintList();
      } else if (type === 'gm_account') {
        const heard = toGmAccount(payload);
        if (!heard || heard.id !== selected || accountQuestion.about !== selected) return;
        account = heard;
        accountFailed = null;
        paintDetail();
      } else if (type === 'gm_account_items') {
        const heard = toGmAccountItems(payload);
        if (!heard || open === null || !isSamePlace(open, heard)) return;
        things = heard;
        thingsFailed = null;
        thingsQuestion.end();
        paintDetail();
      }
    },
    answered(asked, ok, said) {
      if (asked.cmd === 'accounts_list') {
        const question = listQuestion.about;
        if (question?.payload !== asked) return;
        listQuestion.end();
        if (question.wish !== wish) askList();
        else {
          if (!ok) listFailed = said;
          else if (page === null || !isAnswerTo(wish, page)) listFailed = noAnswer();
          paintList();
        }
      } else if (asked.cmd === 'account_show') {
        if (accountQuestion.about !== asked.account) return;
        accountQuestion.end();
        if (!ok) {
          account = null;
          closePlace();
          accountFailed = said;
        } else if (account === null) accountFailed = noAnswer();
        paintDetail();
      } else if (asked.cmd === 'account_items' && !ok) {
        const { account: id, character = null, place } = asked;
        if (!isSamePlace(thingsQuestion.about, { account: id, character, place })) return;
        thingsQuestion.end();
        thingsFailed = said;
        paintDetail();
      }
    },
    renderGuests: (guests) => door.render(guests),
    dispose() {
      clearTimeout(searchTimer);
      for (const question of [listQuestion, accountQuestion, thingsQuestion]) question.end();
      search.value = '';
      page = account = things = null;
      wish = FIRST_WISH;
      selected = null;
      open = null;
      for (const node of [rows, detail]) node.replaceChildren();
    },
  };
}
