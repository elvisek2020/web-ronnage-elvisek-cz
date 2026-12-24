/**
 * M4.10 scenario `admin` (docs/milestones/M4.10.md §11, ADR 0037), extended by M4.12
 * (docs/milestones/M4.12.md §8, ADR 0045): the GM commands behind the in-game admin menu „Správa
 * hry“ against the running stack. Four fresh verified accounts (mail sink): A (warden) becomes
 * `gm` through the moderation CLI before joining, B (rune mage) and C (warden, the one A bans)
 * stay players, D (rune mage) gets the `admin` role through the CLI and never joins.
 *
 * 1. B `who` → `forbidden` (no `gm_who`, not audited).
 * 2. A `who` → `gm_who` (before `gm_result ok {count}`) lists A (gm), B and C (player) with
 *    entity, class, level, area, no mute, alive; sorted by name. The atlas of staff (ADR 0062): B
 *    `map_watch` → `forbidden`; A gets `gm_map` with B and C but not itself, again after 2 s, none
 *    after `on: false`.
 * 3. A `give` B two healing draughts → `ok`, B gets `inventory_delta gm_grant`.
 * 4. A (gm) `maintenance_announce` → `admin_only`, no window, no notice.
 * 5. (M4.12) B sends a bug report over HTTP; B `bug_reports_list` → `forbidden`, no page.
 * 6. (M4.12) A `bug_reports_list {new, 10}` → `gm_bug_reports` with B's report (no `@`),
 *    `bug_report_show` → full detail, `bug_report_mark seen` → `gm_bug_report` seen + `ok {ref,
 *    status}`, the reports CLI shows `seen`; `bug_report_mark` of a random id →
 *    `bug_report_not_found`.
 * 7. (M4.12) A `player_lookup C` → `gm_player` (player, online, not banned, no sanctions).
 * 8. (M4.12) A `ban C 1 day` → `ok {name, days: 1}`; C gets `error 4008` and is closed, its join
 *    → 4008, its login → `403 account_banned`, CLI `sanctions` shows the ban by `gm:<A>`.
 * 9. (M4.12) A `ban` D's character (admin) → `protected`; A `ban` its own name → `self`.
 * 10. (M4.12) A `mute C 5 min` (offline) → `ok`; `player_lookup C` → offline, banned, muted, 2
 *     sanctions by `gm:<A>`; A `unmute C` → `ok`.
 * 11. (M4.12) A `unban C` → `ok`; again → `not_banned`; C logs in and joins again.
 * 12. CLI role A admin; A `maintenance_announce {inS: 600, reason: update}` → `ok {minutes: 10}`,
 *     every client gets `server_notice scheduled`, A gets `chat_status admin`, the maintenance CLI
 *     `status` shows the window announced by `gm:<A>`; a second announce → `maintenance_open`.
 * 13. A `maintenance_cancel` → `ok`, every client gets `cancelled`, CLI `status` null and
 *     `history` says cancelled by `gm:<A>`; a second cancel → `no_maintenance`.
 * 14. (M4.15, docs/milestones/M4.15.md §6) staff test mode: B `super_mode` → `forbidden`, no
 *     `super_state`; A speed on → `super_state` before `gm_result`, walks at 3 × the walking speed
 *     measured from its positions; health on: a fight with a meadow mob leaves the HP full; one hit
 *     on: the next swing kills, `xp_gain` as usual.
 *     (M4.17, docs/milestones/M4.17.md §M24) staff travel: B `travel` → `forbidden`; A, straight from the
 *     fight: an unknown stone → `travel_unknown`; the undiscovered Sedlo → `ok`, lands beside the stone,
 *     `discovery_found`; back to Lipovec at once (no cooldown).
 * 15. `moderation audit --json` lists every command of A with its result and the CLI role
 *     changes (A gm/admin, D admin), nothing of B or C.
 * 16. (M4.15) CLI role A player → the poll switches the test mode off (`super_state` all off, walking
 *     speed again), audited with `by: role_lost`.
 * 17. Cleanup (always): an open window this run announced is cancelled, C unbanned, roles of D
 *     and A back to player.
 *
 * A window left open by an aborted earlier run is cancelled first (like `maintenance`).
 *
 * Runs before `maintenance` in `game` and `all` (it never closes the zone). Needs the dev mail
 * sink, the moderation, maintenance and bug report CLIs with access to the stack's database
 * (RONNAGE_E2E_MODERATION_CMD, RONNAGE_E2E_MAINTENANCE_CMD, RONNAGE_E2E_REPORTS_CMD (default
 * derived from the moderation command), RONNAGE_E2E_DATABASE_URL, like `chat` and `maintenance`)
 * and RONNAGE_E2E_MAINTENANCE_POLL_S (slack of the notices). Pure of console
 * output; `cli.ts` prints. Tokens, the password and the database URL never appear in messages.
 */
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  API_ROUTES,
  BugReportResponseSchema,
  CLIENT_MESSAGE_RATE_LIMITS,
  ERROR_CODES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  STAFF_MAP_INTERVAL_MS,
  bugReportReference,
  type GmCommandPayload,
  type GmRejectReason,
  type GmResultMessage,
  type GmWhoMessage,
  type ServerNoticeMessage,
} from '@ronnage/protocol';
import {
  ADMIN_E2E_CLIENT_VERSION,
  E2E_REPORTS_CMD_ENV,
  adminAuditProblems,
  adminBugReport,
  bugReportDetailProblems,
  bugReportsProblems,
  cliBanProblems,
  freshAdminPlayers,
  measuredSpeed,
  parseHistoryBy,
  parseReportStatus,
  parseSanctions,
  parseStatusBy,
  playerProblems,
  reportsCommand,
  superAuditProblems,
  whoProblems,
  type ExpectedBugReportDetail,
} from './admin';
import { E2eError, check, describeError, sleep, waitFor } from './assert';
import {
  E2E_DATABASE_URL_ENV,
  jsonRows,
  moderationPollS,
  parseCliJson,
  redactSecrets,
} from './chat';
import { runModerationCli } from './chat-scenario';
import { TIMEOUTS, e2ePassword } from './config';
import { E2eHttp, expectError, expectOk } from './http';
import { quantityOf } from './inventory';
import { join, ownPosition, prepareActor, requestMove, type Actor, type Joined } from './m2';
import { walkRoute } from './m3';
import { fightMob } from './m4';
import { PLAY_POINTS, PLAY_ROUTES, pickBeginnerMob } from './play';
import type { E2eOptions } from './m1';
import {
  E2E_MAINTENANCE_CMD_ENV,
  describeNotices,
  isNoOpenWindowError,
  maintenanceCommand,
  maintenancePollS,
  scheduledNoticeProblems,
} from './maintenance';
import { WORLD_CONTENT, WORLD_LIMITS, arrivalProblem } from './world-scenario';
import { expectJoinRejected, joinOptions, type ZoneClient } from './zone';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** One CLI call (npx + tsx start-up included). */
const CLI_TIMEOUT_MS = 120_000;
/** `gm_command` is limited to 2/s (bucket of 2): keep a gap between two commands. */
const GM_COMMAND_GAP_MS = 1_000 / CLIENT_MESSAGE_RATE_LIMITS.gm_command + 100;
/** Lead time of the announced window (never reached: the scenario cancels it). */
const ANNOUNCE_IN_S = 600;
const ANNOUNCE_REASON = 'update' as const;
/** The server polls the monitor right after the announce; the poll interval is only a fallback. */
const NOTICE_SLACK_MS = 3_000;
/** How long „nothing arrived“ must hold after a refused command. */
const SILENCE_MS = 1_500;
/** CLI `status` shutdown time vs. now + inS (clock skew, CLI start-up). */
const SHUTDOWN_TOLERANCE_MS = 15_000;
const GIVE_ITEM = 'item.healing_draught';
const GIVE_QTY = 2;
/** M4.15: measured speed (state patches every 100 ms, one corner on the way). */
const SPEED_TOLERANCE = 0.2;
const FIND_MOB_MS = 20_000;
const FIGHT_MS = 60_000;
/** M4.12: the in-game ban of C (days, required reason) and the offline mute. */
const BAN_DAYS = 1;
const BAN_REASON = 'E2E test M4.12';
const MUTE_MINUTES = 5;
/** Page size of the scenario's inbox request (≤ `ADMIN_TOOLS_LIMITS.bugReportPageMax`). */
const BUG_PAGE_LIMIT = 10;

interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Spawns `argv` from the repo root with DATABASE_URL from RONNAGE_E2E_DATABASE_URL. */
function spawnCli(
  argv: readonly string[],
  what: string,
  envName: string = E2E_MAINTENANCE_CMD_ENV,
): Promise<CliResult> {
  const [command, ...args] = argv;
  check(command, `${envName} is empty`);
  const env: NodeJS.ProcessEnv = { ...process.env };
  const databaseUrl = process.env[E2E_DATABASE_URL_ENV]?.trim();
  if (databaseUrl) env.DATABASE_URL = databaseUrl;
  return new Promise<CliResult>((resolve, reject) => {
    const child = spawn(command, args, { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    const timer = setTimeout(() => child.kill('SIGTERM'), CLI_TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(
        new E2eError(
          `${what}: cannot start "${command}": ${describeError(error)} (set ${envName})`,
        ),
      );
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

function cliFailure(
  what: string,
  result: CliResult,
  envName: string = E2E_MAINTENANCE_CMD_ENV,
): E2eError {
  const output = redactSecrets((result.stderr.trim() || result.stdout.trim()).slice(-600));
  return new E2eError(
    `${what}: exit ${result.code ?? '?'}${output ? `: ${output}` : ''} ` +
      `(CLI: ${envName}, database: ${E2E_DATABASE_URL_ENV})`,
  );
}

/** Runs `reports <args>` (M4.12); resolves with stdout on exit 0, else rejects (redacted). */
async function reportsCli(args: readonly string[]): Promise<string> {
  const what = `reports ${args.join(' ')}`;
  const result = await spawnCli([...reportsCommand(), ...args], what, E2E_REPORTS_CMD_ENV);
  if (result.code !== 0) throw cliFailure(what, result, E2E_REPORTS_CMD_ENV);
  return result.stdout;
}

/** Runs `maintenance <args>`; resolves with stdout on exit 0, else rejects (redacted). */
async function maintenanceCli(args: readonly string[]): Promise<string> {
  const what = `maintenance ${args.join(' ')}`;
  const result = await spawnCli([...maintenanceCommand(), ...args], what);
  if (result.code !== 0) throw cliFailure(what, result);
  return result.stdout;
}

const lastGmAt = new WeakMap<ZoneClient, number>();

/** Sends a GM command (paced) and waits for its `gm_result`; checks `ok` / the reason. */
async function gm(
  zone: ZoneClient,
  payload: GmCommandPayload,
  expected: 'ok' | GmRejectReason,
): Promise<GmResultMessage> {
  const wait = (lastGmAt.get(zone) ?? 0) + GM_COMMAND_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  const before = zone.gmResults.length;
  zone.gm(payload);
  lastGmAt.set(zone, Date.now());
  const result = await waitFor(
    `${zone.label}: gm_result for ${payload.cmd}`,
    TIMEOUTS.message,
    () => zone.gmResults.slice(before).find((r) => r.cmd === payload.cmd),
  );
  const actual = result.ok ? 'ok' : (result.reason ?? '?');
  check(
    actual === expected,
    `${zone.label}: gm ${payload.cmd}: ${actual} (${result.i18nKey}), expected ${expected}`,
  );
  return result;
}

/** M4.15: sends `super_mode`; `super_state` with the whole state must come before `gm_result ok`. */
async function superMode(
  zone: ZoneClient,
  changes: { speed?: boolean; health?: boolean; oneHit?: boolean },
  expected: { speed: boolean; health: boolean; oneHit: boolean },
): Promise<void> {
  const mark = zone.superStates.length;
  const result = await gm(zone, { cmd: 'super_mode', ...changes }, 'ok');
  const word = (on: boolean) => (on ? 'on' : 'off');
  for (const key of ['speed', 'health', 'oneHit'] as const) {
    check(
      result.params?.[key] === word(expected[key]),
      `${zone.label}: gm_result super_mode ${key} ${String(result.params?.[key])}, expected ${word(expected[key])}`,
    );
  }
  const state = zone.superStates.slice(mark).at(-1);
  check(
    state?.speed === expected.speed &&
      state.health === expected.health &&
      state.oneHit === expected.oneHit,
    `${zone.label}: super_state ${JSON.stringify(state)}, expected ${JSON.stringify(expected)}`,
  );
}

/** M4.15: the walking speed (m/s) of the own character over about one second of its positions. */
async function sampleSpeed(joined: Joined): Promise<number> {
  await sleep(300);
  const from = ownPosition(joined);
  const fromMs = Date.now();
  await sleep(1_000);
  const to = ownPosition(joined);
  if (!from?.moving || !to?.moving) return 0;
  return measuredSpeed({ ...from, atMs: fromMs }, { ...to, atMs: Date.now() });
}

/** Waits for the first notice from index `from` that satisfies `match`. */
function waitForNotice(
  zone: ZoneClient,
  from: number,
  description: string,
  timeoutMs: number,
  match: (notice: ServerNoticeMessage) => boolean,
): Promise<ServerNoticeMessage> {
  return waitFor(
    `${zone.label}: ${description}`,
    timeoutMs,
    () => zone.notices.slice(from).find(match),
    () => describeNotices(zone.notices.slice(from)),
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runAdmin(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const pollS = maintenancePollS();
  const noticeTimeoutMs = pollS * 1000 + NOTICE_SLACK_MS;
  const open: Joined[] = [];
  const started = Date.now();
  let actorA: Actor | undefined;
  let actorC: Actor | undefined;
  let actorD: Actor | undefined;
  let roleGranted = false;
  let roleGrantedD = false;
  let banAttempted = false;
  let announced = false;
  let failure: unknown;
  /** Connections whose `error` messages are expected (C's banned first connection). */
  const expectedErrors = new Set<ZoneClient>();

  log(
    `admin: ${baseUrl} (protocol v${PROTOCOL_VERSION}), CLI ${maintenanceCommand().join(' ')}, ` +
      `maintenance poll ${pollS} s`,
  );
  try {
    // 0. CLIs reach the database, no open window ------------------------------------------------
    log('0. operator CLIs: moderation audit, maintenance status (no open window)');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    await runModerationCli(['audit', '--limit', '1', '--json']);
    const before = parseStatusBy(await maintenanceCli(['status', '--json']));
    if (before !== null) {
      // Like `maintenance`: a window left behind by an aborted run on a dev stack is cancelled.
      log(`  an open window ${before.id.slice(0, 8)} (by ${String(before.announcedBy)}): cancel`);
      await maintenanceCli(['cancel', '--operator', 'e2e']);
      check(
        parseStatusBy(await maintenanceCli(['status', '--json'])) === null,
        'maintenance status: the leftover window is still open after cancel',
      );
    }

    // 1. Accounts: A gm (CLI), B and C players, D admin (CLI, offline); B's who is refused -------
    log(
      '1. fresh accounts A (gm via the moderation CLI), B and C (players), D (admin via the CLI, ' +
        'never joins); B who → forbidden',
    );
    const players = freshAdminPlayers();
    actorA = await prepareActor(http, players.a, password, log);
    const actorB = await prepareActor(http, players.b, password, log);
    actorC = await prepareActor(http, players.c, password, log);
    actorD = await prepareActor(http, players.d, password, log);
    await runModerationCli(['role', actorA.character.name, 'gm', '--operator', 'e2e']);
    roleGranted = true;
    await runModerationCli(['role', actorD.character.name, 'admin', '--operator', 'e2e']);
    roleGrantedD = true;
    const a = await join(baseUrl, 'A', actorA);
    open.push(a);
    const b = await join(baseUrl, 'B', actorB);
    open.push(b);
    const c = await join(baseUrl, 'C', actorC);
    open.push(c);
    const nameA = actorA.character.name;
    const nameC = actorC.character.name;
    const nameD = actorD.character.name;
    const statusA = await waitFor('A receives chat_status', TIMEOUTS.message, () =>
      a.zone.chatStatuses.find((s) => s.role === 'gm'),
    );
    check(statusA.role === 'gm', `A: chat_status role ${statusA.role}, expected gm`);
    await waitFor('B receives chat_status player', TIMEOUTS.message, () =>
      b.zone.chatStatus?.role === 'player' ? true : undefined,
    );
    const bWhoMark = b.zone.gmWhos.length;
    await gm(b.zone, { cmd: 'who' }, 'forbidden');
    await sleep(300);
    check(b.zone.gmWhos.length === bWhoMark, 'B (player) received gm_who');

    // 2. A's who lists both --------------------------------------------------------------------
    log('2. A who → gm_who lists A (gm), B and C (player), sorted, then gm_result ok {count}');
    const whoMark = a.zone.gmWhos.length;
    const whoResult = await gm(a.zone, { cmd: 'who' }, 'ok');
    // `gm_who` is sent right before the `gm_result`, so it is already here.
    const who: GmWhoMessage | undefined = a.zone.gmWhos[whoMark];
    check(who, 'A: gm_result ok for who arrived without a gm_who before it');
    check(
      whoResult.params?.count === who.total,
      `A: gm_result who params.count ${String(whoResult.params?.count)}, gm_who total ${who.total}`,
    );
    const problems = whoProblems(
      who,
      [
        {
          name: actorA.character.name,
          entityId: a.self,
          classId: actorA.character.classId,
          role: 'gm',
        },
        {
          name: actorB.character.name,
          entityId: b.self,
          classId: actorB.character.classId,
          role: 'player',
        },
        { name: nameC, entityId: c.self, classId: actorC.character.classId, role: 'player' },
      ],
      a.zone.welcome?.zone.id,
    );
    check(problems.length === 0, `A: gm_who ${problems.join('; ')}`);
    log(`  gm_who: ${who.total} online, ${who.players.length} row(s)`);

    log('  atlas of staff: B map_watch forbidden; A gets gm_map until it closes the map');
    await gm(b.zone, { cmd: 'map_watch', on: true }, 'forbidden');
    await gm(a.zone, { cmd: 'map_watch', on: true }, 'ok');
    await waitFor('A: a second gm_map', 2 * STAFF_MAP_INTERVAL_MS, () => a.zone.gmMaps[1]);
    await gm(a.zone, { cmd: 'map_watch', on: false }, 'ok');
    const mapMark = a.zone.gmMaps.length;
    for (const { entries } of a.zone.gmMaps) {
      const names = entries.map(({ name }) => name);
      check(
        names.includes(actorB.character.name) && names.includes(nameC),
        `A: gm_map without B or C (${names.length} entries)`,
      );
      check(!entries.some(({ id }) => id === a.self), 'A: gm_map holds the receiver itself');
      check(!JSON.stringify(entries).includes('@'), 'A: gm_map holds an e-mail');
    }
    await sleep(STAFF_MAP_INTERVAL_MS + 500);
    check(a.zone.gmMaps.length === mapMark, 'A: gm_map goes on after on: false');
    check(b.zone.gmMaps.length === 0, 'B (player) received gm_map');

    // 3. Give ------------------------------------------------------------------------------------
    log(`3. A gives B ${GIVE_QTY}× ${GIVE_ITEM}`);
    const kitB = await waitFor(
      'B receives its inventory',
      TIMEOUTS.message,
      () => b.zone.inventory,
    );
    const draughtsBefore = quantityOf(kitB, GIVE_ITEM);
    const bDeltaMark = b.zone.inventoryDeltas.length;
    await gm(
      a.zone,
      { cmd: 'give', target: actorB.character.name, itemId: GIVE_ITEM, qty: GIVE_QTY },
      'ok',
    );
    const granted = await waitFor(
      'B receives inventory_delta gm_grant',
      TIMEOUTS.message,
      () => b.zone.inventoryDeltas.slice(bDeltaMark).find((d) => d.reason === 'gm_grant'),
      () => JSON.stringify(b.zone.inventoryDeltas.slice(bDeltaMark)),
    );
    check(
      granted.gained?.some((g) => g.itemId === GIVE_ITEM && g.qty === GIVE_QTY),
      `B: gm_grant gained ${JSON.stringify(granted.gained)}, expected ${GIVE_QTY}× ${GIVE_ITEM}`,
    );
    check(
      b.zone.inventory !== undefined &&
        quantityOf(b.zone.inventory, GIVE_ITEM) === draughtsBefore + GIVE_QTY,
      `B: ${GIVE_ITEM} ${draughtsBefore} -> ${b.zone.inventory ? quantityOf(b.zone.inventory, GIVE_ITEM) : '?'}`,
    );

    // 4. A gm may not announce maintenance ---------------------------------------------------------
    log('4. A (gm) maintenance_announce → admin_only, nothing announced');
    const quietMark = b.zone.notices.length;
    await gm(
      a.zone,
      { cmd: 'maintenance_announce', inS: ANNOUNCE_IN_S, reason: ANNOUNCE_REASON },
      'admin_only',
    );
    await sleep(SILENCE_MS);
    check(
      b.zone.notices.length === quietMark,
      `B received server_notice after a refused announce: ${describeNotices(b.zone.notices.slice(quietMark))}`,
    );
    check(
      parseStatusBy(await maintenanceCli(['status', '--json'])) === null,
      'a refused maintenance_announce opened a window',
    );

    const gmLabel = `gm:${nameA}`;

    // 5. M4.12: B reports a bug; B may not read the inbox ------------------------------------------
    log('5. B sends a bug report (HTTP); B bug_reports_list → forbidden, no gm_bug_reports');
    const runTag = randomBytes(4).toString('hex');
    const reportBody = adminBugReport(
      actorB.character.id,
      actorB.character.zoneId,
      Date.now(),
      runTag,
    );
    const stored = expectOk(
      await http.post(API_ROUTES.bugReport, {
        bearer: actorB.session.accessToken,
        json: reportBody,
      }),
      201,
      BugReportResponseSchema,
    );
    const ref = bugReportReference(stored.id);
    const bPageMark = b.zone.gmBugReportPages.length;
    await gm(
      b.zone,
      { cmd: 'bug_reports_list', status: 'new', limit: BUG_PAGE_LIMIT },
      'forbidden',
    );
    await sleep(300);
    check(b.zone.gmBugReportPages.length === bPageMark, 'B (player) received gm_bug_reports');
    log(`  report ${ref} stored`);

    // 6. M4.12: A reads, opens and marks the report ---------------------------------------------
    log('6. A bug_reports_list → B report; bug_report_show → detail; mark seen; CLI shows seen');
    const expectedReport: ExpectedBugReportDetail = {
      id: stored.id,
      characterName: actorB.character.name,
      category: 'graphics',
      errorCount: reportBody.context.errors.length,
      clientVersion: ADMIN_E2E_CLIENT_VERSION,
      status: 'new',
      descriptionIncludes: runTag,
      position: { x: 101.5, z: 88.25 },
      viewport: { width: 1920, height: 1080 },
      zoneId: actorB.character.zoneId,
    };
    const pageMark = a.zone.gmBugReportPages.length;
    const listed = await gm(
      a.zone,
      { cmd: 'bug_reports_list', status: 'new', limit: BUG_PAGE_LIMIT },
      'ok',
    );
    const page = a.zone.gmBugReportPages[pageMark];
    check(page, 'A: gm_result ok for bug_reports_list arrived without a gm_bug_reports before it');
    check(
      listed.params?.count === page.reports.length,
      `A: bug_reports_list params.count ${String(listed.params?.count)}, page ${page.reports.length}`,
    );
    const pageProblems = bugReportsProblems(
      page,
      { status: 'new', limit: BUG_PAGE_LIMIT },
      expectedReport,
    );
    check(pageProblems.length === 0, `A: gm_bug_reports ${pageProblems.join('; ')}`);

    const showMark = a.zone.gmBugReports.length;
    const shown = await gm(a.zone, { cmd: 'bug_report_show', id: stored.id }, 'ok');
    const detail = a.zone.gmBugReports[showMark];
    check(detail, 'A: gm_result ok for bug_report_show arrived without a gm_bug_report');
    check(shown.params?.ref === ref, `A: bug_report_show params.ref ${String(shown.params?.ref)}`);
    const detailProblems = bugReportDetailProblems(detail, expectedReport);
    check(detailProblems.length === 0, `A: gm_bug_report ${detailProblems.join('; ')}`);

    const markMark = a.zone.gmBugReports.length;
    const marked = await gm(
      a.zone,
      { cmd: 'bug_report_mark', id: stored.id, status: 'seen' },
      'ok',
    );
    const markedDetail = a.zone.gmBugReports[markMark];
    check(markedDetail, 'A: gm_result ok for bug_report_mark arrived without a gm_bug_report');
    check(
      marked.params?.ref === ref && marked.params.status === 'seen',
      `A: bug_report_mark params ${JSON.stringify(marked.params)}, expected {ref: ${ref}, status: seen}`,
    );
    const markedProblems = bugReportDetailProblems(markedDetail, {
      ...expectedReport,
      status: 'seen',
    });
    check(markedProblems.length === 0, `A: gm_bug_report after mark ${markedProblems.join('; ')}`);
    const cliReport = parseReportStatus(await reportsCli(['show', ref, '--json']));
    check(
      cliReport.id === stored.id && cliReport.status === 'seen',
      `reports show ${ref}: ${cliReport.id.slice(0, 8)} ${cliReport.status}, expected seen`,
    );
    await gm(
      a.zone,
      { cmd: 'bug_report_mark', id: randomUUID(), status: 'resolved' },
      'bug_report_not_found',
    );

    // 7. M4.12: lookup of C -------------------------------------------------------------------------
    log('7. A player_lookup C → gm_player (player, online, not banned, no sanctions)');
    const lookupMark = a.zone.gmPlayers.length;
    const found = await gm(a.zone, { cmd: 'player_lookup', target: nameC }, 'ok');
    const lookup = a.zone.gmPlayers[lookupMark];
    check(lookup, 'A: gm_result ok for player_lookup arrived without a gm_player');
    check(
      found.params?.name === nameC,
      `A: player_lookup params.name ${String(found.params?.name)}`,
    );
    const lookupProblems = playerProblems(
      lookup,
      {
        name: nameC,
        classId: actorC.character.classId,
        role: 'player',
        online: true,
        own: false,
        banned: 'none',
        muted: 'none',
        sanctions: 0,
      },
      Date.now(),
    );
    check(lookupProblems.length === 0, `A: gm_player ${lookupProblems.join('; ')}`);

    // 8. M4.12: in-game ban of C ----------------------------------------------------------------------
    log(
      `8. A ban C ${BAN_DAYS} day → ok; C gets ${ERROR_CODES.banned.code}, join ${ERROR_CODES.banned.code}, ` +
        'login 403, CLI sanctions by gm:<A>',
    );
    expectedErrors.add(c.zone);
    banAttempted = true;
    const bannedAt = Date.now();
    const ban = await gm(
      a.zone,
      { cmd: 'ban', target: nameC, days: BAN_DAYS, reason: BAN_REASON },
      'ok',
    );
    check(
      ban.params?.name === nameC && ban.params.days === BAN_DAYS,
      `A: ban params ${JSON.stringify(ban.params)}, expected {name: ${nameC}, days: ${BAN_DAYS}}`,
    );
    await waitFor(
      `C receives error ${ERROR_CODES.banned.code} and is disconnected`,
      TIMEOUTS.message,
      () =>
        c.zone.errors.some((e) => e.code === ERROR_CODES.banned.code) &&
        c.zone.leftWith !== undefined,
      () =>
        `errors ${c.zone.errors.map((e) => e.code).join(',') || 'none'}, left ${String(c.zone.leftWith)}`,
    );
    await expectJoinRejected(
      baseUrl,
      'banned C',
      joinOptions(actorC.session.accessToken, actorC.character.id),
      ERROR_CODES.banned.code,
    );
    expectError(
      await http.post(API_ROUTES.login, { json: { email: players.c.email, password } }),
      403,
      'account_banned',
    );
    const cliBan = parseSanctions(await runModerationCli(['sanctions', nameC, '--json']));
    const banProblems = cliBanProblems(cliBan, {
      by: gmLabel,
      reason: BAN_REASON,
      days: BAN_DAYS,
      atMs: bannedAt,
    });
    check(banProblems.length === 0, `moderation sanctions ${nameC}: ${banProblems.join('; ')}`);

    // 9. M4.12: rank and self rules ---------------------------------------------------------------------
    log('9. A ban D (admin, offline) → protected; A ban own name → self');
    const protectedResult = await gm(
      a.zone,
      { cmd: 'ban', target: nameD, days: BAN_DAYS, reason: BAN_REASON },
      'protected',
    );
    check(
      protectedResult.params?.name === undefined || protectedResult.params.name === nameD,
      `A: ban D protected params ${JSON.stringify(protectedResult.params)}`,
    );
    await gm(a.zone, { cmd: 'ban', target: nameA, days: BAN_DAYS, reason: BAN_REASON }, 'self');

    // 10. M4.12: offline mute and unmute of C ----------------------------------------------------------
    log(`10. A mute C ${MUTE_MINUTES} min (offline) → ok; lookup → banned + muted; unmute → ok`);
    await gm(a.zone, { cmd: 'mute', target: nameC, minutes: MUTE_MINUTES }, 'ok');
    const offlineMark = a.zone.gmPlayers.length;
    await gm(a.zone, { cmd: 'player_lookup', target: nameC }, 'ok');
    const offline = a.zone.gmPlayers[offlineMark];
    check(offline, 'A: gm_result ok for player_lookup arrived without a gm_player');
    const offlineProblems = playerProblems(
      offline,
      {
        name: nameC,
        classId: actorC.character.classId,
        role: 'player',
        online: false,
        own: false,
        banned: 'until',
        muted: 'until',
        sanctions: 2,
        sanctionKinds: ['mute', 'ban'],
        by: gmLabel,
      },
      Date.now(),
    );
    check(offlineProblems.length === 0, `A: gm_player (offline C) ${offlineProblems.join('; ')}`);
    await gm(a.zone, { cmd: 'unmute', target: nameC }, 'ok');

    // 11. M4.12: unban; C plays again -------------------------------------------------------------------
    log('11. A unban C → ok; again → not_banned; C logs in and joins again');
    const unbanned = await gm(a.zone, { cmd: 'unban', target: nameC }, 'ok');
    check(
      unbanned.params?.name === nameC,
      `A: unban params ${JSON.stringify(unbanned.params)}, expected {name: ${nameC}}`,
    );
    await gm(a.zone, { cmd: 'unban', target: nameC }, 'not_banned');
    actorC = await prepareActor(http, players.c, password, log);
    const cAgain = await join(baseUrl, 'C2', actorC);
    open.push(cAgain);

    // 12. A admin announces -----------------------------------------------------------------------
    log(
      `12. CLI role A admin; A maintenance_announce {inS: ${ANNOUNCE_IN_S}} → scheduled for everybody`,
    );
    await runModerationCli(['role', actorA.character.name, 'admin', '--operator', 'e2e']);
    const live = open.filter((joined) => joined.zone.leftWith === undefined);
    const noticeMarks = live.map((joined) => joined.zone.notices.length);
    const statusMark = a.zone.chatStatuses.length;
    const announcedAt = Date.now();
    // Set first: whatever the answer, the cleanup cancels a window this run may have opened.
    announced = true;
    const announce = await gm(
      a.zone,
      { cmd: 'maintenance_announce', inS: ANNOUNCE_IN_S, reason: ANNOUNCE_REASON },
      'ok',
    );
    const minutes = Math.ceil(ANNOUNCE_IN_S / 60);
    check(
      announce.params?.minutes === minutes,
      `A: gm_result maintenance_announce params.minutes ${String(announce.params?.minutes)}, expected ${minutes}`,
    );
    for (const [index, joined] of live.entries()) {
      const notice = await waitForNotice(
        joined.zone,
        noticeMarks[index] ?? 0,
        'server_notice scheduled',
        noticeTimeoutMs,
        (n) => n.kind === 'scheduled',
      );
      const noticeProblems = scheduledNoticeProblems(notice, {
        reason: ANNOUNCE_REASON,
        maxRemainingMs: ANNOUNCE_IN_S * 1000,
      });
      check(
        noticeProblems.length === 0,
        `${joined.zone.label}: scheduled notice ${noticeProblems.join('; ')}`,
      );
    }
    // The command re-reads the role in the DB and refreshes it; the moderation poll is the fallback.
    await waitFor('A receives chat_status admin', moderationPollS() * 1000 + NOTICE_SLACK_MS, () =>
      a.zone.chatStatuses.slice(statusMark).find((s) => s.role === 'admin'),
    );
    const window = parseStatusBy(await maintenanceCli(['status', '--json']));
    check(window, 'maintenance status: no open window after the announce');
    check(
      window.announcedBy === gmLabel,
      `maintenance status: announced by ${String(window.announcedBy)}, expected ${gmLabel}`,
    );
    check(
      window.reason === ANNOUNCE_REASON,
      `maintenance status: reason ${String(window.reason)}, expected ${ANNOUNCE_REASON}`,
    );
    check(
      Math.abs(window.shutdownAt - (announcedAt + ANNOUNCE_IN_S * 1000)) <= SHUTDOWN_TOLERANCE_MS,
      `maintenance status: shutdown ${new Date(window.shutdownAt).toISOString()}, expected about ` +
        new Date(announcedAt + ANNOUNCE_IN_S * 1000).toISOString(),
    );
    const again = await gm(
      a.zone,
      { cmd: 'maintenance_announce', inS: ANNOUNCE_IN_S },
      'maintenance_open',
    );
    check(
      typeof again.params?.at === 'number',
      `A: maintenance_open without params.at (${JSON.stringify(again.params)})`,
    );
    log(`  window ${window.id.slice(0, 8)} announced by ${gmLabel}; second announce refused`);

    // 13. Cancel ------------------------------------------------------------------------------------
    log('13. A maintenance_cancel → cancelled for everybody; second cancel → no_maintenance');
    const cancelMarks = live.map((joined) => joined.zone.notices.length);
    await gm(a.zone, { cmd: 'maintenance_cancel' }, 'ok');
    for (const [index, joined] of live.entries()) {
      await waitForNotice(
        joined.zone,
        cancelMarks[index] ?? 0,
        'server_notice cancelled',
        noticeTimeoutMs,
        (n) => n.kind === 'cancelled',
      );
    }
    check(
      parseStatusBy(await maintenanceCli(['status', '--json'])) === null,
      'maintenance status: a window is still open after the cancel',
    );
    announced = false;
    const latest = parseHistoryBy(await maintenanceCli(['history', '--limit', '1', '--json']))[0];
    check(
      latest?.id === window.id && latest.cancelledBy === gmLabel,
      `maintenance history: latest ${JSON.stringify(latest)}, expected ${window.id.slice(0, 8)} cancelled by ${gmLabel}`,
    );
    await gm(a.zone, { cmd: 'maintenance_cancel' }, 'no_maintenance');

    // 14. M4.15: staff test mode ------------------------------------------------------------------
    log('14. super mode: B forbidden; A speed (measured), full health in a fight, one-hit kill');
    await gm(b.zone, { cmd: 'super_mode', speed: true }, 'forbidden');
    check(b.zone.superStates.length === 0, 'B (player) received super_state');
    check(
      a.zone.superStates.some((state) => !state.speed && !state.health && !state.oneHit),
      'A (staff): no super_state after self',
    );
    await superMode(a.zone, { speed: true }, { speed: true, health: false, oneHit: false });
    await gm(a.zone, { cmd: 'super_mode' }, 'super_nothing');
    const walkMps = a.zone.welcome?.playerSpeedMps ?? 0;
    const factor = a.zone.superStates.at(-1)?.speedFactor ?? 0;
    check(factor > 1, `A: super_state speedFactor ${factor}`);
    a.zone.setRun(false);
    const first = await requestMove(a, PLAY_POINTS.gate, false);
    check(
      first.path && Math.abs(first.path.speed - walkMps * factor) < 1e-9,
      `A: path speed ${first.path?.speed ?? first.rejected?.reason}, expected ${walkMps * factor}`,
    );
    const speed = await sampleSpeed(a);
    check(
      Math.abs(speed - walkMps * factor) <= walkMps * factor * SPEED_TOLERANCE,
      `A: measured ${speed.toFixed(2)} m/s, expected about ${walkMps * factor}`,
    );
    log(`  speed ${speed.toFixed(1)} m/s (walk ${walkMps} × ${factor})`);
    check((await walkRoute(a, PLAY_ROUTES.spawnToMeadow)) === 'arrived', 'A died on the way');
    await superMode(a.zone, { health: true }, { speed: true, health: true, oneHit: false });
    const killed = new Set<number>();
    const nextMob = () =>
      waitFor('A: a living beginner mob in view', FIND_MOB_MS, () => {
        const own = ownPosition(a);
        return own ? pickBeginnerMob(a.zone.mobs(), own, killed) : undefined;
      });
    const eventsMark = a.zone.combatEvents.length;
    const vitalsMark = a.zone.vitalsLog.length;
    const wounded = await nextMob();
    check(
      (await fightMob(a, wounded.id, Date.now() + FIGHT_MS, log)) === 'killed',
      `A: did not kill #${wounded.id}`,
    );
    killed.add(wounded.id);
    const taken = a.zone.combatEvents
      .slice(eventsMark)
      .filter((e) => e.dst === a.self && e.dmg > 0);
    check(
      a.zone.vitalsLog.slice(vitalsMark).every((v) => v.hp === v.maxHp && v.mp === v.maxMp),
      `A: vitals below the maximum in the test mode: ${JSON.stringify(a.zone.vitalsLog.slice(vitalsMark))}`,
    );
    log(`  fight with ${taken.length} hit(s) taken, HP and MP stayed full`);
    await superMode(a.zone, { oneHit: true }, { speed: true, health: true, oneHit: true });
    const oneHitMark = a.zone.combatEvents.length;
    const gainsMark = a.zone.xpGains.length;
    const victim = await nextMob();
    check(
      (await fightMob(a, victim.id, Date.now() + FIGHT_MS, log)) === 'killed',
      `A: did not kill #${victim.id} in the one-hit mode`,
    );
    const swings = a.zone.combatEvents
      .slice(oneHitMark)
      .filter((e) => e.src === a.self && e.dst === victim.id);
    check(
      swings.length === 1 && swings[0]?.killed === true && !swings[0].miss,
      `A: one-hit mode needed ${swings.length} swing(s): ${JSON.stringify(swings)}`,
    );
    await waitFor('A receives xp_gain for the one-hit kill', TIMEOUTS.message, () =>
      a.zone.xpGains.length > gainsMark ? true : undefined,
    );
    log(`  #${victim.id} died by one hit of ${swings[0]?.dmg ?? 0}, XP as usual`);

    // M4.17: staff travel, straight from the fight ------------------------------------------------
    log('  staff travel: B forbidden; A to an unknown stone, to Sedlo (undiscovered) and back');
    const zoneId = a.zone.welcome?.zone.id ?? '';
    const jump = (zone: ZoneClient, waystone: string, expected: 'ok' | GmRejectReason) =>
      gm(zone, { cmd: 'travel', zoneId, waystone }, expected);
    const beforeB = ownPosition(b);
    await jump(b.zone, 'sedlo', 'forbidden');
    check(
      JSON.stringify(ownPosition(b)) === JSON.stringify(beforeB),
      'B (player) moved after a refused travel',
    );
    await jump(a.zone, 'atlantis', 'travel_unknown');
    for (const waystone of ['sedlo', 'lipovec'] as const) {
      const foundMark = a.zone.discoveryFound.length;
      await jump(a.zone, waystone, 'ok');
      const landed = await waitFor(`A stands beside ${waystone}`, TIMEOUTS.message, () => {
        const own = ownPosition(a);
        const problem = arrivalProblem(
          own,
          WORLD_CONTENT.waystones[waystone],
          WORLD_CONTENT.arrivalRing.max,
          WORLD_LIMITS.arrivalSlackM,
        );
        return problem === null ? own : undefined;
      });
      if (waystone === 'sedlo') {
        await waitFor('A finds the stone it stands at', TIMEOUTS.message, () =>
          a.zone.discoveryFound.slice(foundMark).find((found) => found.id === waystone),
        );
      }
      log(`  A at ${waystone} (${landed.x.toFixed(1)}, ${landed.z.toFixed(1)})`);
    }

    // 15. Audit ---------------------------------------------------------------------------------------
    log(
      '15. moderation audit lists every admin command of A and the CLI role changes, nothing of B or C',
    );
    const stdout = await runModerationCli(['audit', '--limit', '200', '--json']);
    let rows: Record<string, unknown>[];
    try {
      rows = jsonRows(parseCliJson(stdout), ['entries', 'audit', 'rows']);
    } catch (error) {
      throw new E2eError(`moderation audit --json: ${describeError(error)}`);
    }
    const auditProblems = adminAuditProblems(rows, {
      gmLabel,
      game: [
        { command: 'who', result: 'ok' },
        { command: 'map_watch', result: 'ok' },
        { command: 'give', result: 'ok' },
        { command: 'maintenance_announce', result: 'admin_only' },
        { command: 'maintenance_announce', result: 'ok' },
        { command: 'maintenance_announce', result: 'maintenance_open' },
        { command: 'maintenance_cancel', result: 'ok' },
        { command: 'maintenance_cancel', result: 'no_maintenance' },
        { command: 'bug_reports_list', result: 'ok' },
        { command: 'bug_report_show', result: 'ok' },
        { command: 'bug_report_mark', result: 'ok' },
        { command: 'bug_report_mark', result: 'bug_report_not_found' },
        { command: 'player_lookup', result: 'ok' },
        { command: 'ban', result: 'ok' },
        { command: 'ban', result: 'protected' },
        { command: 'ban', result: 'self' },
        { command: 'mute', result: 'ok' },
        { command: 'unmute', result: 'ok' },
        { command: 'unban', result: 'ok' },
        { command: 'unban', result: 'not_banned' },
        { command: 'super_mode', result: 'ok' },
        { command: 'travel', result: 'travel_unknown' },
        { command: 'travel', result: 'ok' },
      ],
      playerLabels: [`gm:${actorB.character.name}`, `gm:${nameC}`],
      roleChanges: [
        { target: nameA, role: 'gm' },
        { target: nameA, role: 'admin' },
        { target: nameD, role: 'admin' },
      ],
    });
    check(auditProblems.length === 0, `moderation audit: ${auditProblems.join('; ')}`);

    // 16. M4.15: the test mode ends with the staff role -----------------------------------------------
    log('16. CLI role A player → super_state all off within the poll, audited with by: role_lost');
    const offMark = a.zone.superStates.length;
    await runModerationCli(['role', actorA.character.name, 'player', '--operator', 'e2e']);
    const off = await waitFor(
      'A receives super_state with everything off',
      moderationPollS() * 1000 + NOTICE_SLACK_MS,
      () => a.zone.superStates.slice(offMark).at(-1),
    );
    check(
      !off.speed && !off.health && !off.oneHit && off.speedFactor === 1,
      `A: super_state after the demotion ${JSON.stringify(off)}`,
    );
    const slow = await requestMove(a, PLAY_POINTS.northPath, false);
    check(
      slow.path?.speed === walkMps,
      `A: path speed ${slow.path?.speed ?? slow.rejected?.reason} after the demotion, expected ${walkMps}`,
    );
    a.zone.stop();
    const superRows = jsonRows(
      parseCliJson(await runModerationCli(['audit', '--limit', '50', '--json'])),
      ['entries', 'audit', 'rows'],
    );
    const superProblems = superAuditProblems(superRows, gmLabel, [
      { speed: true, health: false, oneHit: false },
      { speed: true, health: true, oneHit: false },
      { speed: true, health: true, oneHit: true },
      { speed: false, health: false, oneHit: false, by: 'role_lost' },
    ]);
    check(superProblems.length === 0, `moderation audit: ${superProblems.join('; ')}`);

    for (const joined of open) {
      if (expectedErrors.has(joined.zone)) continue;
      check(
        joined.zone.errors.length === 0,
        `${joined.zone.label}: error messages ${JSON.stringify(joined.zone.errors)}`,
      );
    }
    log(`admin: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } catch (error) {
    failure = error;
  } finally {
    for (const joined of open) await joined.zone.leaveQuietly();
  }

  // 17. Cleanup: never leave an open window, a ban or a staff role behind ----------------------------
  const cleanup: string[] = [];
  if (announced) {
    log('  cleanup: maintenance cancel');
    const result = await spawnCli(
      [...maintenanceCommand(), 'cancel', '--operator', 'e2e'],
      'maintenance cancel',
    ).catch((error: unknown) => {
      cleanup.push(describeError(error));
      return null;
    });
    if (result && result.code !== 0 && !isNoOpenWindowError(`${result.stderr}\n${result.stdout}`)) {
      cleanup.push(cliFailure('maintenance cancel', result).message);
    }
  }
  if (banAttempted && actorC) {
    // `unban` of a character that is not banned prints a note and exits 0.
    log('  cleanup: moderation unban C');
    await runModerationCli(['unban', actorC.character.name, '--operator', 'e2e']).catch(
      (error: unknown) => cleanup.push(describeError(error)),
    );
  }
  if (roleGrantedD && actorD) {
    log('  cleanup: moderation role D player');
    await runModerationCli(['role', actorD.character.name, 'player', '--operator', 'e2e']).catch(
      (error: unknown) => cleanup.push(describeError(error)),
    );
  }
  if (roleGranted && actorA) {
    log('  cleanup: moderation role A player');
    await runModerationCli(['role', actorA.character.name, 'player', '--operator', 'e2e']).catch(
      (error: unknown) => cleanup.push(describeError(error)),
    );
  }
  if (failure !== undefined) {
    throw failure instanceof Error ? failure : new E2eError(describeError(failure));
  }
  if (cleanup.length > 0) throw new E2eError(`admin cleanup failed: ${cleanup.join('; ')}`);
}
