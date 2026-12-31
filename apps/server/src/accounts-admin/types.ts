/**
 * U1 (ADR 0106, docs/milestones/U1.md): the people behind the characters, for an admin in „Správa hry“. Everything here only READS, in one
 * read-only transaction: no lock, no write, never `FOR UPDATE`. Bots are not people and never appear, not even by id.
 *
 * `persistence/accounts-admin.ts` (Drizzle) and `persistence/memory-accounts-admin.ts`, one set of cases for both
 * (`test/accounts-admin-cases.ts`). `AccountsDesk` (desk.ts) adds what only the room knows and speaks the wire.
 *
 * The records carry e-mail addresses. They go to the asking admin and nowhere else: never into a log, the audit, a metric or `gm_result`.
 */
import type {
  AccountListKind,
  AccountListOrder,
  AccountPlace,
  AccountRole,
} from '@ronnage/protocol';

/** = `ActiveMute` of moderation/types.ts, which knows this file: until null = without end. */
export interface AccountMute {
  readonly until: Date | null;
}

/** What the database cannot say by itself. */
export interface AccountsAdminRules {
  /** REFRESH_TOKEN_TTL_S: a key ends this long after its browser last proved who it is. */
  readonly refreshTokenTtlMs: number;
  /** `content.guests.novice_keep_days`; null = no guests in the content, then nobody removes one either. */
  readonly noviceKeepMs: number | null;
  /** Places of a bag and of the two chests (0 = this content has no chests). */
  readonly places: Readonly<Record<AccountPlace, number>>;
}

export interface AccountsQuery {
  readonly kind: AccountListKind;
  readonly order: AccountListOrder;
  /** Part of an address or of a character name (of a deleted character too), as typed; null = everybody. */
  readonly query: string | null;
  readonly offset: number;
  readonly limit: number;
}

export interface AccountPerson {
  readonly id: string;
  readonly kind: AccountListKind;
  /** null for a guest: his placeholder never leaves the repository. */
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly role: AccountRole;
  readonly createdAt: Date;
  /** The newest proof of all his browsers, see `loginAtOf`. */
  readonly lastLoginAt: Date | null;
  /** The newest save of his characters, see `playedAtOf`. */
  readonly lastPlayedAt: Date | null;
  /** `banned_until` when it lies in the future (`PERMANENT_BAN_UNTIL` = for ever), else null. */
  readonly bannedUntil: Date | null;
  readonly mute: AccountMute | null;
  /** Guests: `leavesAtOf`; null for a player. */
  readonly leavesAt: Date | null;
}

export interface AccountListRecord extends AccountPerson {
  /** `deletedMatchOf`; null when nobody searched, or the row explains itself. */
  readonly deletedMatch: string | null;
  /** Live ones, the highest level first. */
  readonly characters: readonly {
    readonly id: string;
    readonly name: string;
    readonly classId: string;
    readonly level: number;
  }[];
}

/** Players but for `guests`. `activeInDay`: signed in or played in the last 24 hours. */
export interface AccountCounts {
  readonly players: number;
  readonly newInWeek: number;
  readonly activeInDay: number;
  readonly guests: number;
}

export interface AccountsPage {
  readonly total: number;
  readonly rows: readonly AccountListRecord[];
  readonly counts: AccountCounts;
}

export interface AccountCharacterRecord {
  readonly id: string;
  readonly name: string;
  readonly classId: string;
  readonly level: number;
  readonly currency: number;
  readonly createdAt: Date;
  readonly lastPlayedAt: Date | null;
  readonly deletedAt: Date | null;
  /** Stacks. */
  readonly bag: number;
  readonly worn: number;
  readonly chest: number;
}

export interface AccountDetailRecord extends AccountPerson {
  /** Newest live ones first, then the last deleted; at most `ACCOUNTS_LIMITS.maxCharacters`. */
  readonly characters: readonly AccountCharacterRecord[];
  /** null = never opened. */
  readonly shared: { readonly stacks: number; readonly currency: number } | null;
}

export interface AccountItemsRecord {
  readonly currency: number;
  readonly slots: number;
  /** In the order of `compareSlotKeys`; the bag with what is worn. */
  readonly items: readonly {
    readonly itemId: string;
    readonly qty: number;
    readonly slot: string;
  }[];
}

export type AccountItemsRef =
  | { readonly place: 'shared'; readonly account: string }
  | { readonly place: 'bag' | 'chest'; readonly account: string; readonly character: string };

/** Every method rejects on a database error, also when the database takes too long (`STATEMENT_TIMEOUT_MS`). */
export interface AccountsAdminRepository {
  list(query: AccountsQuery, now: Date): Promise<AccountsPage>;
  /** null = no such person: unknown, removed or a bot. */
  show(accountId: string, now: Date): Promise<AccountDetailRecord | null>;
  /** null = no such person, or the character (a deleted one counts) is not his. A chest nobody ever opened is empty. */
  items(ref: AccountItemsRef): Promise<AccountItemsRecord | null>;
}
