/**
 * „Uživatelé“ in „Správa hry“ (protocol v11, ADDITIVE; ADR 0106, docs/milestones/U1.md): the accounts of people, their characters and what these
 * own. For `admin` ONLY, a `gm` gets `admin_only` (audited): this is the one place of the game where an e-mail address leaves the server.
 * Everything here reads, nothing changes. Variants and success keys are spread beside those of gm-guests.ts into the GM lists of chat.ts, the S->C
 * messages at the END of `ServerMessages`. This file imports nothing from chat.ts.
 *
 * An address, or a search text (it may be one), never goes to the log, the audit or `gm_result`.
 */
import { z } from 'zod';

export const ACCOUNTS_LIMITS = {
  /** Most rows of one `gm_accounts`. */
  pageMax: 50,
  /** Longest search text in code points. */
  maxQueryCodePoints: 64,
  /** Last row that can be asked for. */
  maxOffset: 100_000,
  /** Most characters of one `gm_account`, the deleted ones last. */
  maxCharacters: 30,
} as const;

/** `guest`: people without an account (G1). Bots have their own tab and never appear here. */
export const ACCOUNT_LIST_KINDS = ['player', 'guest'] as const;
export type AccountListKind = (typeof ACCOUNT_LIST_KINDS)[number];

/** `seen`: whoever was here last comes first; `created`: the newest account first; `level`: the highest character first. */
export const ACCOUNT_LIST_ORDERS = ['seen', 'created', 'level'] as const;
export type AccountListOrder = (typeof ACCOUNT_LIST_ORDERS)[number];

/** `shared` = the chest of the account; the other two belong to one character. */
export const ACCOUNT_PLACES = ['bag', 'chest', 'shared'] as const;
export type AccountPlace = (typeof ACCOUNT_PLACES)[number];

/**
 * - `accounts_list`: one page → `gm_accounts`, then `gm_result ok {count}`. `query` is part of an e-mail address or of a character name, without
 *   regard to case; for guests only the name counts. The name of a deleted character finds its account too.
 * - `account_show {account}` → `gm_account`, then `gm_result ok`. An unknown id, or the one of a bot: `account_not_found`.
 * - `account_items {account, character?, place}` → `gm_account_items`. `character` is required but for `shared` (there it is ignored) and must be one of this account, a deleted one counts; else `account_not_found`.
 */
export const ACCOUNTS_GM_COMMAND_SCHEMAS = [
  z.strictObject({
    cmd: z.literal('accounts_list'),
    kind: z.enum(ACCOUNT_LIST_KINDS),
    order: z.enum(ACCOUNT_LIST_ORDERS),
    query: z
      .string()
      .trim()
      .min(1)
      .refine((text) => Array.from(text).length <= ACCOUNTS_LIMITS.maxQueryCodePoints, 'too long')
      .optional(),
    offset: z.number().int().min(0).max(ACCOUNTS_LIMITS.maxOffset),
    limit: z.number().int().min(1).max(ACCOUNTS_LIMITS.pageMax),
  }),
  z.strictObject({ cmd: z.literal('account_show'), account: z.uuid() }),
  z.strictObject({
    cmd: z.literal('account_items'),
    account: z.uuid(),
    character: z.uuid().optional(),
    place: z.enum(ACCOUNT_PLACES),
  }),
] as const;

export const ACCOUNTS_GM_COMMAND_NAMES = [
  'accounts_list',
  'account_show',
  'account_items',
] as const;
export type AccountsGmCommandName = (typeof ACCOUNTS_GM_COMMAND_NAMES)[number];

/** All of them: a `gm` gets `admin_only`. */
export const ACCOUNTS_ADMIN_ONLY_COMMANDS: readonly string[] = ACCOUNTS_GM_COMMAND_NAMES;

/** Read-only: the chat does not echo them (`isQuietCommand` of the panel). */
export const ACCOUNTS_QUIET_GM_COMMANDS: readonly AccountsGmCommandName[] =
  ACCOUNTS_GM_COMMAND_NAMES;

/** `account_not_found`: no such person (any more), or the character belongs to somebody else. */
export const ACCOUNTS_GM_REJECT_REASONS = {
  account_not_found: { i18nKey: 'ui.gm.result.account_not_found' },
} as const satisfies Record<string, { i18nKey: string }>;

/** Params: `accounts_list {count}` (rows of this page), the other two none. Never an address, a name or the search text. */
export const ACCOUNTS_GM_SUCCESS_KEYS = {
  accounts_list: 'ui.gm.result.accounts_listed',
  account_show: 'ui.gm.result.account_shown',
  account_items: 'ui.gm.result.account_items_shown',
} as const satisfies Record<AccountsGmCommandName, string>;

// --- S->C ------------------------------------------------------------------------------------

/** = `AccountRole` of chat.ts (spelled out, see the file comment). */
export type AccountsRole = 'player' | 'gm' | 'admin';

/** What a row and the detail have in common. All times are epoch ms. */
export interface GmAccountBase {
  /** Full id: `account_show` and `account_items` take it. */
  id: string;
  /** First 8 characters: `ban`, `unban`, `mute`, `unmute` and `player_lookup` take it as `account`. */
  ref: string;
  /** null for a guest: he has none, and his placeholder is never sent. */
  email: string | null;
  emailVerified: boolean;
  role: AccountsRole;
  createdAt: number;
  /**
   * When a browser last proved who it is (signing in, or opening the page while signed in); null = not known, the server forgets a sign-in once
   * its key has expired (REFRESH_TOKEN_TTL_S, 30 days).
   */
  lastLoginAt: number | null;
  /** When a character of the account was last saved: leaving, or once a minute while it plays; null = never played. In the game now: `online`. */
  lastPlayedAt: number | null;
  /** Somebody plays a character of the account in the world now (as `gm_player.online`: not one that only lingers after a fight). */
  online: boolean;
  /** null = not banned, 0 = for ever, else the end. */
  bannedUntil: number | null;
  /** null = may write, 0 = muted without end, else the end. */
  mutedUntil: number | null;
}

export interface GmAccountRow extends GmAccountBase {
  /** Live characters, the highest level first. */
  characters: { name: string; classId: string; level: number }[];
  /** Only of a search, and only when nothing else in the row has the text in it: the deleted character it found (the last one deleted). */
  deletedMatch?: string;
  /** Guests only: when he goes by himself if he does not come back (in the past = with the next clean-up); null = not known. */
  leavesAt?: number | null;
}

/** S->C `gm_accounts` (the asking admin only), right before `gm_result ok`. */
export interface GmAccountsMessage {
  /** Echo of the request; without the search text. */
  kind: AccountListKind;
  order: AccountListOrder;
  offset: number;
  /** All that match. */
  total: number;
  rows: GmAccountRow[];
  /**
   * Of everybody, whatever is searched for. The first three count players only: accounts, new ones of the last 7 days, those who signed in or
   * played in the last 24 hours. `guests` = guests kept (who came today says `gm_guests`).
   */
  counts: { players: number; newInWeek: number; activeInDay: number; guests: number };
}

export interface GmAccountCharacter {
  id: string;
  name: string;
  classId: string;
  /** Of a character in the world: as it is now. */
  level: number;
  currency: number;
  createdAt: number;
  lastPlayedAt: number | null;
  online: boolean;
  deletedAt: number | null;
  /** Stacks in the bag, pieces worn, stacks in the own chest (0 also when it was never opened). */
  bag: number;
  worn: number;
  chest: number;
}

/** S->C `gm_account` (the asking admin only). */
export interface GmAccountMessage extends GmAccountBase {
  kind: AccountListKind;
  /** Newest live ones first, then the deleted ones; at most `ACCOUNTS_LIMITS.maxCharacters`. */
  characters: GmAccountCharacter[];
  /** null = never opened. */
  shared: { stacks: number; currency: number } | null;
  leavesAt?: number | null;
}

export interface GmAccountItem {
  itemId: string;
  qty: number;
  /** `bag:<n>`, `equip:<slot>` or `chest:<n>` (@ronnage/shared). */
  slot: string;
}

/** S->C `gm_account_items` (the asking admin only): what the database holds now. `bag` includes what is worn. */
export interface GmAccountItemsMessage {
  account: string;
  character: string | null;
  place: AccountPlace;
  currency: number;
  /** Places of the bag or the chest, for the empty ones. */
  slots: number;
  items: GmAccountItem[];
}

/** Merged at the END of `ServerMessages`. */
export interface AccountsServerMessages {
  gm_accounts: GmAccountsMessage;
  gm_account: GmAccountMessage;
  gm_account_items: GmAccountItemsMessage;
}
