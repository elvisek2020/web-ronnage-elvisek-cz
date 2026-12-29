/**
 * M4.12 (docs/milestones/M4.12.md §7.4, ADR 0045, ADR 0019): the bug report inbox „Zpětná vazba“
 * of the admin menu. Pure (no DOM): the shape checks of `gm_bug_reports` / `gm_bug_report`
 * (defensive, unknown shapes dropped, arrays capped at the protocol limits), the inbox state and its
 * reducer (page 1 replaces, next pages append without duplicates, a `gm_bug_report` updates the row
 * in place and the counts), the filter labels, the badge and the detail buttons. Every text of a
 * report is untrusted: the panel renders it with `textContent` only.
 */
import {
  ADMIN_TOOLS_LIMITS,
  BUG_REPORT_CATEGORIES,
  BUG_REPORT_LIMITS,
  BugReportViewSchema,
  CLIENT_ERROR_KINDS,
  GM_BUG_REPORT_FILTERS,
  GM_BUG_REPORT_STATUSES,
  type GmBugReportCategory,
  type GmBugReportCounts,
  type GmBugReportDetail,
  type GmBugReportFilter,
  type GmBugReportMessage,
  type GmBugReportStatus,
  type GmBugReportSummary,
  type GmBugReportsMessage,
  type GmClientErrorEntry,
  type GmCommandPayload,
} from '@ronnage/protocol';
import type { WorldGuide } from '@ronnage/content-schema';
import { areaAt } from '@ronnage/shared';
import type { Translate } from '../i18n/translator';
import { dayPhaseOf } from '../render/atmosphere/world-time';
import { zoneGuideOf } from '../world-guide';

/** Rows of one inbox page the panel asks for (≤ `ADMIN_TOOLS_LIMITS.bugReportPageMax`). */
export const ADMIN_BUG_PAGE = 25;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;
const isTextOrNull = (value: unknown, max: number): value is string | null =>
  value === null || isText(value, max);
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);

/** UTF-16 units of a text limited in code points (a code point is at most 2 units). */
const units = (codePoints: number) => codePoints * 2;

function toCounts(value: unknown): GmBugReportCounts | null {
  if (!isRecord(value)) return null;
  const { new: fresh, seen, resolved } = value;
  if (!isCount(fresh) || !isCount(seen) || !isCount(resolved)) return null;
  return { new: fresh, seen, resolved };
}

interface CommonFields {
  id: string;
  ref: string;
  createdAt: number;
  status: GmBugReportStatus;
  category: GmBugReportCategory | null;
  characterName: string | null;
  characterDeleted?: boolean;
  accountRef: string;
  zoneId: string | null;
  clientVersion: string;
  errorCount: number;
}

function toCommon(value: Record<string, unknown>): CommonFields | null {
  const { id, ref, createdAt, status, category, characterName, accountRef, zoneId } = value;
  const { clientVersion, errorCount } = value;
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  if (!isText(ref, 8) || ref.length === 0 || !isTime(createdAt)) return null;
  if (!oneOf(GM_BUG_REPORT_STATUSES, status)) return null;
  if (category !== null && !oneOf(BUG_REPORT_CATEGORIES, category)) return null;
  if (!isTextOrNull(characterName, 64) || !isText(accountRef, 8)) return null;
  if (!isTextOrNull(zoneId, BUG_REPORT_LIMITS.zoneIdMaxLength * 2)) return null;
  if (!isText(clientVersion, BUG_REPORT_LIMITS.clientVersionMaxLength * 2)) return null;
  if (!isCount(errorCount)) return null;
  return {
    id,
    ref,
    createdAt,
    status,
    category,
    characterName,
    ...(value.characterDeleted === true ? { characterDeleted: true } : {}),
    accountRef,
    zoneId,
    clientVersion,
    errorCount,
  };
}

function toSummary(value: unknown): GmBugReportSummary | null {
  if (!isRecord(value)) return null;
  const common = toCommon(value);
  const { preview } = value;
  if (!common || !isText(preview, units(ADMIN_TOOLS_LIMITS.bugReportPreviewCodePoints + 1))) {
    return null;
  }
  return { ...common, preview };
}

/** Shape check of `gm_bug_reports`; malformed rows are dropped, at most one full page is kept. */
export function toGmBugReports(value: unknown): GmBugReportsMessage | null {
  if (!isRecord(value) || !Array.isArray(value.reports)) return null;
  const { status, before, hasMore } = value;
  const counts = toCounts(value.counts);
  if (!oneOf(GM_BUG_REPORT_FILTERS, status) || typeof hasMore !== 'boolean' || !counts) return null;
  if (before !== null && (typeof before !== 'string' || !UUID.test(before))) return null;
  const reports: GmBugReportSummary[] = [];
  for (const raw of value.reports.slice(0, ADMIN_TOOLS_LIMITS.bugReportPageMax)) {
    const row = toSummary(raw);
    if (row) reports.push(row);
  }
  return { status, before, reports, hasMore, counts };
}

function toClientError(value: unknown): GmClientErrorEntry | null {
  if (!isRecord(value)) return null;
  const { atMs, kind, message, source } = value;
  if (!isTime(atMs) || !oneOf(CLIENT_ERROR_KINDS, kind)) return null;
  if (!isText(message, units(BUG_REPORT_LIMITS.clientErrorMessageMaxLength))) return null;
  if (
    source !== undefined &&
    !isText(source, units(BUG_REPORT_LIMITS.clientErrorSourceMaxLength))
  ) {
    return null;
  }
  return source === undefined ? { atMs, kind, message } : { atMs, kind, message, source };
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function toDetail(value: unknown): GmBugReportDetail | null {
  if (!isRecord(value) || !Array.isArray(value.errors)) return null;
  const common = toCommon(value);
  if (!common) return null;
  const { description, serverVersion, statusChangedAt, position, viewport, userAgent } = value;
  const { performance, characterLevel, characterClass } = value;
  if (!isText(description, units(BUG_REPORT_LIMITS.descriptionMaxLength))) return null;
  if (!isText(serverVersion, 64)) return null;
  if (statusChangedAt !== null && !isTime(statusChangedAt)) return null;
  if (!isTextOrNull(userAgent, BUG_REPORT_LIMITS.userAgentMaxLength * 2)) return null;
  let pos: GmBugReportDetail['position'] = null;
  if (position !== null) {
    if (!isRecord(position) || !finite(position.x) || !finite(position.z)) return null;
    pos = { x: position.x, z: position.z };
  }
  let view: GmBugReportDetail['viewport'] = null;
  if (viewport !== null) {
    if (!isRecord(viewport) || !isCount(viewport.width) || !isCount(viewport.height)) return null;
    view = { width: viewport.width, height: viewport.height };
  }
  const errors: GmClientErrorEntry[] = [];
  for (const raw of value.errors.slice(0, BUG_REPORT_LIMITS.maxClientErrors)) {
    const entry = toClientError(raw);
    if (entry) errors.push(entry);
  }
  // Additive and only for reading: broken ones never hide the report.
  const seen = BugReportViewSchema.safeParse(value.view);
  return {
    ...common,
    description,
    serverVersion,
    statusChangedAt,
    position: pos,
    viewport: view,
    userAgent,
    errors,
    ...(isCount(characterLevel) ? { characterLevel } : {}),
    ...(isText(characterClass, 64) && characterClass !== '' ? { characterClass } : {}),
    ...(seen.success ? { view: seen.data } : {}),
    // M4.16: text of „Monitor výkonu“; a broken one never hides the report.
    ...(isText(performance, BUG_REPORT_LIMITS.performanceMaxLength * 2) && performance !== ''
      ? { performance }
      : {}),
  };
}

/** Shape check of `gm_bug_report`; null when the report or the counts are malformed. */
export function toGmBugReport(value: unknown): GmBugReportMessage | null {
  if (!isRecord(value)) return null;
  const report = toDetail(value.report);
  const counts = toCounts(value.counts);
  return report && counts ? { report, counts } : null;
}

// --- inbox state ----------------------------------------------------------------------------

export interface BugInbox {
  /** The filter shown (default `new`). */
  readonly filter: GmBugReportFilter;
  /** Rows of the loaded pages, newest first. */
  readonly reports: readonly GmBugReportSummary[];
  readonly hasMore: boolean;
  /** Latest counts per status; null until the first answer. */
  readonly counts: GmBugReportCounts | null;
  /** The report open in the detail pane. */
  readonly detail: GmBugReportDetail | null;
  /** The id the panel asked to show (the detail pane says „loading“ until it comes). */
  readonly selectedId: string | null;
  /** True after `bug_reports_disabled` (the tab shows the result text instead of the list). */
  readonly disabled: boolean;
  /** True after the first page of the current filter came. */
  readonly loaded: boolean;
}

export const INITIAL_BUG_INBOX: BugInbox = {
  filter: 'new',
  reports: [],
  hasMore: false,
  counts: null,
  detail: null,
  selectedId: null,
  disabled: false,
  loaded: false,
};

/** The request of page 1 of a filter (switching the filter, „Obnovit“, panel open). */
export function firstPageRequest(filter: GmBugReportFilter): GmCommandPayload {
  return { cmd: 'bug_reports_list', status: filter, limit: ADMIN_BUG_PAGE };
}

/** The request of the next page (after the last loaded row), null when there is none. */
export function nextPageRequest(inbox: BugInbox): GmCommandPayload | null {
  const last = inbox.reports.at(-1);
  if (!inbox.hasMore || !last) return null;
  return { cmd: 'bug_reports_list', status: inbox.filter, before: last.id, limit: ADMIN_BUG_PAGE };
}

/** Switches the filter: the list empties until page 1 of the new filter comes. */
export function inboxWithFilter(inbox: BugInbox, filter: GmBugReportFilter): BugInbox {
  return { ...inbox, filter, reports: [], hasMore: false, loaded: false };
}

/**
 * Applies a `gm_bug_reports` page: counts always; rows only when the page belongs to the current
 * filter (a late answer of a previous filter is ignored). Page 1 (`before: null`) replaces the
 * list, a next page appends (rows already listed are skipped) – only when its cursor is the
 * current last row, so a stale „Načíst další“ never mixes pages.
 */
export function inboxAfterPage(inbox: BugInbox, page: GmBugReportsMessage): BugInbox {
  const base: BugInbox = { ...inbox, counts: page.counts, disabled: false };
  if (page.status !== inbox.filter) return base;
  if (page.before === null) {
    return { ...base, reports: page.reports, hasMore: page.hasMore, loaded: true };
  }
  if (inbox.reports.at(-1)?.id !== page.before) return base;
  const known = new Set(inbox.reports.map((row) => row.id));
  return {
    ...base,
    reports: [...inbox.reports, ...page.reports.filter((row) => !known.has(row.id))],
    hasMore: page.hasMore,
    loaded: true,
  };
}

/** The preview of a summary from a full description (same rule as the server). */
export function previewOf(description: string): string {
  const points = [...description];
  const max = ADMIN_TOOLS_LIMITS.bugReportPreviewCodePoints;
  return points.length > max ? `${points.slice(0, max).join('')}…` : description;
}

/**
 * Applies a `gm_bug_report` (show or mark): it becomes the detail, its row in the list is updated in
 * place (a row that no longer matches the filter stays until the next refresh, dimmed:
 * `isRowDimmed`), the counts (and so the badge) follow.
 */
export function inboxAfterReport(inbox: BugInbox, message: GmBugReportMessage): BugInbox {
  const { report } = message;
  const reports = inbox.reports.map((row) =>
    row.id === report.id
      ? {
          id: report.id,
          ref: report.ref,
          createdAt: report.createdAt,
          status: report.status,
          category: report.category,
          characterName: report.characterName,
          ...(report.characterDeleted ? { characterDeleted: true } : {}),
          accountRef: report.accountRef,
          zoneId: report.zoneId,
          clientVersion: report.clientVersion,
          preview: previewOf(report.description),
          errorCount: report.errorCount,
        }
      : row,
  );
  return {
    ...inbox,
    reports,
    counts: message.counts,
    detail: report,
    selectedId: report.id,
    disabled: false,
  };
}

/** `bug_report_show` was sent for `id`. */
export function inboxSelecting(inbox: BugInbox, id: string): BugInbox {
  return { ...inbox, selectedId: id };
}

/** `bug_report_not_found`: the report is gone – drop its row and the detail if it was open. */
export function inboxWithoutReport(inbox: BugInbox, id: string | null): BugInbox {
  if (id === null) return inbox;
  return {
    ...inbox,
    reports: inbox.reports.filter((row) => row.id !== id),
    detail: inbox.detail?.id === id ? null : inbox.detail,
    selectedId: inbox.selectedId === id ? null : inbox.selectedId,
  };
}

/** `bug_reports_disabled`: no repository on this server. */
export function inboxDisabled(inbox: BugInbox): BugInbox {
  return { ...inbox, disabled: true, reports: [], hasMore: false, detail: null, counts: null };
}

/** A listed row whose status no longer matches the filter (after a mark) is dimmed. */
export function isRowDimmed(row: Pick<GmBugReportSummary, 'status'>, filter: GmBugReportFilter) {
  return filter !== 'all' && row.status !== filter;
}

/** Badge number of the tab: `counts.new`, null when unknown or 0 (hidden). */
export function bugBadgeCount(counts: GmBugReportCounts | null): number | null {
  return counts && counts.new > 0 ? counts.new : null;
}

/** Label of a filter chip: with the count of its status, „Všechna“ without a number. */
export function bugFilterLabel(
  filter: GmBugReportFilter,
  counts: GmBugReportCounts | null,
): { labelKey: string; count: number | null } {
  const labelKey = `ui.admin.bugs.filter_${filter}`;
  if (!counts) return { labelKey, count: null };
  // Round 2: „Všechna (n)“ shows the sum too.
  return {
    labelKey,
    count: filter === 'all' ? counts.new + counts.seen + counts.resolved : counts[filter],
  };
}

/** Status buttons of the detail by its current status. */
export function bugDetailActions(status: GmBugReportStatus): GmBugReportStatus[] {
  switch (status) {
    case 'new':
      return ['seen', 'resolved'];
    case 'seen':
      return ['resolved', 'new'];
    case 'resolved':
      return ['new'];
  }
}

export const BUG_MARK_KEYS: Readonly<Record<GmBugReportStatus, string>> = {
  new: 'ui.admin.bugs.mark_new',
  seen: 'ui.admin.bugs.mark_seen',
  resolved: 'ui.admin.bugs.mark_resolved',
};

/** The status chip text of a report. */
export function bugStatusKey(status: GmBugReportStatus): string {
  return `ui.admin.bugs.status_${status}`;
}

/** Category text: `ui.bug_report.category.<id>` or `category_none`. */
export function bugCategoryKey(category: GmBugReportCategory | null): string {
  return category ? `ui.bug_report.category.${category}` : 'ui.bug_report.category_none';
}

/** Where a report was sent from (M4.12 round 1): zone id, area name key and the rounded position. */
export interface BugPlace {
  /** Zone id (`zone.<id>`); the panel shows its `<id>.name` text, the raw id only as a fallback. */
  readonly zoneId: string | null;
  /** `area.<zone>.<id>` of the named area at the position (`areaAt` of the world guide), or null. */
  readonly areaKey: string | null;
  readonly x: number | null;
  readonly z: number | null;
}

/**
 * Zone, named area and position of a report (no raw ids for the GM: the panel translates the zone
 * and area names). The area comes from the baked world guide when it knows the zone; null when the
 * report has neither a zone nor a position.
 */
export function bugPlace(
  report: Pick<GmBugReportDetail, 'zoneId' | 'position'>,
  guide: WorldGuide | null,
): BugPlace | null {
  if (!report.zoneId && !report.position) return null;
  const x = report.position ? Math.round(report.position.x) : null;
  const z = report.position ? Math.round(report.position.z) : null;
  let areaKey: string | null = null;
  if (report.zoneId && report.position) {
    const zone = zoneGuideOf(guide, report.zoneId);
    areaKey = areaAt(zone.areas, report.position.x, report.position.z)?.nameKey ?? null;
  }
  return { zoneId: report.zoneId, areaKey, x, z };
}

/** Total of reports in a filter (`all` = the sum), null while the counts are unknown. */
export function bugFilterTotal(
  filter: GmBugReportFilter,
  counts: GmBugReportCounts | null,
): number | null {
  if (!counts) return null;
  return filter === 'all' ? counts.new + counts.seen + counts.resolved : counts[filter];
}

/** The report id `delta` rows from the selected one (↑/↓ in the list, clamped), null when none. */
export function bugNeighbour(inbox: BugInbox, delta: number): string | null {
  if (inbox.reports.length === 0) return null;
  const index = inbox.reports.findIndex((row) => row.id === inbox.selectedId);
  const next =
    index < 0
      ? delta < 0
        ? inbox.reports.length - 1
        : 0
      : Math.min(inbox.reports.length - 1, Math.max(0, index + delta));
  const id = inbox.reports[next]?.id ?? null;
  return id === inbox.selectedId ? null : id;
}

/**
 * M4.12 round 3: after a report was marked read or resolved, the next report still `new` (below it
 * in the list, else above it) opens on its own, so the inbox is worked through top to bottom. Null
 * when the mark returned it to `new` or no other new report is listed.
 */
export function nextNewAfterMark(inbox: BugInbox, markedId: string): string | null {
  const index = inbox.reports.findIndex((row) => row.id === markedId);
  if (index < 0) return null;
  if (inbox.reports[index]?.status === 'new') return null;
  const isNew = (row: GmBugReportSummary) => row.status === 'new' && row.id !== markedId;
  const below = inbox.reports.slice(index + 1).find(isNew);
  if (below) return below.id;
  const above = [...inbox.reports.slice(0, index)].reverse().find(isNew);
  return above?.id ?? null;
}

/** `0.75` of a day as the hour a player would say (`18:00`). */
export function hourOfDay(timeOfDay: number): string {
  const minutes = Math.round(timeOfDay * 24 * 60) % (24 * 60);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/** What the player saw as rows of the technical details: label and text. Ids without a text stay ids. */
export function bugViewRows(
  view: NonNullable<GmBugReportDetail['view']>,
  t: Translate,
): [label: string, value: string][] {
  const named = (key: string, id: string) => (t(key) === key ? id : t(key));
  const { camera, heading, floorM, tide, touch, windows, target } = view;
  const world = t('ui.admin.bugs.value_world', {
    time: t(`ui.world.time_${dayPhaseOf(view.time)}`),
    hour: hourOfDay(view.time),
    weather: named(`ui.world.weather_${view.weather}`, view.weather),
  });
  const { share, rising } = tide ?? {};
  const rows: [string, string][] = [
    ['field_camera', t('ui.admin.bugs.value_camera', camera)],
    ['field_stand', t('ui.admin.bugs.value_stand', { heading, floor: floorM })],
    [
      'field_world',
      share === undefined
        ? world
        : t('ui.admin.bugs.value_sea', { world, share, rising: rising ? 'yes' : 'no' }),
    ],
    [
      'field_screen',
      t('ui.admin.bugs.value_screen', {
        quality: named(`ui.settings.quality_${view.quality}`, view.quality),
        touch: touch ? 'yes' : 'no',
      }),
    ],
    ['field_windows', windows.join(', ') || t('ui.admin.bugs.windows_none')],
  ];
  if (target !== undefined) rows.push(['field_target', named(`${target}.name`, target)]);
  return rows.map(([label, value]) => [t(`ui.admin.bugs.${label}`), value]);
}
