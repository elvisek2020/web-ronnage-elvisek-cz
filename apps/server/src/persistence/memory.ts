/**
 * In-memory repositories with the same semantics as the Drizzle ones (unique e-mail / name_key,
 * optimistic `version`, session families with guarded rotation). For unit tests and local
 * experiments only: nothing is persisted and there is no cross-process locking.
 */
import { randomUUID } from 'node:crypto';
import type {
  AccountRecord,
  AccountRepository,
  EmailVerificationRepository,
  SessionRecord,
  SessionRepository,
} from '../auth/types';
import type { CharacterRecord, CharacterRepository } from '../characters/types';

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
  };
}

export interface MemorySessionRepository extends SessionRepository {
  /** Test helper: every stored row (rotated and revoked ones included). */
  all(): SessionRecord[];
}

export function createMemorySessionRepository(
  options: MemoryRepositoryOptions = {},
): MemorySessionRepository {
  const now = options.now ?? Date.now;
  const rows = new Map<string, SessionRecord>();

  function insertRow(input: {
    tokenHash: string;
    accountId: string;
    familyId: string;
    expiresAt: Date;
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
      });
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
    all() {
      return [...rows.values()];
    },
  };
}

interface StoredCharacter {
  record: CharacterRecord;
  nameKey: string;
  lastSeenAt: Date | null;
}

export interface MemoryCharacterRepository extends CharacterRepository {
  /** Test helper: `last_seen_at` of a character (set by saveState with leftWorld). */
  lastSeenAt(characterId: string): Date | null;
}

/** `create` enforces the per-account limit and the unique name key like the DB does. */
export function createMemoryCharacterRepository(
  options: MemoryRepositoryOptions = {},
): MemoryCharacterRepository {
  const now = options.now ?? Date.now;
  const byId = new Map<string, StoredCharacter>();

  const listOf = (accountId: string) =>
    [...byId.values()].map((stored) => stored.record).filter((r) => r.accountId === accountId);

  return {
    listByAccount(accountId) {
      // Insertion order of the Map = creation order (oldest first).
      return Promise.resolve(listOf(accountId));
    },
    findOwned(accountId, characterId) {
      const stored = byId.get(characterId);
      return Promise.resolve(
        stored && stored.record.accountId === accountId ? stored.record : null,
      );
    },
    create(input, maxPerAccount) {
      if (listOf(input.accountId).length >= maxPerAccount) {
        return Promise.resolve({ ok: false, reason: 'limit_reached' } as const);
      }
      for (const stored of byId.values()) {
        if (stored.nameKey === input.nameKey) {
          return Promise.resolve({ ok: false, reason: 'name_taken' } as const);
        }
      }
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
        appearance: { ...input.appearance },
        version: 1,
        createdAt: new Date(now()),
      };
      byId.set(record.id, { record, nameKey: input.nameKey, lastSeenAt: null });
      return Promise.resolve({ ok: true, character: record } as const);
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
          version,
        },
      });
      return Promise.resolve({ ok: true, version } as const);
    },
    lastSeenAt(characterId) {
      return byId.get(characterId)?.lastSeenAt ?? null;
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
}

export interface MemoryEmailVerificationRepository extends EmailVerificationRepository {
  /** Test helper: every stored row (used ones included). */
  all(): MemoryVerificationTokenRow[];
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
    for (const [hash, row] of rows) if (predicate(row)) rows.delete(hash);
  };

  return {
    issue(input, now) {
      deleteWhere(
        (row) =>
          row.accountId === input.accountId &&
          (row.usedAt === null || row.expiresAt.getTime() <= now.getTime()),
      );
      if (rows.has(input.tokenHash)) {
        return Promise.reject(new Error('duplicate verification token hash'));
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
    async consume(tokenHash, now) {
      const row = rows.get(tokenHash);
      if (!row) return { ok: false, reason: 'not_found' } as const;
      if (row.usedAt !== null)
        return { ok: false, reason: 'used', accountId: row.accountId } as const;
      if (row.expiresAt.getTime() <= now.getTime()) {
        return { ok: false, reason: 'expired', accountId: row.accountId } as const;
      }
      rows.set(tokenHash, { ...row, usedAt: now });
      // Synchronous like the rest of this block (findById of the memory repo resolves a stored value).
      const accountRecord = await accounts.findById(row.accountId);
      if (accountRecord && accountRecord.emailVerifiedAt === null) {
        accounts.setEmailVerifiedAt(row.accountId, now);
      }
      deleteWhere((other) => other.accountId === row.accountId && other.usedAt === null);
      return { ok: true, accountId: row.accountId } as const;
    },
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
  };
}
