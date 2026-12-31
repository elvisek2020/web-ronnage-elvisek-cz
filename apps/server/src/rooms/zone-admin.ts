/**
 * M4.10 zone room adapter for the in-game admin menu „Správa hry“ (ADR 0037,
 * docs/milestones/M4.10.md §7.4). Keeps `ZoneRoom` and `ZoneSocial` thin, like `ZoneEvents`:
 * `ZoneSocial.onGmCommand` re-checks the role in the DB, decides `admin_only`, writes the audit row
 * BEFORE every effect and answers `gm_result`; this class only
 * - builds the `gm_who` list from the room's live members (`who`), and
 * - announces / cancels maintenance through the P1.2 `MaintenanceRepository` (the same repository
 *   the process-wide `MaintenanceMonitor` reads), then polls the monitor right away so the P1.2
 *   machinery (`ZoneMaintenance`) sends the `server_notice` within a tick.
 * Admin commands never close the zone themselves (the drain at `shutdownAt` stays P1.2's job).
 *
 * M4.12 (docs/milestones/M4.12.md §6.3, ADR 0045): the bug report inbox. ZoneSocial keeps the role
 * check, the audit rows and `gm_result`; this class reads the P1 `BugReportRepository` and maps
 * its rows to the wire (`bugReportSummaryOf` / `bugReportDetailOf`, pure). No e-mail or IP ever
 * leaves (the table stores neither); the account is shown as its first 8 characters.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  ADMIN_LIMITS,
  ADMIN_TOOLS_LIMITS,
  BUG_REPORT_CATEGORIES,
  bugReportReference,
  type GmBugReportCounts,
  type GmBugReportDetail,
  type GmBugReportFilter,
  type GmBugReportMessage,
  type GmBugReportsMessage,
  type GmBugReportStatus,
  type GmBugReportSummary,
  type GmMaintenanceEntry,
  type GmWhoEntry,
  type GmWhoMessage,
  type MaintenanceReason,
} from '@ronnage/protocol';
import { areaAt } from '@ronnage/shared';
import type { EntityId } from '@ronnage/sim';
import type {
  BugReportInboxRecord,
  BugReportRepository,
  BugReportStatus,
} from '../bug-reports/types';
import { type Logger, loggableError } from '../logger';
import type {
  MaintenanceMonitor,
  MaintenanceRepository,
  MaintenanceWindowRecord,
} from '../maintenance/types';
import {
  mutedUntilOf,
  type SocialAdmin,
  type SocialAdminOutcome,
  type SocialState,
} from './zone-social';

/** A live member as the admin menu sees it (the room's `Binding` satisfies it structurally). */
export interface AdminMember {
  readonly record: { readonly name: string; readonly classId: string };
  readonly entity: EntityId | null;
  readonly social: SocialState;
  /** M4.19: a bot of the server. */
  readonly bot?: boolean;
}

/** The narrow room surface `ZoneAdmin` reads. */
export interface ZoneAdminHost {
  /** Spawned, current, non-lingering bindings that are not being kicked (= `ZoneSocialHost.members`). */
  members(): readonly AdminMember[];
  /** Current level of an entity (the sim's progression, `PlayerState.level`). */
  levelOf(entity: EntityId): number;
  /** True while the entity is dead (sim `Dead`). */
  isDead(entity: EntityId): boolean;
  /** Current position of an entity (undefined when it vanished). */
  positionOf(entity: EntityId): { x: number; z: number } | undefined;
}

export interface ZoneAdminDeps {
  readonly zoneId: string;
  readonly content: Pick<ContentBundle, 'zones'>;
  /**
   * The P1.2 maintenance repository (`ZoneRoomDeps.maintenanceRepository`); null = the admin
   * maintenance commands answer `maintenance_disabled`.
   */
  readonly repository: MaintenanceRepository | null;
  /** The process-wide monitor (`ZoneRoomDeps.maintenance`); null = `maintenance_disabled` too. */
  readonly monitor: MaintenanceMonitor | null;
  /**
   * M4.12: the P1 bug report repository (`ZoneRoomDeps.bugReports`); absent or null = the inbox
   * commands answer `bug_reports_disabled`.
   */
  readonly reports?: BugReportRepository | null;
  readonly log: Logger;
  /** Wall clock (epoch ms); the room passes `Date.now`. */
  readonly now: () => number;
}

type ZoneAreas = ContentBundle['zones'][string]['areas'];

/**
 * Sorts the entries by name (case-insensitive, Czech collation, then entity id for a stable order)
 * and keeps at most `max` rows; `total` counts all players. M4.19: bots come last and count in `bots`. Pure.
 */
export function whoMessageOf(
  zoneId: string,
  entries: readonly GmWhoEntry[],
  max: number = ADMIN_LIMITS.maxWhoEntries,
): GmWhoMessage {
  const sorted = [...entries].sort(
    (a, b) =>
      Number(a.bot ?? false) - Number(b.bot ?? false) ||
      a.name.localeCompare(b.name, 'cs', { sensitivity: 'base' }) ||
      a.entityId - b.entityId,
  );
  const players = sorted.slice(0, Math.max(0, max));
  const bots = entries.filter((entry) => entry.bot).length;
  return {
    zoneId,
    total: entries.length - bots,
    truncated: entries.length > players.length,
    players,
    ...(bots > 0 ? { bots } : {}),
  };
}

/** `gm_result` param `minutes` of `maintenance_announce`: the lead time rounded up, at least 1. */
export function leadMinutesOf(inS: number): number {
  return Math.max(1, Math.ceil(inS / 60));
}

/** Characters of the account id shown to staff (never the full id, never the e-mail). */
export const ACCOUNT_REF_LENGTH = 8;

/** The first `ACCOUNT_REF_LENGTH` characters of an account id. */
export function accountRefOf(accountId: string): string {
  return accountId.slice(0, ACCOUNT_REF_LENGTH);
}

/** The first `max` code points of `text`, plus `…` when it was cut. Pure. */
export function previewOf(
  text: string,
  max: number = ADMIN_TOOLS_LIMITS.bugReportPreviewCodePoints,
): string {
  const points = Array.from(text);
  return points.length <= max ? text : `${points.slice(0, max).join('')}…`;
}

/** One P1.2 maintenance window on the wire (M4.12 round 2, `gm_maintenance_history`). Pure. */
export function maintenanceEntryOf(window: MaintenanceWindowRecord): GmMaintenanceEntry {
  return {
    announcedAt: window.announcedAt.getTime(),
    shutdownAt: window.shutdownAt.getTime(),
    reason: window.reason,
    announcedBy: window.announcedBy,
    cancelledAt: window.cancelledAt === null ? null : window.cancelledAt.getTime(),
    cancelledBy: window.cancelledBy,
    completedAt: window.completedAt === null ? null : window.completedAt.getTime(),
  };
}

/** The counts of `countByStatus` on the wire. */
export function bugReportCountsOf(counts: Record<BugReportStatus, number>): GmBugReportCounts {
  return { new: counts.new, seen: counts.seen, resolved: counts.resolved };
}

const KNOWN_CATEGORIES: ReadonlySet<string> = new Set(BUG_REPORT_CATEGORIES);

type WireBase = Omit<GmBugReportSummary, 'preview'>;

function wireBaseOf(record: BugReportInboxRecord): WireBase {
  return {
    id: record.id,
    ref: bugReportReference(record.id),
    createdAt: record.createdAt.getTime(),
    status: record.status,
    category:
      record.category !== null && KNOWN_CATEGORIES.has(record.category) ? record.category : null,
    characterName: record.characterName,
    ...(record.characterDeleted ? { characterDeleted: true } : {}),
    accountRef: accountRefOf(record.accountId),
    zoneId: record.zoneId,
    clientVersion: record.clientVersion,
    errorCount: record.clientErrors.length,
  };
}

/** One inbox row on the wire (M4.12 §6.3). Pure. */
export function bugReportSummaryOf(record: BugReportInboxRecord): GmBugReportSummary {
  return { ...wireBaseOf(record), preview: previewOf(record.description) };
}

/** One report in full on the wire (M4.12 §6.3). Pure. */
export function bugReportDetailOf(record: BugReportInboxRecord): GmBugReportDetail {
  return {
    ...wireBaseOf(record),
    description: record.description,
    serverVersion: record.serverVersion,
    statusChangedAt: record.statusChangedAt === null ? null : record.statusChangedAt.getTime(),
    position:
      record.posX !== null && record.posZ !== null ? { x: record.posX, z: record.posZ } : null,
    viewport:
      record.viewportWidth !== null && record.viewportHeight !== null
        ? { width: record.viewportWidth, height: record.viewportHeight }
        : null,
    userAgent: record.userAgent,
    ...(record.characterLevel === null ? {} : { characterLevel: record.characterLevel }),
    ...(record.characterClass === null ? {} : { characterClass: record.characterClass }),
    ...(record.view === null ? {} : { view: record.view }),
    ...(record.performance === null ? {} : { performance: record.performance }),
    errors: record.clientErrors.map((entry) => ({ ...entry })),
  };
}

export class ZoneAdmin implements SocialAdmin {
  private readonly areas: ZoneAreas;

  constructor(
    private readonly deps: ZoneAdminDeps,
    private readonly host: ZoneAdminHost,
  ) {
    const { zones } = deps.content;
    this.areas = (Object.hasOwn(zones, deps.zoneId) ? zones[deps.zoneId]?.areas : undefined) ?? [];
  }

  /** U1: the level „Uživatelé“ shows of somebody in the world. */
  levelOf(entity: EntityId): number {
    return this.host.levelOf(entity);
  }

  /** `gm_who`: the live members of the zone (sorted, at most `ADMIN_LIMITS.maxWhoEntries`). */
  who(): GmWhoMessage {
    const nowMs = this.deps.now();
    const entries: GmWhoEntry[] = [];
    for (const member of this.host.members()) {
      const entity = member.entity;
      if (entity === null) continue;
      const at = this.host.positionOf(entity);
      entries.push({
        entityId: entity,
        name: member.record.name,
        level: this.host.levelOf(entity),
        classId: member.record.classId,
        areaKey: at ? (areaAt(this.areas, at.x, at.z)?.name_key ?? null) : null,
        role: member.social.role,
        mutedUntil: mutedUntilOf(member.social.mute, nowMs),
        dead: this.host.isDead(entity),
        ...(member.bot ? { bot: true } : {}), // M4.19
      });
    }
    return whoMessageOf(this.deps.zoneId, entries);
  }

  /**
   * Decides the audit result of a maintenance command before anything is written: no repository
   * or monitor → `maintenance_disabled`; announce while a window is open → `maintenance_open {at}`;
   * cancel while none is open → `no_maintenance`. Polls the monitor first (one cheap DB read, the
   * panel is used rarely) so a window the CLI announced a moment ago is not missed.
   */
  async precheck(kind: 'announce' | 'cancel'): Promise<SocialAdminOutcome> {
    const { repository, monitor } = this.deps;
    if (!repository || !monitor) return { ok: false, reason: 'maintenance_disabled' };
    await monitor.pollNow();
    const open = monitor.current();
    if (kind === 'announce' && open !== null) {
      return { ok: false, reason: 'maintenance_open', params: { at: open.shutdownAtMs } };
    }
    if (kind === 'cancel' && open === null) return { ok: false, reason: 'no_maintenance' };
    return { ok: true };
  }

  /**
   * Announces maintenance in `inS` seconds (`announced_by` = `by`, e.g. `gm:Name`). A window that
   * appeared since the precheck → `maintenance_open {at}`; a DB error → `error`. Success polls the
   * monitor (the room's `ZoneMaintenance` broadcasts `server_notice scheduled`).
   */
  async announce(
    inS: number,
    reason: MaintenanceReason | null,
    by: string,
  ): Promise<SocialAdminOutcome> {
    const { repository, monitor, log } = this.deps;
    if (!repository || !monitor) return { ok: false, reason: 'maintenance_disabled' };
    const nowMs = this.deps.now();
    let result;
    try {
      result = await repository.announce(
        { shutdownAt: new Date(nowMs + inS * 1000), reason, announcedBy: by },
        new Date(nowMs),
      );
    } catch (err) {
      log.error({ err: loggableError(err) }, 'admin maintenance announce failed');
      return { ok: false, reason: 'error' };
    }
    if (!result.ok) {
      return {
        ok: false,
        reason: 'maintenance_open',
        params: { at: result.window.shutdownAt.getTime() },
      };
    }
    log.info(
      { id: result.window.id, shutdownAt: result.window.shutdownAt.toISOString(), reason },
      'maintenance announced from the admin menu',
    );
    await monitor.pollNow();
    return { ok: true, params: { minutes: leadMinutesOf(inS) } };
  }

  // --- M4.12 bug report inbox (§6.3) ---------------------------------------------------------

  /** True when the room has a bug report repository (else `bug_reports_disabled`). */
  /** M4.12 round 2: the history needs the P1.2 repository only (not the monitor). */
  maintenanceHistoryEnabled(): boolean {
    return this.deps.repository !== null;
  }

  /**
   * M4.12 round 2 (docs/milestones/M4.12.md §16): the last `limit` maintenance windows (newest
   * first) for the Údržba tab. Rejects on a database error (ZoneSocial audits and answers `error`).
   */
  async maintenanceHistory(limit: number): Promise<GmMaintenanceEntry[]> {
    const repository = this.deps.repository;
    if (!repository) return [];
    return (await repository.list(limit)).map(maintenanceEntryOf);
  }

  bugReportsEnabled(): boolean {
    return (this.deps.reports ?? null) !== null;
  }

  /**
   * One inbox page plus the counts (`gm_bug_reports`). Rejects on a database error (ZoneSocial
   * writes the failure audit row and answers `error`).
   */
  async bugReportsPage(filter: {
    status: GmBugReportFilter;
    before?: string | undefined;
    limit: number;
  }): Promise<GmBugReportsMessage> {
    const reports = this.requireReports();
    const [page, counts] = await Promise.all([
      reports.inbox({
        ...(filter.status === 'all' ? {} : { status: filter.status }),
        ...(filter.before === undefined ? {} : { before: filter.before }),
        limit: filter.limit,
      }),
      reports.countByStatus(),
    ]);
    return {
      status: filter.status,
      before: filter.before ?? null,
      reports: page.rows.map(bugReportSummaryOf),
      hasMore: page.hasMore,
      counts: bugReportCountsOf(counts),
    };
  }

  /** One report (null = unknown id). Rejects on a database error. */
  findBugReport(id: string): Promise<BugReportInboxRecord | null> {
    return this.requireReports().findById(id);
  }

  /** `gm_bug_report` for a report read a moment ago (re-reads the counts). Rejects on DB error. */
  async bugReportMessage(record: BugReportInboxRecord): Promise<GmBugReportMessage> {
    const counts = await this.requireReports().countByStatus();
    return { report: bugReportDetailOf(record), counts: bugReportCountsOf(counts) };
  }

  /**
   * Sets the status of `record` (guarded by its version). A lost race re-reads the row: gone →
   * `bug_report_not_found`; else one retry with the fresh version, still lost → `error`. Success
   * re-reads the row and the counts (`gm_bug_report`). Never rejects (a DB error → `error`).
   */
  async markBugReport(
    record: BugReportInboxRecord,
    status: GmBugReportStatus,
  ): Promise<
    | { readonly ok: true; readonly message: GmBugReportMessage }
    | { readonly ok: false; readonly reason: 'bug_report_not_found' | 'error' }
  > {
    const reports = this.requireReports();
    try {
      const now = () => new Date(this.deps.now());
      let done = await reports.setStatus(record.id, status, record.version, now());
      if (!done) {
        const fresh = await reports.findById(record.id);
        if (fresh === null) return { ok: false, reason: 'bug_report_not_found' };
        done = await reports.setStatus(record.id, status, fresh.version, now());
        if (!done) return { ok: false, reason: 'error' };
      }
      const updated = await reports.findById(record.id);
      if (updated === null) return { ok: false, reason: 'bug_report_not_found' };
      return { ok: true, message: await this.bugReportMessage(updated) };
    } catch (err) {
      this.deps.log.error({ err: loggableError(err) }, 'admin bug report mark failed');
      return { ok: false, reason: 'error' };
    }
  }

  private requireReports(): BugReportRepository {
    const reports = this.deps.reports ?? null;
    if (reports === null) throw new Error('bug report inbox disabled');
    return reports;
  }

  /** Cancels the open window (`cancelled_by` = `by`). None open any more → `no_maintenance`. */
  async cancel(by: string): Promise<SocialAdminOutcome> {
    const { repository, monitor, log } = this.deps;
    if (!repository || !monitor) return { ok: false, reason: 'maintenance_disabled' };
    let window;
    try {
      window = await repository.cancel(by, new Date(this.deps.now()));
    } catch (err) {
      log.error({ err: loggableError(err) }, 'admin maintenance cancel failed');
      return { ok: false, reason: 'error' };
    }
    if (window === null) return { ok: false, reason: 'no_maintenance' };
    log.info({ id: window.id }, 'maintenance cancelled from the admin menu');
    await monitor.pollNow();
    return { ok: true };
  }
}
