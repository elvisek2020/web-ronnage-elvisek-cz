/**
 * The tab „Uživatelé“ of „Správa hry“ (docs/milestones/U1.md, docs/modules/client-admin.md): the checks of `gm_accounts`, `gm_account` and
 * `gm_account_items`, and what the tab says about them. Pure. Nothing here is a permission: the server answers an admin only and audits every question.
 */
import {
  ACCOUNT_LIST_KINDS,
  ACCOUNT_LIST_ORDERS,
  ACCOUNT_PLACES,
  ACCOUNT_ROLES,
  ACCOUNTS_LIMITS,
  CHAT_LIMITS,
  EQUIP_SLOTS,
  type AccountListKind,
  type AccountListOrder,
  type AccountPlace,
  type EquipSlotName,
  type GmAccountBase,
  type GmAccountCharacter,
  type GmAccountItem,
  type GmAccountItemsMessage,
  type GmAccountMessage,
  type GmAccountRow,
  type GmAccountsMessage,
  type GmCommandPayload,
} from '@ronnage/protocol';
import { parseSlotKey } from '@ronnage/shared';
import { isOwnRow, rowActions, type AdminText, type AdminViewer } from './admin-model';
import { lookupActions, type AdminLookupAction } from './admin-sanctions';

/** Rows of one page. */
export const ACCOUNTS_PAGE = 25;
/** A search is asked for once nobody has written for so long; every question is a line of the audit. */
export const ACCOUNTS_SEARCH_PAUSE_MS = 700;

// --- checks -----------------------------------------------------------------------------------------

/** Generous bounds: they only keep nonsense out of the page. */
const MAX_EMAIL = 320;
const MAX_ID = 64;
const MAX_PLACES = 1_000;

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isTimeOrNull = (value: unknown): value is number | null => value === null || isTime(value);
const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;
const isOneOf = <T extends string>(all: readonly T[], value: unknown): value is T =>
  (all as readonly unknown[]).includes(value);

const ACCOUNT_REF = /^[0-9a-f]{8}$/u;
const CLASS_ID = /^class\.[a-z0-9_]+$/u;

const isName = (value: unknown): value is string => isText(value, CHAT_LIMITS.maxNameLength * 2);
const isClass = (value: unknown): value is string => isText(value, MAX_ID) && CLASS_ID.test(value);

/** Rows that make no sense are left out. */
function kept<T>(value: unknown, most: number, check: (one: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  return value.slice(0, most).flatMap((one) => check(one) ?? []);
}

function toBase(value: Fields, kind: AccountListKind): GmAccountBase | null {
  const { id, ref, email, emailVerified, role, createdAt, online } = value;
  const { lastLoginAt, lastPlayedAt, bannedUntil, mutedUntil } = value;
  if (!isText(id, MAX_ID) || !isText(ref, MAX_ID) || !ACCOUNT_REF.test(ref)) return null;
  if (email !== null && !isText(email, MAX_EMAIL)) return null;
  if (typeof emailVerified !== 'boolean' || typeof online !== 'boolean') return null;
  if (!isOneOf(ACCOUNT_ROLES, role) || !isTime(createdAt)) return null;
  if (!isTimeOrNull(lastLoginAt) || !isTimeOrNull(lastPlayedAt)) return null;
  if (!isTimeOrNull(bannedUntil) || !isTimeOrNull(mutedUntil)) return null;
  return {
    id,
    ref,
    // Never shown, whatever comes: a guest has only a placeholder.
    email: kind === 'guest' ? null : email,
    ...{ emailVerified, role, createdAt, lastLoginAt, lastPlayedAt },
    ...{ online, bannedUntil, mutedUntil },
  };
}

const leavesAtOf = ({ leavesAt }: Fields, kind: AccountListKind) =>
  kind === 'guest' ? { leavesAt: isTime(leavesAt) ? leavesAt : null } : {};

function toRow(value: unknown, kind: AccountListKind): GmAccountRow | null {
  if (!isFields(value)) return null;
  const base = toBase(value, kind);
  const characters = kept(value.characters, ACCOUNTS_LIMITS.maxCharacters, (one) => {
    if (!isFields(one)) return null;
    const { name, classId, level } = one;
    return isName(name) && isClass(classId) && isCount(level) ? { name, classId, level } : null;
  });
  const { deletedMatch } = value;
  const found = isName(deletedMatch) ? { deletedMatch } : {};
  return base && characters && { ...base, characters, ...found, ...leavesAtOf(value, kind) };
}

export function toGmAccounts(value: unknown): GmAccountsMessage | null {
  if (!isFields(value) || !isFields(value.counts)) return null;
  const { kind, order, offset, total } = value;
  const { players, newInWeek, activeInDay, guests } = value.counts;
  if (!isOneOf(ACCOUNT_LIST_KINDS, kind) || !isOneOf(ACCOUNT_LIST_ORDERS, order)) return null;
  if (!isCount(offset) || !isCount(total)) return null;
  if (!isCount(players) || !isCount(newInWeek) || !isCount(activeInDay) || !isCount(guests))
    return null;
  const rows = kept(value.rows, ACCOUNTS_LIMITS.pageMax, (row) => toRow(row, kind));
  const counts = { players, newInWeek, activeInDay, guests };
  return rows && { kind, order, offset, total, rows, counts };
}

function toCharacter(value: unknown): GmAccountCharacter | null {
  if (!isFields(value)) return null;
  const { id, name, classId, level, currency, createdAt } = value;
  const { lastPlayedAt, online, deletedAt, bag, worn, chest } = value;
  if (!isText(id, MAX_ID) || !isName(name) || !isClass(classId)) return null;
  if (!isCount(level) || !isCount(currency) || !isTime(createdAt)) return null;
  if (!isTimeOrNull(lastPlayedAt) || !isTimeOrNull(deletedAt)) return null;
  if (typeof online !== 'boolean' || !isCount(bag) || !isCount(worn) || !isCount(chest))
    return null;
  return {
    ...{ id, name, classId, level, currency, createdAt },
    ...{ lastPlayedAt, online, deletedAt, bag, worn, chest },
  };
}

export function toGmAccount(value: unknown): GmAccountMessage | null {
  if (!isFields(value) || !isOneOf(ACCOUNT_LIST_KINDS, value.kind)) return null;
  const { kind, shared } = value;
  const base = toBase(value, kind);
  const characters = kept(value.characters, ACCOUNTS_LIMITS.maxCharacters, toCharacter);
  if (!base || !characters) return null;
  const chest =
    isFields(shared) && isCount(shared.stacks) && isCount(shared.currency)
      ? { stacks: shared.stacks, currency: shared.currency }
      : null;
  if (shared !== null && chest === null) return null;
  return { ...base, kind, characters, shared: chest, ...leavesAtOf(value, kind) };
}

function toItem(value: unknown): GmAccountItem | null {
  if (!isFields(value)) return null;
  const { itemId, qty, slot } = value;
  if (!isText(itemId, MAX_ID * 2) || !isCount(qty) || qty < 1) return null;
  return isText(slot, MAX_ID) && parseSlotKey(slot) ? { itemId, qty, slot } : null;
}

export function toGmAccountItems(value: unknown): GmAccountItemsMessage | null {
  if (!isFields(value)) return null;
  const { account, character, place, currency, slots } = value;
  if (!isText(account, MAX_ID) || !isOneOf(ACCOUNT_PLACES, place)) return null;
  if (character !== null && !isText(character, MAX_ID)) return null;
  if (!isCount(currency) || !isCount(slots) || slots > MAX_PLACES) return null;
  const items = kept(value.items, MAX_PLACES, toItem);
  return items && { account, character, place, currency, slots, items };
}

// --- questions --------------------------------------------------------------------------------------

/** What the list should show. */
export interface AccountsWish {
  readonly kind: AccountListKind;
  readonly order: AccountListOrder;
  /** '' = everybody. */
  readonly query: string;
  readonly offset: number;
}

export const FIRST_WISH: AccountsWish = { kind: 'player', order: 'seen', query: '', offset: 0 };

export function searchText(text: string): string {
  const { maxQueryCodePoints: most } = ACCOUNTS_LIMITS;
  return Array.from(text.trim()).slice(0, most).join('').trim();
}

export function listCommand({ kind, order, query, offset }: AccountsWish): GmCommandPayload {
  return {
    ...{ cmd: 'accounts_list', kind, order, offset, limit: ACCOUNTS_PAGE },
    ...(query === '' ? {} : { query }),
  };
}

/** The echo has no search text: whoever asks has to have only one question on its way. */
export function isAnswerTo(wish: AccountsWish, page: GmAccountsMessage): boolean {
  return page.kind === wish.kind && page.order === wish.order && page.offset === wish.offset;
}

/** Offsets of the pages around this one, null = there is none. */
export function pagesAround({ offset, total }: Pick<GmAccountsMessage, 'offset' | 'total'>): {
  previous: number | null;
  next: number | null;
} {
  const next = offset + ACCOUNTS_PAGE;
  return {
    previous: offset > 0 ? Math.max(0, offset - ACCOUNTS_PAGE) : null,
    next: next < total && next <= ACCOUNTS_LIMITS.maxOffset ? next : null,
  };
}

/** Offset of the last page there is. */
export function lastPageOf(total: number): number {
  return Math.max(0, Math.ceil(total / ACCOUNTS_PAGE) - 1) * ACCOUNTS_PAGE;
}

/** One bag or chest somebody wants to look into. */
export interface PlaceRef {
  readonly account: string;
  readonly character: string | null;
  readonly place: AccountPlace;
}

export function isSamePlace(a: PlaceRef | null, b: PlaceRef | null): boolean {
  return a?.account === b?.account && a?.character === b?.character && a?.place === b?.place;
}

export function itemsCommand({ account, character, place }: PlaceRef): GmCommandPayload {
  return { cmd: 'account_items', account, place, ...(character === null ? {} : { character }) };
}

// --- words -----------------------------------------------------------------------------------------

const words = (key: string, params?: AdminText['params']): AdminText => ({
  key: `ui.admin.accounts.${key}`,
  ...(params ? { params } : {}),
});

/** When this account was here last, for its row: honest where the server has forgotten the sign-in. */
export function seenText({
  lastLoginAt,
  lastPlayedAt,
}: Pick<GmAccountBase, 'lastLoginAt' | 'lastPlayedAt'>): AdminText {
  if (lastLoginAt !== null) return words('row_login', { at: lastLoginAt });
  if (lastPlayedAt !== null) return words('row_played', { at: lastPlayedAt });
  return words('row_unknown');
}

/** The account of the viewer: names of living characters are unique in the game. */
export function isOwnAccount(
  characters: readonly { name: string; deletedAt?: number | null }[],
  ownName: string,
): boolean {
  return characters.some((one) => (one.deletedAt ?? null) === null && isOwnRow(one, ownName));
}

/**
 * The character whose name a sanction of the account carries (`ban` and `mute` want one): whoever is in the game, else a living one, else a deleted one
 * (the account goes with it, so a name that somebody else has today does no harm). null = there is none.
 */
export function namesake(characters: readonly GmAccountCharacter[]): GmAccountCharacter | null {
  return (
    characters.find(({ online }) => online) ??
    characters.find(({ deletedAt }) => deletedAt === null) ??
    characters[0] ??
    null
  );
}

// --- things ----------------------------------------------------------------------------------------

export interface PlaceView {
  /** What the character wears, from the hands down. */
  worn: { slot: EquipSlotName; item: GmAccountItem }[];
  /** Every place of the bag or the chest, null = empty. */
  cells: (GmAccountItem | null)[];
}

/** A thing beyond the last place (the content made the bag smaller) still shows. */
export function placeView({ items, slots }: GmAccountItemsMessage): PlaceView {
  const at = new Map<string | number, GmAccountItem>();
  let last = slots;
  for (const item of items) {
    const parsed = parseSlotKey(item.slot);
    if (!parsed) continue;
    if (parsed.kind === 'equip') at.set(parsed.slot, item);
    else if (parsed.index < MAX_PLACES) {
      at.set(parsed.index, item);
      last = Math.max(last, parsed.index + 1);
    }
  }
  return {
    worn: EQUIP_SLOTS.flatMap((slot) => {
      const item = at.get(slot);
      return item ? [{ slot, item }] : [];
    }),
    cells: Array.from({ length: last }, (_, index) => at.get(index) ?? null),
  };
}

// --- what an admin can do ---------------------------------------------------------------------------

/** For the account: mute or unmute, ban or unban, by the rule of the ranks. */
export function accountActions(
  account: GmAccountMessage,
  viewer: AdminViewer,
  nowMs: number,
): AdminLookupAction[] {
  const own = isOwnAccount(account.characters, viewer.ownName);
  return lookupActions({ ...account, own, online: false }, viewer.role, nowMs);
}

const CHARACTER_ACTIONS = ['teleport_to', 'summon', 'give', 'kick'] as const;
export type CharacterAction = (typeof CHARACTER_ACTIONS)[number];

/** For a character in the game, as in its row of „Hráči“; the others have none. */
export function characterActions(
  { role, mutedUntil }: GmAccountMessage,
  { name, level, classId, online }: GmAccountCharacter,
  viewer: AdminViewer,
  nowMs: number,
): CharacterAction[] {
  if (!online) return [];
  const entry = { entityId: 0, areaKey: null, dead: false, name, level, classId, role, mutedUntil };
  const allowed: readonly string[] = rowActions(entry, viewer, nowMs);
  return CHARACTER_ACTIONS.filter((action) => allowed.includes(action));
}
