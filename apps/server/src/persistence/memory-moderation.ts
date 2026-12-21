/**
 * In-memory `ModerationRepository` (M4.7, docs/milestones/M4.7.md §4.3) for the zone room tests
 * and `test/fixtures.ts testDeps`. Same semantics as the Drizzle repository for the room-facing
 * operations (the shared contract cases in `test/moderation-repository-cases.ts` run against both).
 *
 * Accounts are implicit: every account id is an existing `player` without sanctions until a test
 * helper says otherwise (`setRole`, `setBannedUntil`, `forgetAccount`), so room tests need no
 * account fixtures. Character name keys for `unblock` come from `setCharacterNameKey`.
 * "Transactions" are synchronous, so a sanction and its audit row are always written together.
 */
import { randomUUID } from 'node:crypto';
import type {
  AccountRole,
  ActiveMute,
  AuditEntryInput,
  AuditRecord,
  BlockInput,
  BlockRecord,
  BlockResult,
  JoinModerationProfile,
  ModerationActor,
  ModerationRepository,
  ModerationStatus,
  NewPlayerReportInput,
  NewSanctionInput,
  PlayerReportRecord,
  SanctionRecord,
  StaffStatus,
  UnblockResult,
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
  /**
   * Test helper: every later call of `method` rejects with a database-like error until called
   * again with `false` (room tests of DB failures).
   */
  failMethod(method: keyof ModerationRepository, fail?: boolean): void;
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

export function createMemoryModerationRepository(): MemoryModerationRepository {
  const roles = new Map<string, AccountRole>();
  const bans = new Map<string, Date | null>();
  const forgotten = new Set<string>();
  /** Character name key -> owning account (only what tests registered). */
  const nameOwners = new Map<string, string>();
  const blocks: StoredBlock[] = [];
  const sanctionRows: SanctionRecord[] = [];
  const auditRows: AuditRecord[] = [];
  const reportRows: PlayerReportRecord[] = [];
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

  return {
    joinProfile(accountId, now) {
      return guard('joinProfile', (): JoinModerationProfile | null =>
        forgotten.has(accountId)
          ? null
          : { ...statusOf(accountId, now), blocks: blocksOf(accountId) },
      );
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
        const sanction: SanctionRecord = {
          id: randomUUID(),
          accountId: input.accountId,
          kind: 'mute',
          reason: input.reason,
          createdAt: now,
          expiresAt: input.expiresAt,
          createdByAccountId: input.by.accountId,
          createdByLabel: input.by.label,
          revokedAt: null,
          revokedByLabel: null,
          version: 1,
        };
        sanctionRows.push(sanction);
        appendAuditRow(audit, now);
        return sanction;
      });
    },
    unmute(accountId: string, by: ModerationActor, audit: AuditEntryInput, now: Date) {
      return guard('unmute', () => {
        let revoked = 0;
        sanctionRows.forEach((sanction, index) => {
          if (sanction.accountId !== accountId || sanction.kind !== 'mute') return;
          if (!isActive(sanction, now)) return;
          sanctionRows[index] = {
            ...sanction,
            revokedAt: now,
            revokedByLabel: by.label,
            version: sanction.version + 1,
          };
          revoked++;
        });
        appendAuditRow(audit, now);
        return revoked;
      });
    },
    appendAudit(entry: AuditEntryInput, now: Date) {
      return guard('appendAudit', () => appendAuditRow(entry, now));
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
    failMethod(method, fail = true) {
      if (fail) failing.add(method);
      else failing.delete(method);
    },
    audit: () => auditRows.map((row) => ({ ...row })),
    sanctions: () => sanctionRows.map((row) => ({ ...row })),
    reports: () => reportRows.map((row) => ({ ...row })),
  };
}
