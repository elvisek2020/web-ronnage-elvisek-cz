/** U1: messages of the tab „Uživatelé“ for the tests of the client. Never imported by production code. */
import type {
  GmAccountCharacter,
  GmAccountItemsMessage,
  GmAccountMessage,
  GmAccountRow,
  GmAccountsMessage,
} from '@ronnage/protocol';

const idOf = (kind: string, n: number) => `${kind.repeat(7)}${n}-0000-4000-8000-000000000000`;
export const accountId = (n: number) => idOf('a', n);
export const characterId = (n: number) => idOf('c', n);

const base = (n: number) => ({
  id: accountId(n),
  ref: accountId(n).slice(0, 8),
  email: `hrac${n}@ronnage.test`,
  emailVerified: true,
  role: 'player' as const,
  createdAt: 100_000,
  lastLoginAt: 900_000,
  lastPlayedAt: 950_000,
  online: false,
  bannedUntil: null,
  mutedUntil: null,
});

export const accountRow = (n: number, over: Partial<GmAccountRow> = {}): GmAccountRow => ({
  ...base(n),
  characters: [{ name: `Miki${n}`, classId: 'class.warden', level: 12 }],
  ...over,
});

export const accountsPage = (over: Partial<GmAccountsMessage> = {}): GmAccountsMessage => {
  const rows = over.rows ?? [accountRow(1), accountRow(2)];
  return {
    ...{ kind: 'player', order: 'seen', offset: 0, total: rows.length },
    counts: { players: 312, newInWeek: 14, activeInDay: 45, guests: 23 },
    ...over,
    rows,
  };
};

export const accountCharacter = (
  n: number,
  over: Partial<GmAccountCharacter> = {},
): GmAccountCharacter => ({
  ...{ id: characterId(n), name: `Miki${n}`, classId: 'class.warden', level: 12, currency: 250 },
  ...{ createdAt: 100_000, lastPlayedAt: 950_000, online: false, deletedAt: null },
  ...{ bag: 2, worn: 1, chest: 1 },
  ...over,
});

export const accountOf = (n: number, over: Partial<GmAccountMessage> = {}): GmAccountMessage => ({
  ...base(n),
  kind: 'player',
  characters: [accountCharacter(n)],
  shared: { stacks: 3, currency: 40 },
  ...over,
});

export const accountItems = (
  n: number,
  over: Partial<GmAccountItemsMessage> = {},
): GmAccountItemsMessage => ({
  ...{ account: accountId(n), character: characterId(n), place: 'bag', currency: 250, slots: 6 },
  items: [
    { itemId: 'item.test_cap', qty: 1, slot: 'equip:head' },
    { itemId: 'item.test_club', qty: 1, slot: 'equip:right_hand' },
    { itemId: 'item.test_draught', qty: 12, slot: 'bag:3' },
    { itemId: 'item.long_gone', qty: 1, slot: 'bag:0' },
  ],
  ...over,
});
