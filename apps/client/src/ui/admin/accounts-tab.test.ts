import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_LIST_ORDERS, type GmCommandPayload } from '@ronnage/protocol';
import { ACCOUNTS_SEARCH_PAUSE_MS } from '../../admin/accounts';
import {
  accountCharacter,
  accountId,
  accountItems,
  accountOf,
  accountRow,
  accountsPage,
  characterId,
} from '../../admin/accounts-fixture';
import { TEST_ITEM_CATALOG } from '../../inventory/item-catalog';
import { createAccountsTab } from './accounts-tab';
import type { DialogTarget } from './admin-dialogs';
import { adminButton } from './admin-dom';
import {
  byAttr,
  byClass,
  byTestId,
  find,
  findAll,
  installFakeDocument,
  type FakeElement,
} from './test-dom';

beforeEach(() => {
  installFakeDocument();
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => {
  vi.useRealTimers();
});

function open() {
  const sent: GmCommandPayload[] = [];
  const dropped: string[] = [];
  const acted: [string, DialogTarget][] = [];
  const tab = createAccountsTab({
    t: (key, params) => (params ? `${key}${JSON.stringify(params)}` : key),
    items: TEST_ITEM_CATALOG,
    now: () => 1_000_000,
    viewer: () => ({ role: 'admin', ownName: 'Strazce' }),
    command: (payload) => sent.push(payload),
    drop: (cmd) => dropped.push(cmd),
    actionButton(action, target) {
      const node = adminButton(action, () => acted.push([action, target]));
      node.setAttribute('data-action', action);
      return node;
    },
  });
  const root = tab.element as unknown as FakeElement;
  const last = (cmd: string) => sent.filter((one) => one.cmd === cmd).at(-1) as GmCommandPayload;
  /** The server answers the last question of this kind, and says that it was one. */
  const answer = (type: 'gm_accounts' | 'gm_account' | 'gm_account_items', payload: unknown) => {
    const cmd = { gm_accounts: 'accounts_list', gm_account: 'account_show', gm_account_items: 'account_items' }[type]; // prettier-ignore
    tab.hear(type, payload, last('accounts_list'));
    tab.answered(last(cmd), true, 'done');
  };
  const search = find(root, byTestId('admin-accounts-search'));
  return {
    ...{ tab, root, sent, dropped, acted, last, answer, search },
    lists: () => sent.filter(({ cmd }) => cmd === 'accounts_list'),
    refuse: (cmd: string) => tab.answered(last(cmd), false, 'refused'),
    row: (n: number) => find(root, byAttr('data-account', accountId(n))),
    rows: () => findAll(root, byClass('admin-accounts__row')).map((node) => node.textContent),
    detail: () => find(root, byTestId('admin-accounts-detail')),
    list: () => find(root, byTestId('admin-accounts-list')),
    write: (query: string) => {
      search.value = query;
      search.dispatch('input');
    },
  };
}
const action = (root: FakeElement, name: string) => find(root, byAttr('data-action', name));
const focused = () => document.activeElement as unknown as FakeElement;

describe('tab „Uživatelé“ of „Správa hry“ (U1): the list', () => {
  it('asks once, says it is loading, then shows people, numbers and pages', () => {
    const { answer, list, lists, root, row, rows } = open();
    expect(lists()).toEqual([
      { cmd: 'accounts_list', kind: 'player', order: 'seen', offset: 0, limit: 25 },
    ]);
    expect(list().textContent).toBe('ui.loading');
    const rowsOfPage = [
      accountRow(1, { online: true, bannedUntil: 0, emailVerified: false }),
      accountRow(2, { lastLoginAt: null, characters: [], role: 'gm' }),
    ];
    answer('gm_accounts', accountsPage({ rows: rowsOfPage, total: 60 }));
    expect(rows()).toHaveLength(2);
    for (const words of [
      'hrac1@ronnage.test',
      'ui.admin.lookup.online',
      'kind_ban',
      'unverified',
      'Miki1',
      'row_login',
    ])
      // prettier-ignore
      expect(row(1).textContent).toContain(words);
    expect(row(1).textContent).not.toContain('kind_mute');
    for (const words of ['no_character', 'row_played', 'role_gm'])
      expect(row(2).textContent).toContain(words);
    expect(find(root, byTestId('admin-accounts-numbers')).textContent).toContain('"new":14');
    expect(find(root, byAttr('data-kind', 'guest')).textContent).toContain('23');
    expect(find(root, byTestId('admin-accounts-range')).textContent).toContain('"from":1,"to":2,"total":60'); // prettier-ignore

    find(root, byAttr('data-turn', 'previous')).click();
    expect(lists()).toHaveLength(1);
    find(root, byAttr('data-turn', 'next')).click();
    expect(lists().at(-1)).toMatchObject({ offset: 25 });
  });

  it('a search goes out on Enter or after a pause, never with a key, and starts at the first page', () => {
    const { answer, lists, search, write } = open();
    answer('gm_accounts', accountsPage());
    write('n');
    write('no');
    vi.advanceTimersByTime(ACCOUNTS_SEARCH_PAUSE_MS - 1);
    expect(lists()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(lists().at(-1)).toMatchObject({ query: 'no', offset: 0 });
    answer('gm_accounts', accountsPage());
    write('nov');
    search.dispatch('keydown', { key: 'Enter' });
    expect(lists().at(-1)).toMatchObject({ query: 'nov' });
    vi.advanceTimersByTime(ACCOUNTS_SEARCH_PAUSE_MS);
    expect(lists()).toHaveLength(3);
  });

  it('another kind, order or page takes along what stands in the field already', () => {
    const { answer, last, lists, root, write } = open();
    answer('gm_accounts', accountsPage({ total: 60 }));
    write('novak');
    vi.advanceTimersByTime(ACCOUNTS_SEARCH_PAUSE_MS - 1);
    find(root, byAttr('data-kind', 'guest')).click();
    expect(last('accounts_list')).toMatchObject({ kind: 'guest', query: 'novak', offset: 0 });
    vi.advanceTimersByTime(ACCOUNTS_SEARCH_PAUSE_MS);
    expect(lists()).toHaveLength(2);
    answer('gm_accounts', accountsPage({ kind: 'guest', total: 60 }));

    write('nov');
    const order = find(root, byTestId('admin-accounts-order'));
    order.selectedIndex = ACCOUNT_LIST_ORDERS.indexOf('level');
    order.dispatch('change');
    expect(last('accounts_list')).toMatchObject({ order: 'level', query: 'nov', offset: 0 });
    answer('gm_accounts', accountsPage({ kind: 'guest', order: 'level', total: 60 }));

    // The second page of the old search is no page of the new one.
    write('no');
    find(root, byAttr('data-turn', 'next')).click();
    expect(last('accounts_list')).toMatchObject({ query: 'no', offset: 0 });
    answer('gm_accounts', accountsPage({ kind: 'guest', order: 'level', total: 60 }));
    find(root, byAttr('data-turn', 'next')).click();
    expect(last('accounts_list')).toMatchObject({ query: 'no', offset: 25 });
  });

  it('a last page that is gone meanwhile shows the last one there is, not that nobody is here', () => {
    const { answer, last, list, lists, root, rows, tab } = open();
    answer('gm_accounts', accountsPage({ total: 51 }));
    for (const offset of [25, 50]) {
      find(root, byAttr('data-turn', 'next')).click();
      answer('gm_accounts', accountsPage({ offset, total: 51, rows: [accountRow(3)] }));
    }
    tab.refresh();
    answer('gm_accounts', accountsPage({ offset: 50, total: 50, rows: [] }));
    expect(list().textContent).not.toContain('nobody_player');
    expect(last('accounts_list')).toMatchObject({ offset: 25 });
    answer('gm_accounts', accountsPage({ offset: 25, total: 50 }));
    expect(rows()).toHaveLength(2);
    // Everybody is gone: the first page says so.
    tab.refresh();
    answer('gm_accounts', accountsPage({ offset: 25, total: 0, rows: [] }));
    answer('gm_accounts', accountsPage({ total: 0, rows: [] }));
    expect(list().textContent).toContain('nobody_player');
    const asked = lists().length;
    // A page without a row the client understands is no reason to ask for ever.
    tab.refresh();
    answer('gm_accounts', accountsPage({ total: 9, rows: [] }));
    expect(lists()).toHaveLength(asked + 1);
  });

  it('a row found by a deleted character says so', () => {
    const { answer, row } = open();
    const rows = [accountRow(1, { deletedMatch: 'Kvidonek' }), accountRow(2)];
    answer('gm_accounts', accountsPage({ rows }));
    expect(row(1).textContent).toContain('ui.admin.accounts.found_deleted{"name":"Kvidonek"}');
    expect(row(2).textContent).not.toContain('found_deleted');
  });

  it('one question at a time: the answer to an older one is not shown, it asks the next one', () => {
    const { last, lists, rows, search, tab, write } = open();
    const first = last('accounts_list');
    write('miki');
    search.dispatch('keydown', { key: 'Enter' });
    expect(lists()).toHaveLength(1);
    tab.hear('gm_accounts', accountsPage(), first);
    expect(rows()).toEqual([]);
    tab.answered(first, true, '');
    expect(lists()).toHaveLength(2);
    // Asked by a panel that is closed by now.
    tab.hear('gm_accounts', accountsPage(), null);
    expect(rows()).toEqual([]);
    tab.hear('gm_accounts', accountsPage({ rows: [accountRow(1)] }), last('accounts_list'));
    expect(rows()).toHaveLength(1);
  });

  it('nobody found, a refusal and silence are three different things', () => {
    const { answer, last, list, lists, refuse, search, write } = open();
    write('nikdo');
    vi.advanceTimersByTime(ACCOUNTS_SEARCH_PAUSE_MS);
    answer('gm_accounts', accountsPage());
    answer('gm_accounts', accountsPage({ rows: [] }));
    expect(list().textContent).toContain('no_match');
    action(list(), 'everybody').click();
    expect(search.value).toBe('');
    expect(last('accounts_list')).not.toHaveProperty('query');
    refuse('accounts_list');
    expect(list().textContent).toContain('refused');
    action(list(), 'retry').click();
    expect(list().textContent).toBe('ui.loading');
    const asked = lists().length;
    vi.advanceTimersByTime(20_000);
    expect(list().textContent).toContain('no_answer');
    action(list(), 'retry').click();
    expect(lists()).toHaveLength(asked + 1);
    answer('gm_accounts', accountsPage());
    expect(list().textContent).toContain('hrac1');
  });

  it('guests: an own list with the door on top, each with the day he goes', () => {
    const { answer, last, list, root, row, sent, tab } = open();
    const answerAgain = (rows: ReturnType<typeof accountRow>[]) => {
      tab.refresh();
      answer('gm_accounts', accountsPage({ kind: 'guest', rows }));
    };
    answer('gm_accounts', accountsPage());
    row(1).click();
    const door = find(root, byClass('admin-accounts__door'));
    expect(door.hidden).toBe(true);
    find(root, byAttr('data-kind', 'guest')).click();
    expect(door.hidden).toBe(false);
    // The players are gone at once, with whoever was open.
    expect(list().textContent).toBe('ui.loading');
    expect(find(root, byTestId('admin-accounts-detail')).textContent).toContain('choose');
    expect(last('accounts_list')).toMatchObject({ kind: 'guest' });
    const guest = accountRow(3, { leavesAt: 9_000_000 });
    answer('gm_accounts', accountsPage({ kind: 'guest', rows: [guest] }));
    expect(row(3).textContent).toContain('Miki3');
    expect(row(3).textContent).toContain('ui.admin.accounts.leaves{"at":9000000}');
    expect(row(3).textContent).not.toContain('@');
    answerAgain([accountRow(3, { leavesAt: 1 }), accountRow(4)]);
    expect(row(3).textContent).toContain('leaves_soon');
    expect(row(4).textContent).toContain('leaves_unknown');
    tab.renderGuests({ open: true, present: 1, max: 10, today: 1, perDay: 5, kept: 2 });
    find(root, byTestId('admin-guests-open')).click();
    expect(sent.at(-1)).toEqual({ cmd: 'guests', open: false });
  });

  it('arrows go through the rows and take the focus; it stays when the rows are drawn anew', () => {
    const { answer, last, list, row, tab } = open();
    answer('gm_accounts', accountsPage());
    row(1).focus();
    list().dispatch('keydown', { key: 'ArrowDown' });
    list().dispatch('keydown', { key: 'ArrowDown' });
    expect(focused()).toBe(row(2));
    expect(last('account_show')).toEqual({ cmd: 'account_show', account: accountId(2) });
    const before = row(2);
    tab.refresh();
    answer('gm_accounts', accountsPage());
    expect(row(2)).not.toBe(before);
    expect(focused()).toBe(row(2));
    expect(row(2).getAttribute('aria-current')).toBe('true');
  });
});

describe('tab „Uživatelé“ of „Správa hry“ (U1): one account', () => {
  const opened = (over: Parameters<typeof accountOf>[1] = {}) => {
    const all = open();
    all.answer('gm_accounts', accountsPage());
    all.row(1).click();
    expect(all.detail().textContent).toContain('ui.loading');
    all.answer('gm_account', accountOf(1, over));
    return all;
  };

  it('shows who it is, honest about what the server has forgotten', () => {
    const { detail } = opened({ lastLoginAt: null, mutedUntil: 0 });
    const said = detail().textContent;
    for (const words of [
      'hrac1@ronnage.test',
      'aaaaaaa1',
      'login_unknown',
      'muted_permanent',
      '"count":250',
      'ui.admin.role_player',
    ])
      // prettier-ignore
      expect(said).toContain(words);
    expect(said).not.toContain('no_sanctions');
  });

  it('an answer about somebody else changes nothing', () => {
    const { detail, last, row, tab } = opened();
    row(2).click();
    expect(detail().textContent).toContain('hrac2');
    tab.hear('gm_account', accountOf(1), last('accounts_list'));
    expect(detail().textContent).toContain('ui.loading');
    tab.hear('gm_account', accountOf(2), last('accounts_list'));
    expect(detail().textContent).not.toContain('ui.loading');
  });

  it('sanctions go to the account by name and reference, the rest only to whoever is in the game', () => {
    const online = accountCharacter(2, { online: true });
    const { acted, detail } = opened({ characters: [accountCharacter(1), online] });
    action(detail(), 'ban').click();
    const [ban] = acted;
    expect(ban).toEqual(['ban', expect.objectContaining({ name: 'Miki2', account: 'aaaaaaa1', online: true, role: 'player' })]); // prettier-ignore
    const block = (n: number) => find(detail(), byAttr('data-character', characterId(n)));
    const actionsOf = (n: number) =>
      findAll(block(n), (node) => node.hasAttribute('data-action')).map((node) =>
        node.getAttribute('data-action'),
      );
    expect(actionsOf(1)).toEqual(['place-bag', 'place-chest']);
    expect(actionsOf(2)).toEqual(['place-bag', 'place-chest', 'teleport_to', 'summon', 'give', 'kick']); // prettier-ignore
  });

  it('nobody sanctions himself, an equal, or somebody without a name; a guest is marked for the dialogs', () => {
    const own = opened({ characters: [accountCharacter(1, { name: 'Strazce' })] });
    expect(own.detail().textContent).toContain('ui.admin.lookup.own_note');
    expect(opened({ role: 'admin' }).detail().textContent).toContain('protected_note');
    expect(opened({ characters: [] }).detail().textContent).toContain('nobody_to_name');
    const guest = opened({ kind: 'guest', shared: null, leavesAt: 9_000_000 });
    expect(guest.detail().textContent).not.toContain('@');
    expect(guest.detail().textContent).toContain('accounts.goes');
    action(guest.detail(), 'mute').click();
    expect(guest.acted[0]?.[1].guest).toBe(true);
  });

  it('a bag opens under its character: worn pieces, every place, names for the reader', () => {
    const { answer, detail, last, sent } = opened();
    const bag = () => action(detail(), 'place-bag');
    bag().focus();
    bag().click();
    expect(last('account_items')).toEqual({
      ...{ cmd: 'account_items', account: accountId(1), character: characterId(1), place: 'bag' },
    });
    expect(bag().getAttribute('aria-expanded')).toBe('true');
    expect(focused()).toBe(bag());
    answer('gm_account_items', accountItems(1, { place: 'chest' }));
    const place = () => find(detail(), byTestId('admin-accounts-place'));
    expect(place().textContent).toBe('ui.loading');
    answer('gm_account_items', accountItems(1));
    const names = findAll(place(), byAttr('role', 'img')).map((node) => node.getAttribute('title'));
    expect(names).toEqual([
      'ui.inventory.slot.right_hand: item.test_club.name · ui.inventory.rarity.uncommon',
      'ui.inventory.slot.head: item.test_cap.name · ui.inventory.rarity.common',
      'item.long_gone',
      'item.test_draught.name (ui.inventory.qty{"qty":12}) · ui.inventory.rarity.common',
    ]);
    expect(findAll(place(), byClass('inv-slot--empty'))).toHaveLength(4);
    const asked = sent.length;
    bag().click();
    expect(findAll(detail(), byTestId('admin-accounts-place'))).toEqual([]);
    expect(sent).toHaveLength(asked);
  });

  it('the shared chest belongs to the account; one place is open at a time; a refusal stands there', () => {
    const { answer, detail, last, refuse } = opened();
    action(detail(), 'place-chest').click();
    action(detail(), 'place-shared').click();
    expect(last('account_items')).toEqual({ cmd: 'account_items', account: accountId(1), place: 'shared' }); // prettier-ignore
    refuse('account_items');
    expect(find(detail(), byTestId('admin-accounts-place')).textContent).toContain('refused');
    action(detail(), 'retry').click();
    const items = [{ itemId: 'item.test_cap', qty: 1, slot: 'chest:1' }];
    answer('gm_account_items', accountItems(1, { character: null, place: 'shared', items }));
    expect(findAll(detail(), byTestId('admin-accounts-place'))).toHaveLength(1);
    expect(detail().textContent).toContain('in_chest{"count":1,"slots":6}');
  });

  it('deleted characters come last and can still be looked into; whoever is gone is said to be', () => {
    const gone = accountCharacter(2, { deletedAt: 800_000 });
    const { detail, refuse, tab } = opened({ characters: [accountCharacter(1), gone] });
    const block = find(detail(), byAttr('data-character', characterId(2)));
    expect(block.classList.contains('admin-accounts__character--deleted')).toBe(true);
    expect(block.textContent).toContain('deleted_at');
    action(block, 'place-bag').click();
    tab.refresh();
    refuse('account_show');
    expect(detail().textContent).toContain('refused');
    expect(detail().textContent).not.toContain('Miki1"');
    expect(findAll(detail(), byTestId('admin-accounts-place'))).toEqual([]);
  });

  it('forgets everything when it goes, and no timer speaks later', () => {
    const { root, search, sent, tab, write } = opened();
    write('miki');
    const asked = sent.length;
    tab.dispose();
    vi.advanceTimersByTime(60_000);
    expect(sent).toHaveLength(asked);
    expect(search.value).toBe('');
    expect(root.textContent).not.toContain('hrac1');
  });
});
