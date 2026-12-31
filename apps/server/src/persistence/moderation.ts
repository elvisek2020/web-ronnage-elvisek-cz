/**
 * Drizzle `ModerationAdminRepository` (M4.7, docs/milestones/M4.7.md §4.2, ADR 0024): account
 * roles, blocks, sanctions (mute/ban), player reports and the append-only GM audit. Used by the
 * zone room, the housekeeping job and the operator CLI (`dist/moderation.js`). Semantics are
 * documented per method in moderation/types.ts.
 *
 * Errors propagate unchanged. Drizzle's query errors carry every bound parameter (report context,
 * notes, e-mails), so callers log them only through `loggableError` and the CLI prints
 * `safeErrorMessage`, never the raw message.
 */
import { ADMIN_TOOLS_LIMITS, type ReportCategory } from '@ronnage/protocol';
import { characterNameKey } from '@ronnage/shared';
import { and, asc, count, desc, eq, gt, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { AccountsAdminRepository } from '../accounts-admin/types';
import { PasswordChanges } from '../auth/password-changes';
import { createGuestDoor } from '../guests/door';
import type { GuestDoor } from '../guests/types';
import {
  PERMANENT_BAN_UNTIL,
  type ActiveMute,
  type AuditEntryInput,
  type AuditRecord,
  type BlockRecord,
  type CharacterAccountRecord,
  type ModerationAdminRepository,
  type ModerationStatus,
  type NewSanctionInput,
  type PlayerReportRecord,
  type SanctionKind,
  type SanctionRecord,
} from '../moderation/types';
import { clampListLimit, normalizeReference } from './bug-reports';
import type { Db } from './db';
import { isUuid } from './pg-errors';
import {
  account,
  accountBlock,
  accountSanction,
  character,
  gmAudit,
  playerReport,
  session,
  type AccountSanction,
  type GmAudit,
  type PlayerReport,
} from './schema';

/** Most account ids `statuses` accepts per call (the room chunks its poll). */
export const MODERATION_STATUS_MAX_IDS = 1000;

/** Rows `findReportsByReference` returns at most (two detect an ambiguous prefix). */
const REFERENCE_MATCH_LIMIT = 2;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * A timestamp of a raw SQL expression: drizzle's node-postgres driver returns timestamptz values
 * outside typed columns as strings.
 */
export function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** SQL condition: the sanction row is of `kind` and active at `now`. */
export function activeSanction(kind: SanctionKind, now: Date) {
  return and(
    eq(accountSanction.kind, kind),
    isNull(accountSanction.revokedAt),
    or(isNull(accountSanction.expiresAt), gt(accountSanction.expiresAt, now)),
  );
}

/** `banned_until` only when it lies in the future. */
export function futureBan(bannedUntil: Date | null, now: Date): Date | null {
  return bannedUntil !== null && bannedUntil.getTime() > now.getTime() ? bannedUntil : null;
}

/** The active mute with the latest end (a `null` end = permanent wins). */
export function latestMute(ends: readonly (Date | null)[]): ActiveMute | null {
  if (ends.length === 0) return null;
  let latest = -Infinity;
  for (const end of ends) {
    if (end === null) return { until: null };
    latest = Math.max(latest, end.getTime());
  }
  return { until: new Date(latest) };
}

function toSanction(row: AccountSanction): SanctionRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    kind: row.kind,
    reason: row.reason,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    createdByAccountId: row.createdByAccountId,
    createdByLabel: row.createdByLabel,
    revokedAt: row.revokedAt,
    revokedByLabel: row.revokedByLabel,
    version: row.version,
  };
}

function toAudit(row: GmAudit): AuditRecord {
  return {
    id: row.id,
    createdAt: row.createdAt,
    source: row.source,
    actorAccountId: row.actorAccountId,
    actorLabel: row.actorLabel,
    actorRole: row.actorRole,
    command: row.command,
    targetAccountId: row.targetAccountId,
    targetLabel: row.targetLabel,
    params: { ...row.params },
    result: row.result,
    applied: row.applied,
  };
}

function toReport(row: PlayerReport): PlayerReportRecord {
  return {
    id: row.id,
    reporterAccountId: row.reporterAccountId,
    reporterCharacterId: row.reporterCharacterId,
    targetAccountId: row.targetAccountId,
    targetCharacterId: row.targetCharacterId,
    targetName: row.targetName,
    category: row.category as ReportCategory,
    note: row.note,
    zoneId: row.zoneId,
    context: row.context.map((line) => ({ ...line })),
    status: row.status,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
    resolvedBy: row.resolvedBy,
    resolutionNote: row.resolutionNote,
    version: row.version,
  };
}

/** Appends one audit row with `executor` (a transaction, when it belongs to a change). */
export async function insertAudit(
  executor: Pick<Db, 'insert'>,
  entry: AuditEntryInput,
  now: Date,
): Promise<AuditRecord> {
  const [row] = await executor
    .insert(gmAudit)
    .values({
      createdAt: now,
      source: entry.source,
      actorAccountId: entry.actorAccountId,
      actorLabel: entry.actorLabel,
      actorRole: entry.actorRole,
      command: entry.command,
      targetAccountId: entry.targetAccountId,
      targetLabel: entry.targetLabel,
      params: { ...entry.params },
      result: entry.result,
      applied: entry.applied,
    })
    .returning();
  if (!row) throw new Error('gm_audit insert returned no row');
  return toAudit(row);
}

async function insertSanction(
  tx: Tx,
  input: NewSanctionInput,
  kind: SanctionKind,
  now: Date,
): Promise<SanctionRecord> {
  if (input.kind !== kind) {
    throw new RangeError(`expected a ${kind} sanction, got ${input.kind}`);
  }
  const [row] = await tx
    .insert(accountSanction)
    .values({
      accountId: input.accountId,
      kind,
      reason: input.reason,
      createdAt: now,
      expiresAt: input.expiresAt,
      createdByAccountId: input.by.accountId,
      createdByLabel: input.by.label,
    })
    .returning();
  if (!row) throw new Error('account_sanction insert returned no row');
  return toSanction(row);
}

/** Revokes the account's active sanctions of `kind`; returns how many. */
async function revokeActive(
  tx: Tx,
  accountId: string,
  kind: SanctionKind,
  label: string,
  now: Date,
): Promise<number> {
  const revoked = await tx
    .update(accountSanction)
    .set({ revokedAt: now, revokedByLabel: label, version: sql`${accountSanction.version} + 1` })
    .where(and(eq(accountSanction.accountId, accountId), activeSanction(kind, now)))
    .returning({ id: accountSanction.id });
  return revoked.length;
}

/** `guests` = the door of this process, `people` = the accounts for the admin menu (index.ts); the CLI needs neither and leaves them out. */
export function createModerationRepository(
  db: Db,
  guests: GuestDoor = createGuestDoor(),
  people?: AccountsAdminRepository,
): ModerationAdminRepository {
  async function blocksOf(accountId: string): Promise<BlockRecord[]> {
    const rows = await db
      .select({
        blockedAccountId: accountBlock.blockedAccountId,
        blockedName: accountBlock.blockedName,
        createdAt: accountBlock.createdAt,
      })
      .from(accountBlock)
      .where(eq(accountBlock.accountId, accountId))
      .orderBy(asc(accountBlock.createdAt), asc(accountBlock.blockedAccountId));
    return rows.map((row) => ({ ...row }));
  }

  return {
    passwordChanges: new PasswordChanges(),
    guests,
    ...(people ? { people } : {}),

    async joinProfile(accountId, now) {
      if (!isUuid(accountId)) return null;
      const [row] = await db
        .select({ role: account.role, bannedUntil: account.bannedUntil, kind: account.kind })
        .from(account)
        .where(eq(account.id, accountId))
        .limit(1);
      if (!row) return null;
      const [mutes, blocks] = await Promise.all([
        db
          .select({ expiresAt: accountSanction.expiresAt })
          .from(accountSanction)
          .where(and(eq(accountSanction.accountId, accountId), activeSanction('mute', now))),
        blocksOf(accountId),
      ]);
      guests.note(accountId, row.kind); // G1
      return {
        accountId,
        role: row.role,
        bannedUntil: futureBan(row.bannedUntil, now),
        mute: latestMute(mutes.map((mute) => mute.expiresAt)),
        blocks,
        kind: row.kind,
      };
    },

    async statuses(accountIds, now) {
      const ids = [...new Set(accountIds.filter(isUuid))];
      if (ids.length > MODERATION_STATUS_MAX_IDS) {
        throw new RangeError(
          `statuses accepts at most ${MODERATION_STATUS_MAX_IDS} ids, got ${ids.length}`,
        );
      }
      if (ids.length === 0) return [];
      // One query: the active mutes of each account are aggregated in correlated subqueries.
      const ofAccount = sql`${accountSanction.accountId} = ${account.id} and ${activeSanction('mute', now)}`;
      const rows = await db
        .select({
          id: account.id,
          role: account.role,
          bannedUntil: account.bannedUntil,
          mutePermanent: sql<
            boolean | null
          >`(select bool_or(${accountSanction.expiresAt} is null) from ${accountSanction} where ${ofAccount})`,
          muteUntil: sql<unknown>`(select max(${accountSanction.expiresAt}) from ${accountSanction} where ${ofAccount})`,
        })
        .from(account)
        .where(inArray(account.id, ids));
      return rows.map((row): ModerationStatus => ({
        accountId: row.id,
        role: row.role,
        bannedUntil: futureBan(row.bannedUntil, now),
        mute:
          row.mutePermanent === null
            ? null
            : row.mutePermanent
              ? { until: null }
              : { until: toDate(row.muteUntil) },
      }));
    },

    async roleOf(accountId) {
      if (!isUuid(accountId)) return null;
      const [row] = await db
        .select({ role: account.role })
        .from(account)
        .where(eq(account.id, accountId))
        .limit(1);
      return row?.role ?? null;
    },

    async staffStatusOf(accountId, now) {
      if (!isUuid(accountId)) return null;
      const [row] = await db
        .select({ role: account.role, bannedUntil: account.bannedUntil })
        .from(account)
        .where(eq(account.id, accountId))
        .limit(1);
      return row ? { role: row.role, bannedUntil: futureBan(row.bannedUntil, now) } : null;
    },

    block(input, max, now) {
      return db.transaction(async (tx) => {
        // Locks the owner's account row: concurrent blocks of one account run one after another,
        // so the count below can never be exceeded.
        const [owner] = await tx
          .select({ id: account.id })
          .from(account)
          .where(eq(account.id, input.accountId))
          .for('update');
        if (!owner) throw new Error('block: the blocking account does not exist');
        const [existing] = await tx
          .select({ id: accountBlock.blockedAccountId })
          .from(accountBlock)
          .where(
            and(
              eq(accountBlock.accountId, input.accountId),
              eq(accountBlock.blockedAccountId, input.blockedAccountId),
            ),
          )
          .limit(1);
        if (existing) return 'already';
        const [counted] = await tx
          .select({ n: count() })
          .from(accountBlock)
          .where(eq(accountBlock.accountId, input.accountId));
        if (Number(counted?.n ?? 0) >= max) return 'limit';
        const inserted = await tx
          .insert(accountBlock)
          .values({
            accountId: input.accountId,
            blockedAccountId: input.blockedAccountId,
            blockedName: input.blockedName,
            blockedNameKey: input.blockedNameKey,
            createdAt: now,
          })
          .onConflictDoNothing()
          .returning({ id: accountBlock.blockedAccountId });
        return inserted.length === 1 ? 'ok' : 'already';
      });
    },

    async unblock(accountId, nameKey) {
      if (!isUuid(accountId)) return 'not_blocked';
      // A block matches the stored name key, or the account that owns a LIVE character with this
      // name key (a renamed alt of the blocked account). M4.11: a deleted character's name can be
      // reused by another account, so a deleted character never counts here; otherwise unblocking
      // the new owner would silently lift the block on the account that deleted the name.
      const deleted = await db
        .delete(accountBlock)
        .where(
          and(
            eq(accountBlock.accountId, accountId),
            or(
              eq(accountBlock.blockedNameKey, nameKey),
              inArray(
                accountBlock.blockedAccountId,
                db
                  .select({ accountId: character.accountId })
                  .from(character)
                  .where(and(eq(character.nameKey, nameKey), isNull(character.deletedAt))),
              ),
            ),
          ),
        )
        .returning({ id: accountBlock.blockedAccountId });
      return deleted.length > 0 ? 'ok' : 'not_blocked';
    },

    async listBlocks(accountId) {
      if (!isUuid(accountId)) return [];
      return blocksOf(accountId);
    },

    mute(input, audit, now) {
      return db.transaction(async (tx) => {
        await insertAudit(tx, audit, now);
        return insertSanction(tx, input, 'mute', now);
      });
    },

    unmute(accountId, by, audit, now) {
      return db.transaction(async (tx) => {
        await insertAudit(tx, audit, now);
        return revokeActive(tx, accountId, 'mute', by.label, now);
      });
    },

    appendAudit(entry, now) {
      return insertAudit(db, entry, now);
    },

    async listAnnouncements(limit) {
      const bounded = Number.isFinite(limit) ? Math.min(50, Math.max(1, Math.floor(limit))) : 1;
      const rows = await db
        .select()
        .from(gmAudit)
        .where(and(eq(gmAudit.command, 'announce'), eq(gmAudit.applied, true)))
        .orderBy(desc(gmAudit.id))
        .limit(bounded);
      return rows.map(toAudit);
    },

    async insertReport(input, now) {
      const [row] = await db
        .insert(playerReport)
        .values({
          reporterAccountId: input.reporterAccountId,
          reporterCharacterId: input.reporterCharacterId,
          targetAccountId: input.targetAccountId,
          targetCharacterId: input.targetCharacterId,
          targetName: input.targetName,
          category: input.category,
          note: input.note,
          zoneId: input.zoneId,
          context: input.context.map((line) => ({ ...line })),
          createdAt: now,
        })
        .returning();
      if (!row) throw new Error('player_report insert returned no row');
      return toReport(row);
    },

    async countReportsSince(reporterAccountId, since) {
      if (!isUuid(reporterAccountId)) return 0;
      const [row] = await db
        .select({ n: count() })
        .from(playerReport)
        .where(
          and(
            eq(playerReport.reporterAccountId, reporterAccountId),
            gte(playerReport.createdAt, since),
          ),
        );
      return Number(row?.n ?? 0);
    },

    async deleteResolvedReportsBefore(before) {
      const result = await db
        .delete(playerReport)
        .where(and(ne(playerReport.status, 'new'), lt(playerReport.resolvedAt, before)));
      return result.rowCount ?? 0;
    },

    async findCharacterAccount(nameKey, now, accountRef) {
      // The live owner of the name wins; without one the most recently deleted character still
      // resolves (as in the moderation CLI), so deleting a character never dodges a sanction.
      const [row] = await db
        .select({
          characterId: character.id,
          name: character.name,
          level: character.level,
          classId: character.classId,
          accountId: character.accountId,
          role: account.role,
          kind: account.kind,
          bannedUntil: account.bannedUntil,
          deletedAt: character.deletedAt,
        })
        .from(character)
        .innerJoin(account, eq(account.id, character.accountId))
        .where(
          and(
            eq(character.nameKey, nameKey),
            accountRef === undefined
              ? undefined
              : sql`left(${character.accountId}::text, 8) = ${accountRef}`,
          ),
        )
        .orderBy(
          sql`${character.deletedAt} IS NOT NULL`,
          desc(character.deletedAt),
          desc(character.createdAt),
          asc(character.id),
        )
        .limit(1);
      if (!row) return null;
      const mutes = await db
        .select({ expiresAt: accountSanction.expiresAt })
        .from(accountSanction)
        .where(and(eq(accountSanction.accountId, row.accountId), activeSanction('mute', now)));
      // Whoever else has or had the name: the caller warns that it changed hands (M4.11).
      const others = await db
        .select({ accountId: character.accountId })
        .from(character)
        .where(and(eq(character.nameKey, nameKey), ne(character.accountId, row.accountId)))
        .groupBy(character.accountId)
        .orderBy(desc(sql`max(${character.createdAt})`), asc(character.accountId))
        .limit(ADMIN_TOOLS_LIMITS.maxOtherAccounts);
      const record: CharacterAccountRecord = {
        characterId: row.characterId,
        name: row.name,
        level: row.level,
        classId: row.classId,
        accountId: row.accountId,
        role: row.role,
        bannedUntil: futureBan(row.bannedUntil, now),
        mute: latestMute(mutes.map((mute) => mute.expiresAt)),
        deleted: row.deletedAt !== null,
        otherAccountIds: others.map((other) => other.accountId),
        ...(row.kind === 'guest' ? { guest: true } : {}),
      };
      return record;
    },

    async resolveTarget(ref) {
      if (ref.kind === 'character') {
        // M4.11 (ADR 0042): names repeat after a deletion; the live character first, then the most
        // recently deleted one (sanctions are per account, so they still apply).
        const [row] = await db
          .select({
            id: character.id,
            name: character.name,
            accountId: character.accountId,
            deletedAt: character.deletedAt,
          })
          .from(character)
          .where(eq(character.nameKey, characterNameKey(ref.name)))
          .orderBy(sql`${character.deletedAt} IS NOT NULL`, desc(character.deletedAt))
          .limit(1);
        if (!row) return null;
        const label = row.deletedAt ? `${row.name} (deleted)` : row.name;
        return { accountId: row.accountId, label, characterId: row.id };
      }
      let id: string | undefined;
      if (ref.kind === 'email') {
        // `lower(email)` matches the unique expression index account_email_lower_uq.
        const [row] = await db
          .select({ id: account.id })
          .from(account)
          .where(sql`lower(${account.email}) = ${ref.email.trim().toLowerCase()}`)
          .limit(1);
        id = row?.id;
      } else if (isUuid(ref.accountId)) {
        const [row] = await db
          .select({ id: account.id })
          .from(account)
          .where(eq(account.id, ref.accountId.toLowerCase()))
          .limit(1);
        id = row?.id;
      }
      return id === undefined
        ? null
        : { accountId: id, label: `account:${id.slice(0, 8)}`, characterId: null };
    },

    ban(input, audit, now) {
      return db.transaction(async (tx) => {
        await insertAudit(tx, audit, now);
        const sanction = await insertSanction(tx, input, 'ban', now);
        const until = input.expiresAt ?? PERMANENT_BAN_UNTIL;
        // Only ever extends: a shorter ban never shortens a longer (or permanent) one.
        await tx
          .update(account)
          .set({
            bannedUntil: sql`greatest(coalesce(${account.bannedUntil}, ${now.toISOString()}::timestamptz), ${until.toISOString()}::timestamptz)`,
            version: sql`${account.version} + 1`,
          })
          .where(eq(account.id, input.accountId));
        await tx
          .update(session)
          .set({ revokedAt: now })
          .where(and(eq(session.accountId, input.accountId), isNull(session.revokedAt)));
        return sanction;
      });
    },

    unban(accountId, by, audit, now) {
      return db.transaction(async (tx) => {
        await insertAudit(tx, audit, now);
        const revoked = await revokeActive(tx, accountId, 'ban', by.label, now);
        await tx
          .update(account)
          .set({ bannedUntil: null, version: sql`${account.version} + 1` })
          .where(eq(account.id, accountId));
        return revoked;
      });
    },

    async setRole(accountId, role, audit) {
      if (!isUuid(accountId)) return null;
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select({ role: account.role })
          .from(account)
          .where(eq(account.id, accountId))
          .for('update');
        if (!row) return null;
        await insertAudit(tx, audit, new Date());
        await tx
          .update(account)
          .set({ role, version: sql`${account.version} + 1` })
          .where(eq(account.id, accountId));
        return row.role;
      });
    },

    async listSanctions(accountId, limit) {
      if (!isUuid(accountId)) return [];
      const query = db
        .select()
        .from(accountSanction)
        .where(eq(accountSanction.accountId, accountId))
        .orderBy(desc(accountSanction.createdAt), asc(accountSanction.id));
      const rows = await (limit === undefined ? query : query.limit(clampListLimit(limit)));
      return rows.map(toSanction);
    },

    async listAudit(filter) {
      for (const id of [filter.actorAccountId, filter.targetAccountId]) {
        if (id !== undefined && !isUuid(id)) return [];
      }
      const rows = await db
        .select()
        .from(gmAudit)
        .where(
          and(
            filter.actorAccountId === undefined
              ? undefined
              : eq(gmAudit.actorAccountId, filter.actorAccountId),
            filter.targetAccountId === undefined
              ? undefined
              : eq(gmAudit.targetAccountId, filter.targetAccountId),
          ),
        )
        .orderBy(desc(gmAudit.id))
        .limit(clampListLimit(filter.limit));
      return rows.map(toAudit);
    },

    async listReports(filter) {
      const rows = await db
        .select()
        .from(playerReport)
        .where(filter.status === undefined ? undefined : eq(playerReport.status, filter.status))
        .orderBy(desc(playerReport.createdAt), asc(playerReport.id))
        .limit(clampListLimit(filter.limit));
      return rows.map(toReport);
    },

    async findReportsByReference(reference) {
      const prefix = normalizeReference(reference);
      if (prefix === null) return [];
      const rows = await db
        .select()
        .from(playerReport)
        .where(sql`${playerReport.id}::text like ${prefix + '%'}`)
        .orderBy(desc(playerReport.createdAt), asc(playerReport.id))
        .limit(REFERENCE_MATCH_LIMIT);
      return rows.map(toReport);
    },

    async resolveReport(id, status, note, by, expectedVersion, now) {
      if (!isUuid(id)) return false;
      const updated = await db
        .update(playerReport)
        .set({
          status,
          resolvedAt: now,
          resolvedBy: by,
          resolutionNote: note,
          version: sql`${playerReport.version} + 1`,
        })
        .where(and(eq(playerReport.id, id), eq(playerReport.version, expectedVersion)))
        .returning({ id: playerReport.id });
      return updated.length === 1;
    },
  };
}
