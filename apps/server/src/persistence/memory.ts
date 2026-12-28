/**
 * In-memory repositories with the same semantics as the Drizzle ones (unique e-mail / name_key,
 * optimistic `version`, session families with guarded rotation). For unit tests and local
 * experiments only: nothing is persisted and there is no cross-process locking.
 */
import { randomUUID } from 'node:crypto';
import type {
  AccountKind,
  AccountRecord,
  AccountRepository,
  ConsumeVerificationResult,
  EmailVerificationRepository,
  PasswordResetRepository,
  SessionRecord,
  SessionRepository,
} from '../auth/types';
import type { CharacterRecord, CharacterRepository, NewCharacterInput } from '../characters/types';
import {
  GUEST_PASSWORD_HASH,
  type GuestClaim,
  type GuestLink,
  type TurnGuestResult,
} from '../guests/types';
import {
  forgetCharacterSettings,
  type MemoryAccountSettingsStore,
} from './memory-account-settings';
import { markMemoryQuestXp, type MemoryQuestStore } from './memory-quests';

export interface MemoryRepositoryOptions {
  /** Clock for `createdAt` (epoch ms); default Date.now. */
  now?: () => number;
}

export interface MemoryAccountRepository extends AccountRepository {
  /** Test helper: sets `bannedUntil` of an existing account. */
  setBannedUntil(id: string, bannedUntil: Date | null): void;
  /**
   * M4.1: sets `emailVerifiedAt` of an existing account (test helper, and what the memory
   * verification repository calls when a token is consumed).
   */
  setEmailVerifiedAt(id: string, verifiedAt: Date | null): void;
  /**
   * P1: sets `passwordHash` of an existing account and bumps `credentialsEpoch` (what the memory
   * reset repository calls).
   */
  setPasswordHash(id: string, passwordHash: string): void;
  /** M4.19: marks an existing account as one of the server's bots (what the memory bot repository calls). */
  setKind(id: string, kind: AccountKind): void;
  // What the memory guest and verification repositories call (G1), all of it synchronous:
  /** A stored account. */
  peek(id: string): AccountRecord | null;
  /** A new account of a guest, created `at`. */
  insertGuest(email: string, at: Date): AccountRecord;
  /** The one UPDATE of `GuestRepository.turn`, all or nothing. */
  turnGuest(id: string, claim: GuestClaim, at: Date): TurnGuestResult;
  /** Every account of a guest, oldest first. */
  guests(): AccountRecord[];
  /** DELETE; the rows of other stores are the caller's matter. */
  remove(id: string): void;
}

export function createMemoryAccountRepository(
  options: MemoryRepositoryOptions = {},
): MemoryAccountRepository {
  const now = options.now ?? Date.now;
  const byId = new Map<string, AccountRecord>();
  /** lower(email) -> id, like the account_email_lower_uq index. */
  const byEmail = new Map<string, string>();

  return {
    findByEmail(normalizedEmail) {
      const id = byEmail.get(normalizedEmail.toLowerCase());
      return Promise.resolve((id && byId.get(id)) || null);
    },
    findById(id) {
      return Promise.resolve(byId.get(id) ?? null);
    },
    create(input) {
      const key = input.email.toLowerCase();
      if (byEmail.has(key)) return Promise.resolve({ ok: false, reason: 'email_taken' } as const);
      const record: AccountRecord = {
        id: randomUUID(),
        email: input.email,
        passwordHash: input.passwordHash,
        bannedUntil: null,
        createdAt: new Date(now()),
        emailVerifiedAt: null,
        credentialsEpoch: 0,
        kind: 'player',
      };
      byId.set(record.id, record);
      byEmail.set(key, record.id);
      return Promise.resolve({ ok: true, account: record } as const);
    },
    setBannedUntil(id, bannedUntil) {
      const record = byId.get(id);
      if (!record) throw new Error(`unknown account ${id}`);
      byId.set(id, { ...record, bannedUntil });
    },
    setEmailVerifiedAt(id, emailVerifiedAt) {
      const record = byId.get(id);
      if (!record) throw new Error(`unknown account ${id}`);
      byId.set(id, { ...record, emailVerifiedAt });
    },
    setPasswordHash(id, passwordHash) {
      const record = byId.get(id);
      if (!record) throw new Error(`unknown account ${id}`);
      byId.set(id, { ...record, passwordHash, credentialsEpoch: record.credentialsEpoch + 1 });
    },
    setKind(id, kind) {
      const record = byId.get(id);
      if (!record) throw new Error(`unknown account ${id}`);
      byId.set(id, { ...record, kind });
    },
    peek: (id) => byId.get(id) ?? null,
    insertGuest(email, createdAt) {
      const key = email.toLowerCase();
      if (byEmail.has(key)) throw new Error('duplicate placeholder address');
      const record: AccountRecord = {
        id: randomUUID(),
        email,
        passwordHash: GUEST_PASSWORD_HASH,
        bannedUntil: null,
        createdAt,
        emailVerifiedAt: null,
        credentialsEpoch: 0,
        kind: 'guest',
      };
      byId.set(record.id, record);
      byEmail.set(key, record.id);
      return record;
    },
    turnGuest(id, { email, passwordHash }, emailVerifiedAt) {
      const record = byId.get(id);
      if (record?.kind !== 'guest') return 'not_a_guest';
      const key = email.toLowerCase();
      if (byEmail.has(key)) return 'email_taken';
      byEmail.delete(record.email.toLowerCase());
      byEmail.set(key, id);
      byId.set(id, { ...record, email, passwordHash, emailVerifiedAt, kind: 'player' });
      return 'turned';
    },
    guests: () =>
      [...byId.values()]
        .filter(({ kind }) => kind === 'guest')
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    remove(id) {
      const record = byId.get(id);
      if (!record) return;
      byId.delete(id);
      byEmail.delete(record.email.toLowerCase());
    },
  };
}

export interface MemorySessionRepository extends SessionRepository {
  /** Test helper: every stored row (rotated and revoked ones included). */
  all(): SessionRecord[];
  /**
   * P1: sets `revokedAt` on every not yet revoked row of the account; returns how many (what the
   * memory reset repository calls, synchronously).
   */
  revokeAllForAccount(accountId: string, at: Date): number;
  /** G1: the cascade of a removed account. */
  removeAllOf(accountId: string): void;
}

export function createMemorySessionRepository(
  /** `accounts` (G1): who is a guest (nobody without it). */
  options: MemoryRepositoryOptions & { accounts?: Pick<MemoryAccountRepository, 'peek'> } = {},
): MemorySessionRepository {
  const now = options.now ?? Date.now;
  const rows = new Map<string, SessionRecord>();

  function insertRow(input: {
    tokenHash: string;
    accountId: string;
    familyId: string;
    expiresAt: Date;
    credentialsEpoch: number;
  }) {
    if (rows.has(input.tokenHash)) throw new Error('duplicate session token hash');
    rows.set(input.tokenHash, {
      ...input,
      createdAt: new Date(now()),
      rotatedAt: null,
      revokedAt: null,
    });
  }

  return {
    insert(input) {
      insertRow(input);
      return Promise.resolve();
    },
    findByHash(tokenHash) {
      return Promise.resolve(rows.get(tokenHash) ?? null);
    },
    rotate(tokenHash, successor, at) {
      // Synchronous check-and-set: as atomic as the guarded UPDATE in the Drizzle version.
      const row = rows.get(tokenHash);
      if (!row || row.rotatedAt !== null || row.revokedAt !== null) return Promise.resolve(false);
      rows.set(tokenHash, { ...row, rotatedAt: at });
      insertRow({
        tokenHash: successor.tokenHash,
        accountId: row.accountId,
        familyId: row.familyId,
        expiresAt: successor.expiresAt,
        credentialsEpoch: row.credentialsEpoch,
      });
      return Promise.resolve(true);
    },
    extend(tokenHash, expiresAt, at) {
      const row = rows.get(tokenHash);
      if (!row || row.rotatedAt !== null || row.revokedAt !== null || row.expiresAt <= at)
        return Promise.resolve(false);
      rows.set(tokenHash, { ...row, expiresAt });
      return Promise.resolve(true);
    },
    revokeFamily(familyId, at) {
      for (const [hash, row] of rows) {
        if (row.familyId === familyId && row.revokedAt === null) {
          rows.set(hash, { ...row, revokedAt: at });
        }
      }
      return Promise.resolve();
    },
    deleteExpired(accountId, at) {
      for (const [hash, row] of rows) {
        if (row.accountId === accountId && row.expiresAt.getTime() < at.getTime())
          rows.delete(hash);
      }
      return Promise.resolve();
    },
    deleteStale(before) {
      const stale = [...rows].filter(
        ([, { accountId, expiresAt }]) =>
          expiresAt < before && options.accounts?.peek(accountId)?.kind !== 'guest',
      );
      for (const [hash] of stale) rows.delete(hash);
      return Promise.resolve(stale.length);
    },
    all() {
      return [...rows.values()];
    },
    revokeAllForAccount(accountId, at) {
      let revoked = 0;
      for (const [hash, row] of rows) {
        if (row.accountId === accountId && row.revokedAt === null) {
          rows.set(hash, { ...row, revokedAt: at });
          revoked += 1;
        }
      }
      return revoked;
    },
    removeAllOf(accountId) {
      for (const [hash, row] of rows) if (row.accountId === accountId) rows.delete(hash);
    },
  };
}

interface StoredCharacter {
  record: CharacterRecord;
  nameKey: string;
  lastSeenAt: Date | null;
  /** M4.11: soft delete (null = live). */
  deletedAt: Date | null;
}

export interface MemoryCharacterRepository extends CharacterRepository {
  /** Test helper: `last_seen_at` of a character (set by saveState with leftWorld). */
  lastSeenAt(characterId: string): Date | null;
  /** M4.11 test helper: `deleted_at` of a character (null = live or unknown). */
  deletedAt(characterId: string): Date | null;
  /** What `BotRepository.rename` does to the character of a bot; players have no such method. */
  rename(
    characterId: string,
    to: { readonly name: string; readonly nameKey: string },
  ): 'renamed' | 'name_taken' | 'gone';
  // What the memory guest repository calls (G1), synchronous:
  /** `create` without a limit, created `at`; null = the name is taken. */
  insert(input: NewCharacterInput, at: Date): CharacterRecord | null;
  /** Keys of all live names. */
  liveNameKeys(): string[];
  /** The cascade of a removed account. */
  removeAllOf(accountId: string): void;
}

/**
 * `create` enforces the per-account limit (live characters, M4.11) and the unique name key among
 * live characters like the DB does.
 */
export function createMemoryCharacterRepository(
  options: MemoryRepositoryOptions & {
    /** M6.1: the store shared with the memory quest and inventory repositories. */
    quests?: MemoryQuestStore;
    /** M4.16: the store of the memory account settings: a soft delete drops the character's rows. */
    settings?: MemoryAccountSettingsStore;
    /** G1: whose first character `firstCharacterIdOfAccount` tells; absent = every account is one of a player. */
    accounts?: Pick<MemoryAccountRepository, 'peek'>;
  } = {},
): MemoryCharacterRepository {
  const now = options.now ?? Date.now;
  const byId = new Map<string, StoredCharacter>();

  /** Every row of the account, deleted ones included, oldest first (Map insertion order). */
  const rowsOf = (accountId: string) =>
    [...byId.values()].filter((stored) => stored.record.accountId === accountId);
  const listOf = (accountId: string) =>
    rowsOf(accountId)
      .filter((stored) => stored.deletedAt === null)
      .map((stored) => stored.record);
  const isNameTaken = (nameKey: string, except?: string) =>
    [...byId].some(
      ([id, stored]) => id !== except && stored.deletedAt === null && stored.nameKey === nameKey,
    );
  const insert = (input: NewCharacterInput, createdAt: Date): CharacterRecord | null => {
    if (isNameTaken(input.nameKey)) return null;
    const record: CharacterRecord = {
      id: randomUUID(),
      accountId: input.accountId,
      name: input.name,
      classId: input.classId,
      level: 1,
      xp: 0,
      sp: 0,
      zoneId: input.zoneId,
      x: input.x,
      z: input.z,
      heading: 0,
      hp: input.hp,
      mp: input.mp,
      karma: 0,
      pkCount: 0,
      answer: null,
      answerRank: 0,
      appearance: { ...input.appearance },
      version: 1,
      createdAt,
      lastPlayedAt: null,
    };
    byId.set(record.id, { record, nameKey: input.nameKey, lastSeenAt: null, deletedAt: null });
    return record;
  };
  if (options.quests) {
    options.quests.answered = (characterId, answer) => {
      const stored = byId.get(characterId);
      if (!stored) return;
      const answerRank = Math.max(stored.record.answerRank, 1);
      byId.set(characterId, { ...stored, record: { ...stored.record, answer, answerRank } });
    };
  }

  return {
    listByAccount(accountId) {
      // Insertion order of the Map = creation order (oldest first).
      return Promise.resolve(listOf(accountId));
    },
    findOwned(accountId, characterId) {
      const stored = byId.get(characterId);
      return Promise.resolve(
        stored && stored.record.accountId === accountId && stored.deletedAt === null
          ? stored.record
          : null,
      );
    },
    create(input, maxPerAccount) {
      const before = listOf(input.accountId).length;
      if (before >= maxPerAccount) {
        return Promise.resolve({ ok: false, reason: 'limit_reached' } as const);
      }
      const everBefore = rowsOf(input.accountId).length;
      const record = insert(input, new Date(now()));
      if (!record) return Promise.resolve({ ok: false, reason: 'name_taken' } as const);
      return Promise.resolve({
        ok: true,
        character: record,
        firstOfAccount: everBefore === 0,
      } as const);
    },
    saveState(update) {
      const stored = byId.get(update.characterId);
      if (!stored) return Promise.resolve({ ok: false, reason: 'not_found' } as const);
      if (stored.record.version !== update.expectedVersion) {
        return Promise.resolve({ ok: false, reason: 'version_conflict' } as const);
      }
      const version = stored.record.version + 1;
      byId.set(update.characterId, {
        nameKey: stored.nameKey,
        deletedAt: stored.deletedAt,
        lastSeenAt: update.leftWorld ? new Date(now()) : stored.lastSeenAt,
        record: {
          ...stored.record,
          zoneId: update.zoneId,
          x: update.x,
          z: update.z,
          heading: update.heading,
          hp: update.hp,
          mp: update.mp,
          level: update.level ?? stored.record.level,
          xp: update.xp ?? stored.record.xp,
          sp: update.sp ?? stored.record.sp,
          answer: stored.record.answer ?? update.answered?.answer ?? null,
          answerRank: update.answered?.rank ?? stored.record.answerRank,
          version,
          lastPlayedAt: new Date(now()),
        },
      });
      if (options.quests) {
        markMemoryQuestXp(options.quests, update.characterId, update.questXp ?? []);
      }
      return Promise.resolve({ ok: true, version } as const);
    },
    lastSeenAt(characterId) {
      return byId.get(characterId)?.lastSeenAt ?? null;
    },
    firstCharacterIdOfAccount(accountId) {
      const kind = options.accounts?.peek(accountId)?.kind ?? 'player';
      return Promise.resolve(kind === 'player' ? (rowsOf(accountId)[0]?.record.id ?? null) : null);
    },
    softDelete(accountId, characterId, decide) {
      // Synchronous like the locked DB transaction: nothing interleaves with `decide`.
      const stored = byId.get(characterId);
      if (!stored || stored.record.accountId !== accountId || stored.deletedAt !== null) {
        return Promise.resolve({ ok: false, reason: 'not_found' } as const);
      }
      const decision = decide(stored.record);
      if (decision !== 'ok') return Promise.resolve({ ok: false, reason: decision } as const);
      const record: CharacterRecord = { ...stored.record, version: stored.record.version + 1 };
      byId.set(characterId, { ...stored, record, deletedAt: new Date(now()) });
      if (options.settings) forgetCharacterSettings(options.settings, accountId, characterId);
      // No hotbar rows here: the memory hotbar store is separate (stale rows are harmless).
      return Promise.resolve({ ok: true, character: record } as const);
    },
    deletedAt(characterId) {
      return byId.get(characterId)?.deletedAt ?? null;
    },
    rename(characterId, { name, nameKey }) {
      const stored = byId.get(characterId);
      if (!stored || stored.deletedAt !== null) return 'gone';
      if (isNameTaken(nameKey, characterId)) return 'name_taken';
      byId.set(characterId, { ...stored, nameKey, record: { ...stored.record, name } });
      return 'renamed';
    },
    chooseName(accountId, characterId, { name, nameKey }, decide) {
      const stored = byId.get(characterId);
      if (!stored || stored.record.accountId !== accountId || stored.deletedAt !== null) {
        return Promise.resolve({ ok: false, reason: 'not_found' } as const);
      }
      const decision = decide(stored.record);
      if (decision !== 'ok') return Promise.resolve({ ok: false, reason: decision } as const);
      if (isNameTaken(nameKey, characterId)) {
        return Promise.resolve({ ok: false, reason: 'name_taken' } as const);
      }
      const character: CharacterRecord = { ...stored.record, name };
      byId.set(characterId, { ...stored, nameKey, record: character });
      return Promise.resolve({ ok: true, character } as const);
    },
    insert,
    liveNameKeys: () =>
      [...byId.values()].flatMap(({ nameKey, deletedAt }) => (deletedAt === null ? nameKey : [])),
    removeAllOf(accountId) {
      for (const { record } of rowsOf(accountId)) byId.delete(record.id);
      options.settings?.delete(accountId);
    },
  };
}

/** One stored verification token (test helper view). */
export interface MemoryVerificationTokenRow {
  readonly tokenHash: string;
  readonly accountId: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
  /** G1: only the link of a guest, until it is used. */
  readonly claim: GuestClaim | null;
}

export interface MemoryEmailVerificationRepository extends EmailVerificationRepository {
  /** Test helper: every stored row (used ones included). */
  all(): MemoryVerificationTokenRow[];
  /**
   * P1: deletes the account's unused tokens synchronously; returns how many (what the memory reset
   * repository calls when a password reset is consumed).
   */
  deleteUnusedForAccount(accountId: string): number;
  // What the memory guest repository calls (G1), synchronous:
  /** `issue`, with the claim of a guest. */
  issueClaim(link: GuestLink, claim: GuestClaim, now: Date): void;
  /** The claim of the account whose link still works. */
  livingClaim(accountId: string, now: Date): GuestClaim | null;
  /** `GuestRepository.forgetClaims`. */
  forgetClaims(before: Date): number;
  /** The cascade of a removed account. */
  removeAllOf(accountId: string): void;
}

/**
 * In-memory EmailVerificationRepository (M4.1) with the Drizzle semantics. `consume` confirms the
 * account through `accounts.setEmailVerifiedAt` (only when still unverified). Every method works
 * synchronously before resolving, which makes it as atomic as the transactions of the Drizzle
 * version (two parallel consumes of one token: exactly one `ok`).
 */
export function createMemoryEmailVerificationRepository(
  accounts: MemoryAccountRepository,
  options: MemoryRepositoryOptions = {},
): MemoryEmailVerificationRepository {
  const clock = options.now ?? Date.now;
  const rows = new Map<string, MemoryVerificationTokenRow>();

  const deleteWhere = (predicate: (row: MemoryVerificationTokenRow) => boolean) => {
    let deleted = 0;
    for (const [hash, row] of rows) {
      if (!predicate(row)) continue;
      rows.delete(hash);
      deleted += 1;
    }
    return deleted;
  };
  const insert = (link: GuestLink, claim: GuestClaim | null, now: Date) => {
    deleteWhere(
      (row) =>
        row.accountId === link.accountId &&
        (row.usedAt === null || row.expiresAt.getTime() <= now.getTime()),
    );
    if (rows.has(link.tokenHash)) throw new Error('duplicate verification token hash');
    rows.set(link.tokenHash, {
      tokenHash: link.tokenHash,
      accountId: link.accountId,
      createdAt: new Date(clock()),
      expiresAt: link.expiresAt,
      usedAt: null,
      claim,
    });
  };

  const consume = (tokenHash: string, now: Date): ConsumeVerificationResult => {
    const row = rows.get(tokenHash);
    if (!row) return { ok: false, reason: 'not_found' };
    if (row.usedAt !== null) return { ok: false, reason: 'used', accountId: row.accountId };
    if (row.expiresAt.getTime() <= now.getTime()) {
      return { ok: false, reason: 'expired', accountId: row.accountId };
    }
    const { accountId, claim } = row;
    const accountRecord = accounts.peek(accountId);
    // G1: see the Drizzle version.
    if (accountRecord?.kind === 'guest' && !claim) return { ok: false, reason: 'not_found' };
    const turn = claim && accounts.turnGuest(accountId, claim, now);
    if (turn === 'email_taken') return { ok: false, reason: turn, accountId };
    rows.set(tokenHash, { ...row, usedAt: now, claim: null });
    if (turn === 'not_a_guest') return { ok: false, reason: 'used', accountId };
    if (accountRecord?.emailVerifiedAt === null && !turn) {
      accounts.setEmailVerifiedAt(accountId, now);
    }
    deleteWhere((other) => other.accountId === accountId && other.usedAt === null);
    return { ok: true, accountId, ...(turn ? { turned: true } : {}) };
  };

  return {
    issue: (input, now) => new Promise((resolve) => resolve(insert(input, null, now))),
    consume: (tokenHash, now) => Promise.resolve(consume(tokenHash, now)),
    hasActiveToken(accountId, now) {
      for (const row of rows.values()) {
        if (
          row.accountId === accountId &&
          row.usedAt === null &&
          row.expiresAt.getTime() > now.getTime()
        ) {
          return Promise.resolve(true);
        }
      }
      return Promise.resolve(false);
    },
    all() {
      return [...rows.values()];
    },
    deleteUnusedForAccount: (accountId) =>
      deleteWhere((row) => row.accountId === accountId && row.usedAt === null),
    issueClaim: insert,
    livingClaim: (accountId, now) =>
      [...rows.values()].find(
        (row) =>
          row.accountId === accountId && row.usedAt === null && row.claim && row.expiresAt > now,
      )?.claim ?? null,
    forgetClaims: (before) => deleteWhere((row) => row.claim !== null && row.expiresAt < before),
    removeAllOf(accountId) {
      deleteWhere((row) => row.accountId === accountId);
    },
  };
}

/** One stored password reset token (test helper view, P1). */
export interface MemoryPasswordResetTokenRow {
  readonly tokenHash: string;
  readonly accountId: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
}

export interface MemoryPasswordResetRepository extends PasswordResetRepository {
  /** Test helper: every stored row (used ones included). */
  all(): MemoryPasswordResetTokenRow[];
}

/**
 * In-memory PasswordResetRepository (P1, ADR 0018) with the Drizzle semantics (see the interface
 * in auth/types.ts): `consume` sets the password through `accounts.setPasswordHash`, confirms the
 * e-mail through `accounts.setEmailVerifiedAt` (only when null), deletes the account's unused
 * verification tokens through `emailVerifications.deleteUnusedForAccount` and revokes sessions
 * through `sessions.revokeAllForAccount` – all synchronously before resolving (atomic like the
 * transaction: two parallel consumes of one token give exactly one `ok`).
 */
export function createMemoryPasswordResetRepository(
  deps: {
    accounts: MemoryAccountRepository;
    sessions: MemorySessionRepository;
    emailVerifications: MemoryEmailVerificationRepository;
  },
  options: MemoryRepositoryOptions = {},
): MemoryPasswordResetRepository {
  const clock = options.now ?? Date.now;
  const rows = new Map<string, MemoryPasswordResetTokenRow>();

  const deleteWhere = (predicate: (row: MemoryPasswordResetTokenRow) => boolean): number => {
    let deleted = 0;
    for (const [hash, row] of rows) {
      if (predicate(row)) {
        rows.delete(hash);
        deleted += 1;
      }
    }
    return deleted;
  };

  type Check =
    | { ok: true; row: MemoryPasswordResetTokenRow }
    | { ok: false; reason: 'not_found' | 'used' | 'expired' };
  const check = (tokenHash: string, now: Date): Check => {
    const row = rows.get(tokenHash);
    if (!row) return { ok: false, reason: 'not_found' };
    if (row.usedAt !== null) return { ok: false, reason: 'used' };
    if (row.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' };
    return { ok: true, row };
  };

  return {
    issue(input, now) {
      deleteWhere(
        (row) =>
          row.accountId === input.accountId &&
          (row.usedAt === null || row.expiresAt.getTime() <= now.getTime()),
      );
      if (rows.has(input.tokenHash)) {
        return Promise.reject(new Error('duplicate password reset token hash'));
      }
      rows.set(input.tokenHash, {
        tokenHash: input.tokenHash,
        accountId: input.accountId,
        createdAt: new Date(clock()),
        expiresAt: input.expiresAt,
        usedAt: null,
      });
      return Promise.resolve();
    },
    peek(tokenHash, now) {
      const result = check(tokenHash, now);
      return Promise.resolve(result.ok ? { ok: true, accountId: result.row.accountId } : result);
    },
    async consume(tokenHash, passwordHash, now) {
      // Every write happens synchronously before the first await: the check-and-set of `usedAt`
      // cannot interleave with another consume, and no other request sees a half-done reset.
      const result = check(tokenHash, now);
      if (!result.ok) return result;
      const { accountId } = result.row;
      rows.set(tokenHash, { ...result.row, usedAt: now });
      deps.accounts.setPasswordHash(accountId, passwordHash);
      deleteWhere((row) => row.accountId === accountId && row.usedAt === null);
      deps.emailVerifications.deleteUnusedForAccount(accountId);
      const sessionsRevoked = deps.sessions.revokeAllForAccount(accountId, now);
      // The memory account repository resolves a stored value. Nothing can confirm the e-mail
      // in between: the account's unused verification tokens are already gone.
      const record = await deps.accounts.findById(accountId);
      const verifiedNow = record !== null && record.emailVerifiedAt === null;
      if (verifiedNow) deps.accounts.setEmailVerifiedAt(accountId, now);
      return { ok: true, accountId, verifiedNow, sessionsRevoked };
    },
    deleteStale(before) {
      const t = before.getTime();
      return Promise.resolve(
        deleteWhere(
          (row) =>
            row.expiresAt.getTime() <= t || (row.usedAt !== null && row.usedAt.getTime() <= t),
        ),
      );
    },
    all() {
      return [...rows.values()];
    },
  };
}
