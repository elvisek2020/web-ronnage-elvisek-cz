/**
 * In-memory `ModerationRepository` (M4.7, docs/milestones/M4.7.md §4.3) for the zone room tests
 * and `test/fixtures.ts testDeps`. Same semantics as the Drizzle repository for the room-facing
 * operations (the shared contract cases in `test/moderation-repository-cases.ts` run against both).
 *
 * Accounts are implicit: every account id is an existing `player` without sanctions until a test
 * helper says otherwise (`setRole`, `setBannedUntil`, `forgetAccount`), so room tests need no
 * account fixtures. Character name keys for `unblock` come from `setCharacterNameKey`; M4.12
 * characters for `findCharacterAccount` from `addCharacter` (the room fixtures register joined
 * characters there). `ban` keeps `banned_until` (only ever extended) and counts session
 * revocations (`revokedSessions`, the Drizzle repository revokes the `session` rows).
 * "Transactions" are synchronous, so a sanction and its audit row are always written together.
 */
import { randomUUID } from 'node:crypto';
import { ADMIN_TOOLS_LIMITS } from '@ronnage/protocol';
import { characterNameKey } from '@ronnage/shared';
import type { AccountsAdminRepository } from '../accounts-admin/types';
import { PasswordChanges } from '../auth/password-changes';
import type { AccountKind } from '../auth/types';
import { createGuestDoor } from '../guests/door';
import type { GuestDoor } from '../guests/types';
import {
  PERMANENT_BAN_UNTIL,
  type AccountRole,
  type ActiveMute,
  type AuditEntryInput,
  type AuditRecord,
  type BlockInput,
  type BlockRecord,
  type BlockResult,
  type CharacterAccountRecord,
  type JoinModerationProfile,
  type ModerationActor,
  type ModerationRepository,
  type ModerationStatus,
  type NewPlayerReportInput,
  type NewSanctionInput,
  type PlayerReportRecord,
  type SanctionRecord,
  type StaffStatus,
  type UnblockResult,
} from '../moderation/types';

export interface MemoryModerationRepository extends ModerationRepository {
  /** Test helper: the account's role (default `player`). */
  setRole(accountId: string, role: AccountRole): void;
  /** Test helper: `account.banned_until` (default null). */
  setBannedUntil(accountId: string, until: Date | null): void;
  /** Test helper: the account no longer exists (`joinProfile`/`roleOf`/`staffStatusOf` answer null). */
  forgetAccount(accountId: string): void;
  /** Test helper: a character name key owned by an account (`unblock` by a renamed name). */
  setCharacterNameKey(accountId: string, nameKey: string): void;
  /** Test helper (M4.12): a character `findCharacterAccount` finds by its name key. */
  addCharacter(character: {
    readonly id: string;
    readonly name: string;
    readonly accountId: string;
    readonly level?: number;
    readonly classId?: string;
  }): void;
  /** Test helper (M4.12): the character no longer exists (deleted). */
  removeCharacter(characterId: string): void;
  /** Test helper (M4.12): how many times `ban` revoked the account's sessions. */
  revokedSessions(accountId: string): number;
  /** Test helper (M4.12): the stored `banned_until` (also past values), null = none. */
  bannedUntilOf(accountId: string): Date | null;
  /**
   * Test helper (M4.11): the account's character with this name key was deleted, so the name no
   * longer points at the account (`unblock` matches live characters only).
   */
  deleteCharacterNameKey(accountId: string, nameKey: string): void;
  /**
   * Test helper: every later call of `method` rejects with a database-like error until called
   * again with `false` (room tests of DB failures).
   */
  failMethod(method: keyof ModerationRepository, fail?: boolean): void;
  /** Test helper (M4.19): the account belongs to a bot of the server. */
  setBot(accountId: string): void;
  /** Test helper (G1): the account is one of a guest; `player` = he registered. */
  setGuest(accountId: string, kind?: 'guest' | 'player'): void;
  /** Every appended audit row, oldest first. */
  audit(): readonly AuditRecord[];
  /** Every sanction, oldest first. */
  sanctions(): readonly SanctionRecord[];
  /** Every stored report, oldest first. */
  reports(): readonly PlayerReportRecord[];
}

interface StoredBlock extends BlockRecord {
  readonly accountId: string;
  readonly blockedNameKey: string;
}

/** Active = not revoked and (no end, or the end lies after `now`). */
function isActive(sanction: SanctionRecord, now: Date): boolean {
  return (
    sanction.revokedAt === null &&
    (sanction.expiresAt === null || sanction.expiresAt.getTime() > now.getTime())
  );
}

/** `guests` = the door for guests; the default one is open and has no place. `people` = the accounts for the admin menu. */
export function createMemoryModerationRepository(
  guests: GuestDoor = createGuestDoor(),
  people?: AccountsAdminRepository,
): MemoryModerationRepository {
  const roles = new Map<string, AccountRole>();
  const bans = new Map<string, Date | null>();
  const forgotten = new Set<string>();
  /** Accounts that are not one of a player (`setBot`, `setGuest`). */
  const kinds = new Map<string, AccountKind>();
  /** Live character name key -> owning account (only what tests registered; M4.11: never deleted ones). */
  const nameOwners = new Map<string, string>();
  const blocks: StoredBlock[] = [];
  const sanctionRows: SanctionRecord[] = [];
  const auditRows: AuditRecord[] = [];
  const reportRows: PlayerReportRecord[] = [];
  /** M4.11: soft-deleted characters (`deleteCharacterNameKey`). */
  const deletedCharacters = new Set<string>();
  /** M4.12: characters for `findCharacterAccount`, by id. */
  const characters = new Map<
    string,
    { id: string; name: string; accountId: string; level: number; classId: string }
  >();
  /** M4.12: account id -> number of session revocations by `ban`. */
  const sessionRevocations = new Map<string, number>();
  const failing = new Set<keyof ModerationRepository>();
  let nextAuditId = 1;

  /** Rejects like a database outage when a test asked for it. */
  const guard = <T>(method: keyof ModerationRepository, run: () => T): Promise<T> => {
    if (failing.has(method)) {
      return Promise.reject(new Error(`memory moderation repository: ${method} failed (test)`));
    }
    try {
      return Promise.resolve(run());
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  };

  const activeMute = (accountId: string, now: Date): ActiveMute | null => {
    let best: ActiveMute | null = null;
    for (const sanction of sanctionRows) {
      if (sanction.accountId !== accountId || sanction.kind !== 'mute') continue;
      if (!isActive(sanction, now)) continue;
      if (sanction.expiresAt === null) return { until: null };
      if (!best || (best.until !== null && sanction.expiresAt > best.until)) {
        best = { until: sanction.expiresAt };
      }
    }
    return best;
  };

  const statusOf = (accountId: string, now: Date): ModerationStatus => {
    const banned = bans.get(accountId) ?? null;
    return {
      accountId,
      role: roles.get(accountId) ?? 'player',
      bannedUntil: banned !== null && banned.getTime() > now.getTime() ? banned : null,
      mute: activeMute(accountId, now),
    };
  };

  const blocksOf = (accountId: string): BlockRecord[] =>
    blocks
      .filter((b) => b.accountId === accountId)
      .map(({ blockedAccountId, blockedName, createdAt }) => ({
        blockedAccountId,
        blockedName,
        createdAt,
      }));

  const appendAuditRow = (entry: AuditEntryInput, now: Date): AuditRecord => {
    const record: AuditRecord = {
      ...entry,
      params: { ...entry.params },
      id: nextAuditId++,
      createdAt: now,
    };
    auditRows.push(record);
    return record;
  };

  const newSanction = (input: NewSanctionInput, now: Date): SanctionRecord => ({
    id: randomUUID(),
    accountId: input.accountId,
    kind: input.kind,
    reason: input.reason,
    createdAt: now,
    expiresAt: input.expiresAt,
    createdByAccountId: input.by.accountId,
    createdByLabel: input.by.label,
    revokedAt: null,
    revokedByLabel: null,
    version: 1,
  });

  /** Revokes the account's active sanctions of `kind`; returns how many. */
  const revokeActive = (
    accountId: string,
    kind: SanctionRecord['kind'],
    label: string,
    now: Date,
  ): number => {
    let revoked = 0;
    sanctionRows.forEach((sanction, index) => {
      if (sanction.accountId !== accountId || sanction.kind !== kind) return;
      if (!isActive(sanction, now)) return;
      sanctionRows[index] = {
        ...sanction,
        revokedAt: now,
        revokedByLabel: label,
        version: sanction.version + 1,
      };
      revoked++;
    });
    return revoked;
  };

  return {
    passwordChanges: new PasswordChanges(),
    guests,
    ...(people ? { people } : {}),

    setBot(accountId) {
      kinds.set(accountId, 'bot');
    },
    setGuest(accountId, kind = 'guest') {
      kinds.set(accountId, kind);
    },
    joinProfile(accountId, now) {
      return guard('joinProfile', (): JoinModerationProfile | null => {
        if (forgotten.has(accountId)) return null;
        const kind = kinds.get(accountId) ?? 'player';
        guests.note(accountId, kind); // G1
        return { ...statusOf(accountId, now), blocks: blocksOf(accountId), kind };
      });
    },
    statuses(accountIds, now) {
      return guard('statuses', () =>
        accountIds.filter((id) => !forgotten.has(id)).map((id) => statusOf(id, now)),
      );
    },
    roleOf(accountId) {
      return guard('roleOf', () =>
        forgotten.has(accountId) ? null : (roles.get(accountId) ?? 'player'),
      );
    },
    staffStatusOf(accountId, now) {
      return guard('staffStatusOf', (): StaffStatus | null => {
        if (forgotten.has(accountId)) return null;
        const { role, bannedUntil } = statusOf(accountId, now);
        return { role, bannedUntil };
      });
    },
    block(input: BlockInput, max: number, now: Date) {
      return guard('block', (): BlockResult => {
        if (input.accountId === input.blockedAccountId) throw new Error('self-block refused');
        const own = blocks.filter((b) => b.accountId === input.accountId);
        if (own.some((b) => b.blockedAccountId === input.blockedAccountId)) return 'already';
        if (own.length >= max) return 'limit';
        blocks.push({
          accountId: input.accountId,
          blockedAccountId: input.blockedAccountId,
          blockedName: input.blockedName,
          blockedNameKey: input.blockedNameKey,
          createdAt: now,
        });
        return 'ok';
      });
    },
    unblock(accountId: string, nameKey: string) {
      return guard('unblock', (): UnblockResult => {
        const owner = nameOwners.get(nameKey);
        let removed = 0;
        for (let i = blocks.length - 1; i >= 0; i--) {
          const b = blocks[i]!;
          if (b.accountId !== accountId) continue;
          if (b.blockedNameKey === nameKey || b.blockedAccountId === owner) {
            blocks.splice(i, 1);
            removed++;
          }
        }
        return removed > 0 ? 'ok' : 'not_blocked';
      });
    },
    listBlocks(accountId: string) {
      return guard('listBlocks', () => blocksOf(accountId));
    },
    mute(input: NewSanctionInput, audit: AuditEntryInput, now: Date) {
      return guard('mute', (): SanctionRecord => {
        if (input.kind !== 'mute')
          throw new RangeError(`expected a mute sanction, got ${input.kind}`);
        const sanction = newSanction(input, now);
        sanctionRows.push(sanction);
        appendAuditRow(audit, now);
        return sanction;
      });
    },
    unmute(accountId: string, by: ModerationActor, audit: AuditEntryInput, now: Date) {
      return guard('unmute', () => {
        const revoked = revokeActive(accountId, 'mute', by.label, now);
        appendAuditRow(audit, now);
        return revoked;
      });
    },
    findCharacterAccount(nameKey: string, now: Date, accountRef?: string) {
      return guard('findCharacterAccount', (): CharacterAccountRecord | null => {
        const named = [...characters.values()].filter((c) => characterNameKey(c.name) === nameKey);
        // The live owner wins, else the most recently deleted character (as in Drizzle).
        const candidates = named.filter(
          (c) => accountRef === undefined || c.accountId.startsWith(accountRef),
        );
        const found = candidates.find((c) => !deletedCharacters.has(c.id)) ?? candidates.at(-1);
        if (!found || forgotten.has(found.accountId)) return null;
        const status = statusOf(found.accountId, now);
        const others = new Set(
          named
            .map((c) => c.accountId)
            .filter((id) => id !== found.accountId)
            .reverse(),
        );
        return {
          characterId: found.id,
          name: found.name,
          level: found.level,
          classId: found.classId,
          accountId: found.accountId,
          role: status.role,
          bannedUntil: status.bannedUntil,
          mute: status.mute,
          deleted: deletedCharacters.has(found.id),
          otherAccountIds: [...others].slice(0, ADMIN_TOOLS_LIMITS.maxOtherAccounts),
          ...(kinds.get(found.accountId) === 'guest' ? { guest: true } : {}),
        };
      });
    },
    ban(input: NewSanctionInput, audit: AuditEntryInput, now: Date) {
      return guard('ban', (): SanctionRecord => {
        if (input.kind !== 'ban')
          throw new RangeError(`expected a ban sanction, got ${input.kind}`);
        const sanction = newSanction(input, now);
        appendAuditRow(audit, now);
        sanctionRows.push(sanction);
        const until = input.expiresAt ?? PERMANENT_BAN_UNTIL;
        const current = bans.get(input.accountId) ?? null;
        // Only ever extends: a shorter ban never shortens a longer (or permanent) one.
        const base = current !== null && current.getTime() > now.getTime() ? current : now;
        bans.set(input.accountId, new Date(Math.max(base.getTime(), until.getTime())));
        sessionRevocations.set(input.accountId, (sessionRevocations.get(input.accountId) ?? 0) + 1);
        return sanction;
      });
    },
    unban(accountId: string, by: ModerationActor, audit: AuditEntryInput, now: Date) {
      return guard('unban', () => {
        appendAuditRow(audit, now);
        const revoked = revokeActive(accountId, 'ban', by.label, now);
        bans.set(accountId, null);
        return revoked;
      });
    },
    listSanctions(accountId: string, limit?: number) {
      return guard('listSanctions', () => {
        const rows = sanctionRows
          .filter((row) => row.accountId === accountId)
          .map((row, index) => ({ row, index }))
          // Newest first; equal times keep `id` ascending like `ORDER BY created_at DESC, id`.
          .sort(
            (a, b) =>
              b.row.createdAt.getTime() - a.row.createdAt.getTime() ||
              (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0),
          )
          .map(({ row }) => ({ ...row }));
        if (limit === undefined) return rows;
        const bounded = Number.isFinite(limit) ? Math.min(500, Math.max(1, Math.floor(limit))) : 1;
        return rows.slice(0, bounded);
      });
    },
    appendAudit(entry: AuditEntryInput, now: Date) {
      return guard('appendAudit', () => appendAuditRow(entry, now));
    },
    listAnnouncements(limit: number) {
      return guard('listAnnouncements', () => {
        const bounded = Number.isFinite(limit) ? Math.min(50, Math.max(1, Math.floor(limit))) : 1;
        return auditRows
          .filter((row) => row.command === 'announce' && row.applied)
          .sort((a, b) => b.id - a.id)
          .slice(0, bounded)
          .map((row) => ({ ...row, params: { ...row.params } }));
      });
    },
    insertReport(input: NewPlayerReportInput, now: Date) {
      return guard('insertReport', (): PlayerReportRecord => {
        const record: PlayerReportRecord = {
          ...input,
          context: input.context.map((line) => ({ ...line })),
          id: randomUUID(),
          status: 'new',
          createdAt: now,
          resolvedAt: null,
          resolvedBy: null,
          resolutionNote: null,
          version: 1,
        };
        reportRows.push(record);
        return record;
      });
    },
    countReportsSince(reporterAccountId: string, since: Date) {
      return guard(
        'countReportsSince',
        () =>
          reportRows.filter(
            (r) =>
              r.reporterAccountId === reporterAccountId && r.createdAt.getTime() >= since.getTime(),
          ).length,
      );
    },
    deleteResolvedReportsBefore(before: Date) {
      return guard('deleteResolvedReportsBefore', () => {
        let removed = 0;
        for (let i = reportRows.length - 1; i >= 0; i--) {
          const r = reportRows[i]!;
          if (r.status !== 'new' && r.resolvedAt !== null && r.resolvedAt < before) {
            reportRows.splice(i, 1);
            removed++;
          }
        }
        return removed;
      });
    },
    setRole(accountId, role) {
      roles.set(accountId, role);
    },
    setBannedUntil(accountId, until) {
      bans.set(accountId, until);
    },
    forgetAccount(accountId) {
      forgotten.add(accountId);
    },
    setCharacterNameKey(accountId, nameKey) {
      nameOwners.set(nameKey, accountId);
    },
    deleteCharacterNameKey(accountId, nameKey) {
      if (nameOwners.get(nameKey) === accountId) nameOwners.delete(nameKey);
      for (const c of characters.values()) {
        if (c.accountId === accountId && characterNameKey(c.name) === nameKey)
          deletedCharacters.add(c.id);
      }
    },
    addCharacter(character) {
      characters.set(character.id, {
        id: character.id,
        name: character.name,
        accountId: character.accountId,
        level: character.level ?? 1,
        classId: character.classId ?? 'class.test',
      });
      nameOwners.set(characterNameKey(character.name), character.accountId);
    },
    removeCharacter(characterId) {
      characters.delete(characterId);
    },
    revokedSessions: (accountId) => sessionRevocations.get(accountId) ?? 0,
    bannedUntilOf: (accountId) => bans.get(accountId) ?? null,
    failMethod(method, fail = true) {
      if (fail) failing.add(method);
      else failing.delete(method);
    },
    audit: () => auditRows.map((row) => ({ ...row })),
    sanctions: () => sanctionRows.map((row) => ({ ...row })),
    reports: () => reportRows.map((row) => ({ ...row })),
  };
}
