/**
 * M4.10 helpers of the E2E scenario `admin` (docs/milestones/M4.10.md §11, ADR 0037): fresh
 * identities, the checks of a `gm_who` answer, the `maintenance status|history --json` fields the
 * scenario reads (`announcedBy`, `cancelledBy`) and the `moderation audit --json` expectations.
 * M4.12 (docs/milestones/M4.12.md §8, ADR 0045) adds the checks of `gm_bug_reports`,
 * `gm_bug_report` and `gm_player`, the no-e-mail check, the `moderation sanctions --json` and
 * `reports show --json` readers and the reports CLI command.
 * Pure (no I/O), so `admin.test.ts` covers them; the scenario itself is admin-scenario.ts.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  ADMIN_TOOLS_LIMITS,
  bugReportReference,
  type BugReportRequest,
  type GmBugReportCategory,
  type GmBugReportDetail,
  type GmBugReportFilter,
  type GmBugReportMessage,
  type GmBugReportsMessage,
  type GmBugReportStatus,
  type GmBugReportSummary,
  type GmPlayerMessage,
  type GmToolsRole,
  type GmWhoEntry,
  type GmWhoMessage,
  type GmWhoRole,
} from '@ronnage/protocol';
import { E2E_MODERATION_CMD_ENV, moderationCommand, parseCliJson, splitCommandLine } from './chat';
import type { E2ePlayer } from './config';

const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * Four fresh `.test` identities per run with letters-only names ("Velitel" / "Poutnik" /
 * "Vyhnanec" / "Kastelan" + 8 letters = 15–16 characters, within 3..16 and clear of the reserved
 * names). A becomes gm (then admin), B stays a player, C (M4.12) is the player A bans, D (M4.12)
 * gets the admin role through the CLI and never joins. Password: the shared E2E one.
 */
export function freshAdminPlayers(random: (n: number) => number = randomInt): {
  a: E2ePlayer;
  b: E2ePlayer;
  c: E2ePlayer;
  d: E2ePlayer;
} {
  const suffix = (): string => {
    let out = '';
    for (let i = 0; i < 8; i++) out += NAME_LETTERS[random(NAME_LETTERS.length)];
    return out;
  };
  const tag = randomBytes(6).toString('hex');
  return {
    a: {
      label: 'A',
      email: `e2e-admin-a-${tag}@ronnage.test`,
      characterName: `Velitel${suffix()}`,
      classId: 'class.warden',
    },
    b: {
      label: 'B',
      email: `e2e-admin-b-${tag}@ronnage.test`,
      characterName: `Poutnik${suffix()}`,
      classId: 'class.rune_mage',
    },
    c: {
      label: 'C',
      email: `e2e-admin-c-${tag}@ronnage.test`,
      characterName: `Vyhnanec${suffix()}`,
      classId: 'class.warden',
    },
    d: {
      label: 'D',
      email: `e2e-admin-d-${tag}@ronnage.test`,
      characterName: `Kastelan${suffix()}`,
      classId: 'class.rune_mage',
    },
  };
}

/** One character `gm_who` must list. */
export interface ExpectedWhoEntry {
  name: string;
  entityId: number;
  classId: string;
  role: GmWhoRole;
}

/** Order of `gm_who` rows (M4.10 §3.3: by name, case-insensitive, Czech collation). */
export function whoOrder(a: string, b: string): number {
  return a.toLocaleLowerCase('cs').localeCompare(b.toLocaleLowerCase('cs'), 'cs');
}

/**
 * Problems of a `gm_who` answer (empty = ok): consistent `total` / `truncated`, rows sorted by
 * name, every expected character present with its entity, class, role, a level ≥ 1, no mute,
 * alive and an area key that is null or an `area.*` key. Pure.
 */
export function whoProblems(
  message: GmWhoMessage,
  expected: readonly ExpectedWhoEntry[],
  zoneId?: string,
): string[] {
  const problems: string[] = [];
  if (zoneId !== undefined && message.zoneId !== zoneId) {
    problems.push(`zoneId ${message.zoneId}, expected ${zoneId}`);
  }
  if (message.total < message.players.length) {
    problems.push(`total ${message.total} < ${message.players.length} rows`);
  }
  if (message.truncated !== message.total > message.players.length) {
    problems.push(
      `truncated ${String(message.truncated)} with total ${message.total} and ${message.players.length} rows`,
    );
  }
  for (let i = 1; i < message.players.length; i++) {
    const previous = message.players[i - 1] as GmWhoEntry;
    const current = message.players[i] as GmWhoEntry;
    if (whoOrder(previous.name, current.name) > 0) {
      problems.push(`rows not sorted by name: ${previous.name} before ${current.name}`);
      break;
    }
  }
  for (const want of expected) {
    const row = message.players.find((entry) => entry.name === want.name);
    if (!row) {
      if (!message.truncated) problems.push(`${want.name} missing`);
      continue;
    }
    if (row.entityId !== want.entityId) {
      problems.push(`${want.name}: entityId ${row.entityId}, expected ${want.entityId}`);
    }
    if (row.classId !== want.classId) {
      problems.push(`${want.name}: classId ${row.classId}, expected ${want.classId}`);
    }
    if (row.role !== want.role)
      problems.push(`${want.name}: role ${row.role}, expected ${want.role}`);
    if (!Number.isInteger(row.level) || row.level < 1) {
      problems.push(`${want.name}: level ${row.level}`);
    }
    if (row.mutedUntil !== null) {
      problems.push(`${want.name}: mutedUntil ${String(row.mutedUntil)}, expected null`);
    }
    if (row.dead) problems.push(`${want.name}: dead`);
    if (row.areaKey !== null && !/^area\.[a-z0-9_]+\.[a-z0-9_]+$/.test(row.areaKey)) {
      problems.push(`${want.name}: areaKey ${row.areaKey}`);
    }
  }
  return problems;
}

/** The fields of a maintenance window the scenario reads from the CLI's `--json`. */
export interface CliWindowBy {
  id: string;
  /** Epoch ms. */
  shutdownAt: number;
  reason: string | null;
  announcedBy: string | null;
  cancelledBy: string | null;
}

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const strOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function windowBy(row: Row): CliWindowBy {
  const shutdownAt =
    typeof row.shutdownAt === 'number' ? row.shutdownAt : Date.parse(String(row.shutdownAt));
  if (typeof row.id !== 'string' || !Number.isFinite(shutdownAt)) {
    throw new Error('maintenance --json: a window without id or shutdownAt');
  }
  return {
    id: row.id,
    shutdownAt,
    reason: strOrNull(row.reason),
    announcedBy: strOrNull(row.announcedBy),
    cancelledBy: strOrNull(row.cancelledBy),
  };
}

/** `maintenance status --json` → the open window (with `announcedBy`) or null. */
export function parseStatusBy(stdout: string): CliWindowBy | null {
  const lines = stdout.split(/\r?\n/).map((line) => line.trim());
  if (lines.includes('null') && !lines.some((line) => line.startsWith('{'))) return null;
  const document = parseCliJson(stdout);
  if (!isRow(document)) throw new Error('maintenance status --json: expected null or an object');
  return windowBy(document);
}

/** `maintenance history --json` → the windows, newest first. */
export function parseHistoryBy(stdout: string): CliWindowBy[] {
  const document = parseCliJson(stdout);
  if (!Array.isArray(document)) throw new Error('maintenance history --json: expected a list');
  return document.filter(isRow).map(windowBy);
}

/** One in-game GM command the audit must list (`source: game`). */
export interface ExpectedAuditRow {
  command: string;
  result: string;
}

/** One CLI role change the audit must list (`moderation role <target> <role>`). */
export interface ExpectedRoleChange {
  /** Character name (the CLI target label). */
  target: string;
  role: string;
}

/** Expectations of the `moderation audit --json` check of the scenario. */
export interface AdminAuditExpectation {
  /** `gm:<name>` of the staff member. */
  gmLabel: string;
  /** In-game commands with their audit result (each must appear at least once). */
  game: readonly ExpectedAuditRow[];
  /** `gm:<name>` of players whose (refused or never sent) commands must NOT be audited. */
  playerLabels: readonly string[];
  /** CLI role changes that must be listed. */
  roleChanges: readonly ExpectedRoleChange[];
}

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** Problems of the audit rows (empty = every expected row is there, nothing unexpected). Pure. */
export function adminAuditProblems(
  rows: readonly Row[],
  expected: AdminAuditExpectation,
): string[] {
  const problems: string[] = [];
  for (const want of expected.game) {
    const found = rows.some(
      (row) =>
        str(row.source) === 'game' &&
        str(row.actorLabel) === expected.gmLabel &&
        str(row.command) === want.command &&
        str(row.result) === want.result,
    );
    if (!found)
      problems.push(`missing game ${want.command} → ${want.result} by ${expected.gmLabel}`);
  }
  for (const playerLabel of expected.playerLabels) {
    const byPlayer = rows.filter((row) => str(row.actorLabel) === playerLabel);
    if (byPlayer.length > 0) {
      problems.push(
        `${byPlayer.length} audit row(s) by the player ${playerLabel} (refusals are not audited)`,
      );
    }
  }
  for (const change of expected.roleChanges) {
    const found = rows.some((row) => {
      if (str(row.source) !== 'cli' || !(str(row.command) ?? '').includes('role')) return false;
      if (str(row.targetLabel) !== change.target) return false;
      const params = isRow(row.params) ? row.params : {};
      return params.role === undefined || params.role === change.role;
    });
    if (!found) problems.push(`missing cli role ${change.role} of ${change.target}`);
  }
  return problems;
}

// --- M4.15: staff test mode („Super režim“) --------------------------------------------------------

/** Speed (m/s) between two samples of the own position. Pure. */
export function measuredSpeed(
  from: { x: number; z: number; atMs: number },
  to: { x: number; z: number; atMs: number },
): number {
  const seconds = (to.atMs - from.atMs) / 1000;
  return seconds > 0 ? Math.hypot(to.x - from.x, to.z - from.z) / seconds : 0;
}

/**
 * Checks the `super_mode` audit rows of `gmLabel` (newest first, as the CLI prints them) against the
 * expected `params` in chronological order; every row must be applied. Empty = as expected.
 */
export function superAuditProblems(
  rows: readonly Row[],
  gmLabel: string,
  expected: readonly Readonly<Record<string, unknown>>[],
): string[] {
  const own = rows
    .filter((row) => str(row.actorLabel) === gmLabel && str(row.command) === 'super_mode')
    .reverse();
  const problems: string[] = [];
  if (own.length !== expected.length) {
    problems.push(`${own.length} super_mode audit row(s), expected ${expected.length}`);
  }
  expected.forEach((want, i) => {
    const row = own[i];
    if (!row) return;
    const params = isRow(row.params) ? row.params : {};
    for (const [key, value] of Object.entries(want)) {
      if (params[key] !== value) {
        problems.push(
          `super_mode row ${i + 1}: ${key} ${String(params[key])}, expected ${String(value)}`,
        );
      }
    }
    if (row.applied !== true || str(row.result) !== 'ok') {
      problems.push(`super_mode row ${i + 1}: result ${String(row.result)}, not applied`);
    }
  });
  return problems;
}

// --- M4.12: bug report inbox, player lookup, in-game ban ---------------------------------------

/** Env: the bug report CLI (`reports`); default derived from RONNAGE_E2E_MODERATION_CMD. */
export const E2E_REPORTS_CMD_ENV = 'RONNAGE_E2E_REPORTS_CMD';
/** Dev default of the bug report CLI (the server package script through pnpm). */
export const DEFAULT_REPORTS_CMD = 'npx --yes pnpm@12.30.1 --filter @ronnage/server reports';

/**
 * The bug report CLI as argv: RONNAGE_E2E_REPORTS_CMD, else the moderation command with its last
 * word `moderation` → `reports` or `…/moderation.js` → `…/reports.js` (so the compose setting
 * `docker compose exec -T server node dist/moderation.js` needs no second variable), else the dev
 * default. Pure (reads only `env`).
 */
export function reportsCommand(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env[E2E_REPORTS_CMD_ENV]?.trim();
  if (raw !== undefined && raw !== '') {
    const argv = splitCommandLine(raw);
    if (argv.length === 0) throw new Error(`${E2E_REPORTS_CMD_ENV} is empty`);
    return argv;
  }
  const moderation = env[E2E_MODERATION_CMD_ENV]?.trim();
  if (moderation !== undefined && moderation !== '') {
    const argv = moderationCommand(env);
    const last = argv[argv.length - 1] ?? '';
    if (last === 'moderation') return [...argv.slice(0, -1), 'reports'];
    if (/(^|\/)moderation\.[cm]?[jt]s$/.test(last)) {
      return [...argv.slice(0, -1), last.replace(/moderation(\.[cm]?[jt]s)$/, 'reports$1')];
    }
  }
  return splitCommandLine(DEFAULT_REPORTS_CMD);
}

/** Client version of the scenario's bug report (CalVer shape, marks the row as E2E). */
export const ADMIN_E2E_CLIENT_VERSION = '00000000.0000-e2e-admin';

/**
 * B's bug report (M4.12 §8 step 1): category `graphics`, one client error whose message holds an
 * e-mail-like string the server must redact, a position and a viewport; `tag` makes the
 * description unique to this run.
 */
export function adminBugReport(
  characterId: string | null,
  zoneId: string | null,
  nowMs: number,
  tag: string,
): BugReportRequest {
  return {
    description: `E2E admin ${tag}: hradba u tržiště problikává při otáčení kamery (automatický test).`,
    category: 'graphics',
    context: {
      clientVersion: ADMIN_E2E_CLIENT_VERSION,
      characterId,
      zoneId,
      position: { x: 101.5, z: 88.25 },
      viewport: { width: 1920, height: 1080 },
      errors: [
        {
          atMs: nowMs - 1_000,
          kind: 'error',
          message: `TypeError: e2e admin fake error for hrac.${tag}@ronnage.test`,
          source: '/assets/index-e2e.js:1:42',
        },
      ],
    },
  };
}

/**
 * Problems of anything that may reach a staff member (M4.12 §3: never an e-mail): `@` anywhere in
 * its JSON. The scenario's own report carries an e-mail-like string in its client error, so this
 * also proves the server's redaction. Pure.
 */
export function noEmailProblems(label: string, value: unknown): string[] {
  const json = JSON.stringify(value) ?? '';
  const at = json.indexOf('@');
  return at < 0 ? [] : [`${label}: contains "@" (…${json.slice(Math.max(0, at - 20), at + 20)}…)`];
}

/** What the scenario knows about its own report. */
export interface ExpectedBugReport {
  id: string;
  characterName: string;
  category: GmBugReportCategory;
  errorCount: number;
  clientVersion: string;
  status: GmBugReportStatus;
  /** Text the description must contain (the run tag). */
  descriptionIncludes: string;
}

const isCount = (value: unknown): boolean =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;
const codePoints = (text: string): number => [...text].length;

function countsProblems(label: string, counts: GmBugReportsMessage['counts']): string[] {
  const problems: string[] = [];
  for (const key of ['new', 'seen', 'resolved'] as const) {
    if (!isCount(counts[key])) problems.push(`${label}: counts.${key} ${String(counts[key])}`);
  }
  return problems;
}

function summaryProblems(
  label: string,
  row: GmBugReportSummary | GmBugReportDetail,
  want: ExpectedBugReport,
): string[] {
  const problems: string[] = [];
  const at = `${label} ${want.id.slice(0, 8)}`;
  if (row.ref !== bugReportReference(want.id)) problems.push(`${at}: ref ${row.ref}`);
  if (row.status !== want.status)
    problems.push(`${at}: status ${row.status}, expected ${want.status}`);
  if (row.category !== want.category) {
    problems.push(`${at}: category ${String(row.category)}, expected ${want.category}`);
  }
  if (row.characterName !== want.characterName) {
    problems.push(
      `${at}: characterName ${String(row.characterName)}, expected ${want.characterName}`,
    );
  }
  if (!/^[0-9a-f]{8}$/.test(row.accountRef)) problems.push(`${at}: accountRef ${row.accountRef}`);
  if (row.clientVersion !== want.clientVersion) {
    problems.push(`${at}: clientVersion ${row.clientVersion}, expected ${want.clientVersion}`);
  }
  if (row.errorCount !== want.errorCount) {
    problems.push(`${at}: errorCount ${row.errorCount}, expected ${want.errorCount}`);
  }
  if (!Number.isFinite(row.createdAt) || row.createdAt <= 0) {
    problems.push(`${at}: createdAt ${row.createdAt}`);
  }
  return problems;
}

/**
 * Problems of a `gm_bug_reports` page (empty = ok): echo of filter and cursor, at most `limit`
 * rows, newest first, every row matching the filter with a valid ref and preview, counts as
 * non-negative integers (`counts[want.status] ≥ 1`), the expected report present with its fields,
 * no `@` anywhere. Pure.
 */
export function bugReportsProblems(
  page: GmBugReportsMessage,
  request: { status: GmBugReportFilter; before?: string; limit: number },
  want: ExpectedBugReport,
): string[] {
  const problems: string[] = [];
  if (page.status !== request.status)
    problems.push(`status ${page.status}, expected ${request.status}`);
  if (page.before !== (request.before ?? null)) {
    problems.push(`before ${String(page.before)}, expected ${String(request.before ?? null)}`);
  }
  if (page.reports.length > request.limit) {
    problems.push(`${page.reports.length} rows, limit ${request.limit}`);
  }
  problems.push(...countsProblems('gm_bug_reports', page.counts));
  if (isCount(page.counts[want.status]) && page.counts[want.status] < 1) {
    problems.push(`counts.${want.status} ${page.counts[want.status]}, expected ≥ 1`);
  }
  for (let i = 0; i < page.reports.length; i++) {
    const row = page.reports[i] as GmBugReportSummary;
    const previous = page.reports[i - 1];
    if (
      previous !== undefined &&
      (row.createdAt > previous.createdAt ||
        (row.createdAt === previous.createdAt && row.id > previous.id))
    ) {
      problems.push(`rows not newest first: ${previous.ref} before ${row.ref}`);
    }
    if (request.status !== 'all' && row.status !== request.status) {
      problems.push(`row ${row.ref}: status ${row.status} under filter ${request.status}`);
    }
    if (row.ref !== bugReportReference(row.id)) problems.push(`row ${row.id}: ref ${row.ref}`);
    if (codePoints(row.preview) > ADMIN_TOOLS_LIMITS.bugReportPreviewCodePoints + 1) {
      problems.push(`row ${row.ref}: preview of ${codePoints(row.preview)} code points`);
    }
  }
  const own = page.reports.find((row) => row.id === want.id);
  if (!own) problems.push(`report ${want.id.slice(0, 8)} missing`);
  else {
    problems.push(...summaryProblems('row', own, want));
    if (!own.preview.includes(want.descriptionIncludes)) {
      problems.push(`row ${own.ref}: preview without "${want.descriptionIncludes}"`);
    }
  }
  problems.push(...noEmailProblems('gm_bug_reports', page));
  return problems;
}

/** Extra expectations of a `gm_bug_report` detail (what the scenario sent). */
export interface ExpectedBugReportDetail extends ExpectedBugReport {
  position: { x: number; z: number };
  viewport: { width: number; height: number };
  zoneId: string | null;
}

/**
 * Problems of a `gm_bug_report` (empty = ok): the report's summary fields, the full description,
 * server version, position, viewport, a non-empty user agent, the captured errors (count, kinds,
 * redacted e-mail), `statusChangedAt` set once the status left `new`, counts, no `@`. Pure.
 */
export function bugReportDetailProblems(
  message: GmBugReportMessage,
  want: ExpectedBugReportDetail,
): string[] {
  const report = message.report;
  const problems = summaryProblems('detail', report, want);
  if (report.id !== want.id) problems.push(`detail: id ${report.id}, expected ${want.id}`);
  if (!report.description.includes(want.descriptionIncludes)) {
    problems.push(`detail: description without "${want.descriptionIncludes}"`);
  }
  if (report.serverVersion.trim() === '') problems.push('detail: empty serverVersion');
  if (report.zoneId !== want.zoneId) {
    problems.push(`detail: zoneId ${String(report.zoneId)}, expected ${String(want.zoneId)}`);
  }
  if (
    !report.position ||
    Math.abs(report.position.x - want.position.x) > 0.01 ||
    Math.abs(report.position.z - want.position.z) > 0.01
  ) {
    problems.push(`detail: position ${JSON.stringify(report.position)}`);
  }
  if (
    report.viewport?.width !== want.viewport.width ||
    report.viewport.height !== want.viewport.height
  ) {
    problems.push(`detail: viewport ${JSON.stringify(report.viewport)}`);
  }
  if (typeof report.userAgent !== 'string' || report.userAgent.trim() === '') {
    problems.push(`detail: userAgent ${JSON.stringify(report.userAgent)}`);
  }
  if (report.errors.length !== want.errorCount) {
    problems.push(`detail: ${report.errors.length} errors, expected ${want.errorCount}`);
  }
  for (const entry of report.errors) {
    if (entry.message.includes('@') || !entry.message.includes('[email]')) {
      problems.push(`detail: error message not redacted: ${entry.message.slice(0, 80)}`);
    }
  }
  if (want.status === 'new' ? false : report.statusChangedAt === null) {
    problems.push(`detail: statusChangedAt null after the change to ${want.status}`);
  }
  problems.push(...countsProblems('gm_bug_report', message.counts));
  problems.push(...noEmailProblems('gm_bug_report', message));
  return problems;
}

/** Expected state of a looked-up account: none, a ban/mute with an end, or one without end. */
export type ExpectedSanctionState = 'none' | 'until' | 'permanent';

/** What the scenario expects of a `gm_player` answer. */
export interface ExpectedPlayer {
  name: string;
  classId: string;
  role: GmToolsRole;
  online: boolean;
  own: boolean;
  banned: ExpectedSanctionState;
  muted: ExpectedSanctionState;
  /** Number of sanctions in the history (newest first). */
  sanctions: number;
  /** Kinds of the history, newest first (optional). */
  sanctionKinds?: readonly ('mute' | 'ban')[];
  /** `by` every sanction must carry (e.g. `gm:<A>`; optional). */
  by?: string;
}

function stateProblems(
  field: string,
  value: number | null,
  want: ExpectedSanctionState,
  nowMs: number,
): string[] {
  if (want === 'none') return value === null ? [] : [`${field} ${String(value)}, expected null`];
  if (want === 'permanent') return value === 0 ? [] : [`${field} ${String(value)}, expected 0`];
  return typeof value === 'number' && value > nowMs
    ? []
    : [`${field} ${String(value)}, expected a time after ${new Date(nowMs).toISOString()}`];
}

/**
 * Problems of a `gm_player` (empty = ok): name, class, level ≥ 1, an 8-character account
 * reference, role, online, own, ban and mute state, the sanction history (count, ≤ 10, newest
 * first, kinds, `by`), no `@`. Pure.
 */
export function playerProblems(
  message: GmPlayerMessage,
  want: ExpectedPlayer,
  nowMs: number,
): string[] {
  const problems: string[] = [];
  if (message.name !== want.name) problems.push(`name ${message.name}, expected ${want.name}`);
  if (message.classId !== want.classId) {
    problems.push(`classId ${message.classId}, expected ${want.classId}`);
  }
  if (!Number.isInteger(message.level) || message.level < 1)
    problems.push(`level ${message.level}`);
  if (!/^[0-9a-f]{8}$/.test(message.accountRef)) problems.push(`accountRef ${message.accountRef}`);
  if (message.role !== want.role) problems.push(`role ${message.role}, expected ${want.role}`);
  if (message.online !== want.online) {
    problems.push(`online ${String(message.online)}, expected ${String(want.online)}`);
  }
  if (message.own !== want.own)
    problems.push(`own ${String(message.own)}, expected ${String(want.own)}`);
  problems.push(...stateProblems('bannedUntil', message.bannedUntil, want.banned, nowMs));
  problems.push(...stateProblems('mutedUntil', message.mutedUntil, want.muted, nowMs));
  if (message.sanctions.length > ADMIN_TOOLS_LIMITS.maxSanctionEntries) {
    problems.push(
      `${message.sanctions.length} sanctions > ${ADMIN_TOOLS_LIMITS.maxSanctionEntries}`,
    );
  }
  if (message.sanctions.length !== want.sanctions) {
    problems.push(`${message.sanctions.length} sanction(s), expected ${want.sanctions}`);
  }
  for (let i = 1; i < message.sanctions.length; i++) {
    const previous = message.sanctions[i - 1];
    const current = message.sanctions[i];
    if (previous && current && current.createdAt > previous.createdAt) {
      problems.push('sanctions not newest first');
      break;
    }
  }
  if (want.sanctionKinds) {
    const kinds = message.sanctions.map((entry) => entry.kind);
    if (kinds.join(',') !== want.sanctionKinds.join(',')) {
      problems.push(
        `sanction kinds ${kinds.join(',') || '-'}, expected ${want.sanctionKinds.join(',')}`,
      );
    }
  }
  if (want.by !== undefined) {
    for (const entry of message.sanctions) {
      if (entry.by !== want.by)
        problems.push(`sanction ${entry.kind} by ${entry.by}, expected ${want.by}`);
    }
  }
  problems.push(...noEmailProblems('gm_player', message));
  return problems;
}

/** One sanction of `moderation sanctions <target> --json` (the fields the scenario reads). */
export interface CliSanction {
  kind: string;
  createdByLabel: string | null;
  reason: string | null;
  /** Epoch ms; null = without end. */
  expiresAt: number | null;
  /** Epoch ms; null = not revoked. */
  revokedAt: number | null;
}

/** `moderation sanctions --json` → the current ban end (null / epoch ms) and the history. */
export interface CliSanctions {
  role: string | null;
  bannedUntil: number | null;
  sanctions: CliSanction[];
}

const timeOrNull = (value: unknown): number | null => {
  const ms =
    typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

/** Parses `moderation sanctions <target> --json` (pnpm header lines skipped). */
export function parseSanctions(stdout: string): CliSanctions {
  const document = parseCliJson(stdout);
  if (!isRow(document) || !Array.isArray(document.sanctions)) {
    throw new Error('moderation sanctions --json: expected an object with sanctions');
  }
  const status = isRow(document.status) ? document.status : null;
  return {
    role: status ? strOrNull(status.role) : null,
    bannedUntil: status ? timeOrNull(status.bannedUntil) : null,
    sanctions: document.sanctions.filter(isRow).map((row) => ({
      kind: String(row.kind),
      createdByLabel: strOrNull(row.createdByLabel),
      reason: strOrNull(row.reason),
      expiresAt: timeOrNull(row.expiresAt),
      revokedAt: timeOrNull(row.revokedAt),
    })),
  };
}

/**
 * Problems of the CLI view after the in-game ban (empty = ok): `bannedUntil` in the future and an
 * active (not revoked) ban by `by` with the reason, ending about `days` days after `atMs`. Pure.
 */
export function cliBanProblems(
  view: CliSanctions,
  want: { by: string; reason: string; days: number; atMs: number },
  toleranceMs = 120_000,
): string[] {
  const problems: string[] = [];
  const expectedEnd = want.atMs + want.days * 86_400_000;
  if (view.bannedUntil === null || view.bannedUntil <= want.atMs) {
    problems.push(
      `status.bannedUntil ${String(view.bannedUntil)}, expected about ${new Date(expectedEnd).toISOString()}`,
    );
  }
  const ban = view.sanctions.find(
    (entry) => entry.kind === 'ban' && entry.revokedAt === null && entry.createdByLabel === want.by,
  );
  if (!ban) {
    problems.push(
      `no active ban by ${want.by} (${view.sanctions.map((s) => `${s.kind}/${String(s.createdByLabel)}`).join(', ') || 'no sanctions'})`,
    );
    return problems;
  }
  if (ban.reason !== want.reason)
    problems.push(`ban reason ${String(ban.reason)}, expected ${want.reason}`);
  if (ban.expiresAt === null || Math.abs(ban.expiresAt - expectedEnd) > toleranceMs) {
    problems.push(
      `ban ends ${ban.expiresAt === null ? 'never' : new Date(ban.expiresAt).toISOString()}, expected about ${new Date(expectedEnd).toISOString()}`,
    );
  }
  return problems;
}

/** `reports show <ref> --json` → the stored status of the report. */
export function parseReportStatus(stdout: string): { id: string; status: string } {
  const document = parseCliJson(stdout);
  if (!isRow(document) || typeof document.id !== 'string' || typeof document.status !== 'string') {
    throw new Error('reports show --json: expected an object with id and status');
  }
  return { id: document.id, status: document.status };
}
