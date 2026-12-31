import { describe, expect, it } from 'vitest';
import { GmCommandSchema } from '@ronnage/protocol';
import {
  accountActions,
  ACCOUNTS_PAGE,
  characterActions,
  FIRST_WISH,
  isAnswerTo,
  isOwnAccount,
  isSamePlace,
  itemsCommand,
  listCommand,
  namesake,
  lastPageOf,
  pagesAround,
  placeView,
  searchText,
  seenText,
  toGmAccount,
  toGmAccountItems,
  toGmAccounts,
} from './accounts';
import {
  accountCharacter,
  accountId,
  accountItems,
  accountOf,
  accountRow,
  accountsPage,
  characterId,
} from './accounts-fixture';

const ADMIN = { role: 'admin', ownName: 'Strazce' } as const;

describe('the messages of „Uživatelé“ (U1)', () => {
  it('come through as they are, without what does not belong there', () => {
    const page = accountsPage();
    expect(toGmAccounts({ ...page, query: 'x' })).toEqual(page);
    expect(toGmAccount({ ...accountOf(1), password: 'x' })).toEqual(accountOf(1));
    expect(toGmAccountItems(accountItems(1))).toEqual(accountItems(1));
    const never = accountOf(1, { shared: null });
    expect(toGmAccount(never)).toEqual(never);
  });

  it('nonsense is no message, a wrong row is left out', () => {
    const { counts } = accountsPage();
    for (const wrong of [
      ...[null, [], 'x', { ...accountsPage(), kind: 'bot' }, { ...accountsPage(), total: -1 }],
      ...[
        { ...accountsPage(), rows: {} },
        { ...accountsPage(), counts: { ...counts, guests: 1.5 } },
      ],
    ])
      expect(toGmAccounts(wrong)).toBeNull();
    const rows = [
      ...[accountRow(1), null, { ...accountRow(2), role: 'owner' }, { ...accountRow(2), email: 5 }],
      { ...accountRow(2), lastLoginAt: 'yesterday' },
    ];
    expect(toGmAccounts({ ...accountsPage(), rows })?.rows).toEqual([accountRow(1)]);
    for (const wrong of [
      ...[{ id: '' }, { ref: 'xyz' }, { online: 1 }, { shared: { stacks: 1 } }, { characters: 0 }],
      ...[{ bannedUntil: undefined }, { emailVerified: 'yes' }],
    ])
      expect(toGmAccount({ ...accountOf(1), ...wrong })).toBeNull();
    for (const wrong of [{ place: 'pocket' }, { slots: 1e9 }, { character: 7 }, { items: null }])
      expect(toGmAccountItems({ ...accountItems(1), ...wrong })).toBeNull();
    const items = [{ itemId: 'item.x', qty: 0, slot: 'bag:1' }, { itemId: 'item.x', qty: 1, slot: 'tmp:1' }]; // prettier-ignore
    expect(toGmAccountItems(accountItems(1, { items }))?.items).toEqual([]);
  });

  it('a guest never has an address here, whatever comes, and says when he goes', () => {
    const guest = accountRow(1, { email: 'guest@placeholder.test', leavesAt: 5_000 });
    const page = toGmAccounts(accountsPage({ kind: 'guest', rows: [guest, accountRow(2)] }));
    expect(page?.rows.map(({ email, leavesAt }) => [email, leavesAt])).toEqual([
      [null, 5_000],
      [null, null],
    ]);
    expect(toGmAccount(accountOf(1, { kind: 'guest' }))?.email).toBeNull();
    expect(toGmAccounts(accountsPage({ rows: [guest] }))?.rows[0]).not.toHaveProperty('leavesAt');
  });
});

describe('a hit by a deleted character', () => {
  it('keeps the name, and only a name', () => {
    const rows = [accountRow(1, { deletedMatch: 'Kvidonek' }), accountRow(2)];
    const [first, second] = toGmAccounts(accountsPage({ rows }))?.rows ?? [];
    expect(first?.deletedMatch).toBe('Kvidonek');
    expect(second).not.toHaveProperty('deletedMatch');
    const wrong = { ...accountRow(1), deletedMatch: 7 };
    const [kept] = toGmAccounts({ ...accountsPage(), rows: [wrong] })?.rows ?? [];
    expect(kept).toBeDefined();
    expect(kept).not.toHaveProperty('deletedMatch');
  });
});

describe('what is asked for', () => {
  it('every question is one the protocol knows', () => {
    const wish = { ...FIRST_WISH, query: 'novak', offset: 25 };
    const place = { account: accountId(1), character: null, place: 'shared' } as const;
    const own = { account: accountId(1), character: characterId(1), place: 'bag' } as const;
    const asked = [listCommand(FIRST_WISH), listCommand(wish), itemsCommand(place), itemsCommand(own)]; // prettier-ignore
    for (const command of asked) expect(GmCommandSchema.parse(command)).toEqual(command);
    expect(asked[0]).not.toHaveProperty('query');
    expect(asked[2]).not.toHaveProperty('character');
  });

  it('a search is trimmed and never longer than the server takes', () => {
    expect(searchText('  novak ')).toBe('novak');
    const longest = searchText('ž'.repeat(200));
    expect(GmCommandSchema.safeParse(listCommand({ ...FIRST_WISH, query: longest })).success).toBe(
      true,
    );
    expect(searchText('   ')).toBe('');
  });

  it('the echo tells one page from another', () => {
    expect(isAnswerTo(FIRST_WISH, accountsPage())).toBe(true);
    for (const other of [{ kind: 'guest' }, { order: 'level' }, { offset: 25 }] as const)
      expect(isAnswerTo(FIRST_WISH, accountsPage(other))).toBe(false);
  });

  it('pages end at both ends', () => {
    const total = 2 * ACCOUNTS_PAGE + 1;
    expect(pagesAround({ offset: 0, total })).toEqual({ previous: null, next: ACCOUNTS_PAGE });
    expect(pagesAround({ offset: 2 * ACCOUNTS_PAGE, total })).toEqual({
      previous: ACCOUNTS_PAGE,
      next: null,
    });
    expect(pagesAround({ offset: 0, total: ACCOUNTS_PAGE }).next).toBeNull();
    for (const [all, last] of [
      [0, 0],
      [1, 0],
      [ACCOUNTS_PAGE, 0],
      [ACCOUNTS_PAGE + 1, ACCOUNTS_PAGE],
    ] as const)
      // prettier-ignore
      expect(lastPageOf(all)).toBe(last);
    // Whoever was on the last page while it went.
    expect(pagesAround({ offset: 10, total: 4 })).toEqual({ previous: 0, next: null });
  });

  it('a place is one bag or one chest of one account', () => {
    const place = { account: accountId(1), character: characterId(1), place: 'bag' } as const;
    expect(isSamePlace(place, accountItems(1))).toBe(true);
    expect(isSamePlace(place, accountItems(1, { place: 'chest' }))).toBe(false);
    expect(isSamePlace(place, accountItems(2))).toBe(false);
    expect(isSamePlace(null, place)).toBe(false);
  });
});

describe('what is said and offered', () => {
  it('a forgotten sign-in is said to be one', () => {
    const keyOf = (lastLoginAt: number | null, lastPlayedAt: number | null) =>
      seenText({ lastLoginAt, lastPlayedAt });
    expect(keyOf(5, 9)).toEqual({ key: 'ui.admin.accounts.row_login', params: { at: 5 } });
    expect(keyOf(null, 9)).toEqual({ key: 'ui.admin.accounts.row_played', params: { at: 9 } });
    expect(keyOf(null, null)).toEqual({ key: 'ui.admin.accounts.row_unknown' });
  });

  it('a sanction carries the name of whoever plays, lives, or was there last', () => {
    const [deleted, living, playing] = [
      accountCharacter(1, { deletedAt: 5 }),
      accountCharacter(2),
      accountCharacter(3, { online: true }),
    ];
    expect(namesake([deleted, living, playing])).toBe(playing);
    expect(namesake([deleted, living])).toBe(living);
    expect(namesake([deleted])).toBe(deleted);
    expect(namesake([])).toBeNull();
  });

  it('the own account is known by a living character', () => {
    expect(isOwnAccount([{ name: 'strazce' }], 'Strazce')).toBe(true);
    expect(isOwnAccount([{ name: 'Strazce', deletedAt: 5 }], 'Strazce')).toBe(false);
  });

  it('sanctions belong to the account and to lower roles, the rest to whoever is in the game', () => {
    const muted = { mutedUntil: 0, bannedUntil: 0 };
    expect(accountActions(accountOf(1), ADMIN, 1)).toEqual(['mute', 'ban']);
    expect(accountActions(accountOf(1, muted), ADMIN, 1)).toEqual(['unmute', 'unban']);
    expect(accountActions(accountOf(1, { role: 'admin' }), ADMIN, 1)).toEqual([]);
    const own = accountOf(1, { characters: [accountCharacter(1, { name: 'Strazce' })] });
    expect(accountActions(own, ADMIN, 1)).toEqual([]);

    const playing = accountCharacter(1, { online: true });
    expect(characterActions(accountOf(1), accountCharacter(1), ADMIN, 1)).toEqual([]);
    expect(characterActions(accountOf(1), playing, ADMIN, 1)).toEqual(
      ['teleport_to', 'summon', 'give', 'kick'], // prettier-ignore
    );
    expect(characterActions(accountOf(1, { role: 'admin' }), playing, ADMIN, 1)).toEqual(
      ['teleport_to', 'give'], // prettier-ignore
    );
    expect(characterActions(own, { ...playing, name: 'Strazce' }, ADMIN, 1)).toEqual(['give']);
  });

  it('things lie on their places, also beyond the last one', () => {
    const { worn, cells } = placeView(accountItems(1));
    expect(worn.map(({ slot }) => slot)).toEqual(['right_hand', 'head']);
    expect(cells.map((item) => item?.itemId ?? null)).toEqual(
      ['item.long_gone', null, null, 'item.test_draught', null, null], // prettier-ignore
    );
    const items = [{ itemId: 'item.test_cap', qty: 1, slot: 'chest:8' }];
    expect(placeView(accountItems(1, { place: 'chest', slots: 6, items })).cells).toHaveLength(9);
  });
});
