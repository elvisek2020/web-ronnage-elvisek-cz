/**
 * P1.2 scenario `maintenance` (docs/milestones/P1.2.md §10.1, ADR 0026): announced maintenance
 * through the operator CLI against the running stack. A window is announced and cancelled before
 * its time; a second one runs to its time while a second client joins during the countdown (both
 * get the per-second reminders, `closing`, `error` 4010 and the close); joins are then refused
 * with 4010 and `GET /api/meta` says closed; `cancel` reopens the zone and the character is back
 * at the position the drain saved. Optional: announce, close, restart the server process
 * (RONNAGE_E2E_RESTART_CMD) → the new process completes the window and joins work again; then
 * the same command with a player inside (SIGTERM drain) → `restarting`, `error` 4010 and the
 * close, and after the restart the character is back where it stood.
 *
 * It disconnects everyone, so it runs last in `game` and `all`. It never leaves an open window
 * behind: the `finally` block cancels (and ignores "no open maintenance window").
 *
 * Needs the dev mail sink (verification) and the operator CLI with access to the stack's database:
 * RONNAGE_E2E_MAINTENANCE_CMD (default `npx --yes pnpm@12.30.1 --filter @ronnage/server
 * maintenance`, run with DATABASE_URL=$RONNAGE_E2E_DATABASE_URL; compose: `docker compose exec -T
 * server node dist/maintenance.js`), RONNAGE_E2E_MAINTENANCE_POLL_S = the server's
 * MAINTENANCE_POLL_INTERVAL_S, RONNAGE_E2E_MAINTENANCE_DRAIN_S = MAINTENANCE_DRAIN_TIMEOUT_S.
 * Pure of console output; `cli.ts` prints. Tokens, the password and the database URL never appear
 * in messages.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  API_ROUTES,
  ERROR_CODES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type MaintenanceInfo,
  type ServerNoticeMessage,
} from '@ronnage/protocol';
import { E2eError, check, describeError, fail, sleep, waitFor } from './assert';
import { E2E_DATABASE_URL_ENV, redactSecrets } from './chat';
import { TIMEOUTS, e2ePassword } from './config';
import { E2eHttp, expectOk } from './http';
import { join, prepareActor, requestMove, type Actor, type Joined } from './m2';
import type { E2eOptions } from './m1';
import {
  E2E_MAINTENANCE_CMD_ENV,
  E2E_RESTART_CMD_ENV,
  closeSequenceProblem,
  describeNotices,
  freshMaintenancePlayers,
  isNoOpenWindowError,
  lastSecondReminders,
  maintenanceCommand,
  maintenanceDrainS,
  maintenancePollS,
  parseStatusJson,
  restartCommand,
  scheduledNoticeProblems,
  welcomeBeforeScheduled,
} from './maintenance';
import { distance, formatPoint, pathEnd, walkTimeoutMs, type Point } from './movement';
import { expectJoinRejected, joinOptions } from './zone';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** One CLI call (npx + tsx start-up included). */
const CLI_TIMEOUT_MS = 120_000;
/** A notice may take the poll interval plus this long (P1.2 §10.1: poll + 3 s). */
const NOTICE_SLACK_MS = 3_000;
/** Saved position vs. the remembered path end (quantised state, P1.2 §10.1 step 6). */
const POSITION_TOLERANCE_M = 0.5;
/** Path end reached vs. standing still (own `moving` false). */
const ARRIVAL_TOLERANCE_M = 0.1;
/** Lead times of the windows (seconds); the cancelled one stays above a minute at its first notice. */
const CANCEL_LEAD_S = 90;
const CLOSE_LEAD_S = 20;
const RESTART_LEAD_S = 15;
/** The restarted server answers /health within this long. */
const RESTART_HEALTH_MS = 60_000;
/** Candidate walking targets relative to the spawn (the first reachable one is used). */
const WALK_OFFSETS: readonly Point[] = [
  { x: 4, z: 0 },
  { x: -4, z: 0 },
  { x: 0, z: 4 },
  { x: 0, z: -4 },
  { x: 3, z: 3 },
];

interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Spawns `argv` from the repo root with DATABASE_URL from RONNAGE_E2E_DATABASE_URL. */
export function spawnCommand(
  argv: readonly string[],
  what: string,
  envName: string,
  more: Readonly<Record<string, string>> = {},
): Promise<CliResult> {
  const [command, ...args] = argv;
  check(command, `${envName} is empty`);
  const env: NodeJS.ProcessEnv = { ...process.env, ...more };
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

function cliFailure(what: string, result: CliResult): E2eError {
  const output = redactSecrets((result.stderr.trim() || result.stdout.trim()).slice(-600));
  return new E2eError(
    `${what}: exit ${result.code ?? '?'}${output ? `: ${output}` : ''} ` +
      `(CLI: ${E2E_MAINTENANCE_CMD_ENV}, database: ${E2E_DATABASE_URL_ENV})`,
  );
}

/** Runs `maintenance <args>`; resolves with stdout on exit 0, else rejects (redacted). */
async function maintenanceCli(args: readonly string[]): Promise<string> {
  const what = `maintenance ${args.join(' ')}`;
  const result = await spawnCommand(
    [...maintenanceCommand(), ...args],
    what,
    E2E_MAINTENANCE_CMD_ENV,
  );
  if (result.code !== 0) throw cliFailure(what, result);
  return result.stdout;
}

/** `maintenance cancel`; false when nothing was open (exit 1 "no open maintenance window"). */
async function cancelWindow(): Promise<boolean> {
  const args = ['cancel', '--operator', 'e2e'];
  const result = await spawnCommand(
    [...maintenanceCommand(), ...args],
    `maintenance ${args.join(' ')}`,
    E2E_MAINTENANCE_CMD_ENV,
  );
  if (result.code === 0) return true;
  if (isNoOpenWindowError(`${result.stderr}\n${result.stdout}`)) return false;
  throw cliFailure(`maintenance ${args.join(' ')}`, result);
}

async function meta(http: E2eHttp): Promise<MaintenanceInfo | null> {
  const body = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
  return body.maintenance;
}

/** Polls `GET /api/meta` until `accept(maintenance)` holds. */
async function waitForMeta(
  http: E2eHttp,
  description: string,
  timeoutMs: number,
  accept: (info: MaintenanceInfo | null) => boolean,
): Promise<MaintenanceInfo | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const last = await meta(http);
    if (accept(last)) return last;
    if (Date.now() >= deadline) {
      fail(
        `timeout after ${timeoutMs} ms: ${description} (last meta.maintenance ${JSON.stringify(last)})`,
      );
    }
    await sleep(250);
  }
}

/** Waits for the first notice from index `from` that satisfies `match`. */
function waitForNotice(
  joined: Joined,
  from: number,
  description: string,
  timeoutMs: number,
  match: (notice: ServerNoticeMessage) => boolean,
): Promise<ServerNoticeMessage> {
  return waitFor(
    `${joined.zone.label}: ${description}`,
    timeoutMs,
    () => joined.zone.notices.slice(from).find(match),
    () => describeNotices(joined.zone.notices.slice(from)),
  );
}

/** Walks A to the first reachable point next to the spawn and returns where it stands. */
async function walkSomewhere(joined: Joined): Promise<Point> {
  const zone = joined.zone.welcome?.zone;
  check(zone, `${joined.zone.label}: no welcome`);
  const own = joined.zone.player(joined.self);
  check(own, `${joined.zone.label}: own player not in the state`);
  for (const offset of WALK_OFFSETS) {
    const target = { x: own.x + offset.x, z: own.z + offset.z };
    const answer = await requestMove(joined, target);
    if (!answer.path) continue;
    const end = pathEnd(answer.path.points);
    return waitFor(
      `${joined.zone.label} arrives at ${formatPoint(end)}`,
      walkTimeoutMs(answer.path, TIMEOUTS.walkSlack),
      () => {
        const p = joined.zone.player(joined.self);
        return p && !p.moving && distance(p, end) <= ARRIVAL_TOLERANCE_M
          ? { x: p.x, z: p.z }
          : undefined;
      },
    );
  }
  return fail(`${joined.zone.label}: no reachable point next to ${formatPoint(own)}`);
}

/** Joins again and again (every second) until it succeeds or `timeoutMs` passes. */
export async function joinWithRetry(
  baseUrl: string,
  label: string,
  actor: Actor,
  timeoutMs: number,
): Promise<Joined> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  for (;;) {
    try {
      return await join(baseUrl, label, actor);
    } catch (error) {
      lastError = error;
    }
    if (Date.now() >= deadline) {
      fail(
        `${label}: no successful join within ${timeoutMs} ms (last: ${describeError(lastError)})`,
      );
    }
    await sleep(1_000);
  }
}

export async function waitForHealth(http: E2eHttp, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const health = await http.get('/health');
      if (health.status === 200 && (health.body as { status?: unknown } | null)?.status === 'ok') {
        return;
      }
    } catch {
      // the server is still starting
    }
    if (Date.now() >= deadline) fail(`GET /health not ok within ${timeoutMs} ms after the restart`);
    await sleep(1_000);
  }
}

/**
 * Announces a window with `leadS` and waits until `joined` receives its first `scheduled` notice
 * (from index `from`). Returns the notice and its local deadline (receipt + remainingMs).
 */
async function announceAndAwait(
  joined: Joined,
  leadS: number,
  reason: 'fix' | 'update' | 'database' | 'hardware',
  pollMs: number,
): Promise<{ notice: ServerNoticeMessage; deadlineMs: number; from: number }> {
  const from = joined.zone.notices.length;
  const timelineFrom = joined.zone.timeline.length;
  await maintenanceCli(['announce', '--in', `${leadS}s`, '--reason', reason, '--operator', 'e2e']);
  const notice = await waitForNotice(
    joined,
    from,
    `scheduled notice of the ${leadS} s window`,
    pollMs + NOTICE_SLACK_MS,
    (n) => n.kind === 'scheduled',
  );
  const problems = scheduledNoticeProblems(notice, { reason, maxRemainingMs: leadS * 1000 });
  check(
    problems.length === 0,
    `${joined.zone.label}: scheduled notice ${JSON.stringify(notice)}: ${problems.join('; ')}`,
  );
  const entry = joined.zone.timeline
    .slice(timelineFrom)
    .find((e) => e.type === 'notice' && e.notice === notice);
  const receivedAt = entry?.at ?? Date.now();
  return { notice, deadlineMs: receivedAt + (notice.remainingMs ?? 0), from };
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runMaintenance(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const pollS = maintenancePollS();
  const pollMs = pollS * 1000;
  const drainMs = maintenanceDrainS() * 1000;
  const restart = restartCommand();
  const players = freshMaintenancePlayers();
  const joined: Joined[] = [];
  let failure: unknown;

  log(
    `maintenance: ${baseUrl} (protocol v${PROTOCOL_VERSION}), poll ${pollS} s, drain ≤ ${drainMs / 1000} s, ` +
      `CLI ${maintenanceCommand().join(' ')}${restart ? `, restart ${restart.join(' ')}` : ''}`,
  );
  try {
    // 1. Precondition: no open window --------------------------------------------------------
    log('1. operator CLI: maintenance status --json (an open window is cancelled first)');
    const open = parseStatusJson(await maintenanceCli(['status', '--json']));
    if (open) {
      log(`  open window ${open.id.slice(0, 8)} from an earlier run: cancel`);
      await cancelWindow();
    }
    await waitForMeta(http, 'meta.maintenance null', pollMs + NOTICE_SLACK_MS, (m) => m === null);

    // 2. Two fresh verified accounts; A walks to a known point ------------------------------
    log('2. two fresh verified accounts; A joins and walks to a known point');
    const actorA = await prepareActor(http, players.a, password, log);
    const actorB = await prepareActor(http, players.b, password, log);
    const a = await join(baseUrl, 'A', actorA);
    joined.push(a);
    const point = await walkSomewhere(a);
    log(`  A stands at ${formatPoint(point)}`);

    // 3. Cancel before T --------------------------------------------------------------------
    log(
      `3. announce --in ${CANCEL_LEAD_S}s --reason fix → scheduled notice and meta; cancel → cancelled`,
    );
    await announceAndAwait(a, CANCEL_LEAD_S, 'fix', pollMs);
    const scheduledMeta = await waitForMeta(
      http,
      'meta.maintenance scheduled',
      pollMs + NOTICE_SLACK_MS,
      (m) => m !== null,
    );
    check(
      scheduledMeta?.closed === false && scheduledMeta.reason === 'fix',
      `meta.maintenance ${JSON.stringify(scheduledMeta)}, expected {closed: false, reason: fix}`,
    );
    check(
      scheduledMeta.remainingMs <= CANCEL_LEAD_S * 1000 && scheduledMeta.remainingMs > 0,
      `meta.maintenance.remainingMs ${scheduledMeta.remainingMs} outside (0, ${CANCEL_LEAD_S * 1000}]`,
    );
    const beforeCancel = a.zone.notices.length;
    check(await cancelWindow(), 'maintenance cancel: nothing was open');
    await waitForNotice(
      a,
      beforeCancel,
      'cancelled notice',
      pollMs + NOTICE_SLACK_MS,
      (n) => n.kind === 'cancelled',
    );
    check(
      a.zone.leftWith === undefined,
      `A was disconnected by the cancel (close ${String(a.zone.leftWith)})`,
    );
    await waitForMeta(
      http,
      'meta.maintenance null after cancel',
      pollMs + NOTICE_SLACK_MS,
      (m) => m === null,
    );

    // 4. Close at T ---------------------------------------------------------------------------
    log(
      `4. announce --in ${CLOSE_LEAD_S}s --reason update; B joins during the countdown; close at T`,
    );
    const timelineA = a.zone.timeline.length;
    const window = await announceAndAwait(a, CLOSE_LEAD_S, 'update', pollMs);
    check(
      window.deadlineMs - Date.now() > 5_000,
      `only ${window.deadlineMs - Date.now()} ms left after the first notice; raise ${CLOSE_LEAD_S} s or lower the poll`,
    );
    const b = await join(baseUrl, 'B', actorB);
    joined.push(b);
    await waitFor(
      'B receives scheduled after welcome',
      TIMEOUTS.message,
      () => welcomeBeforeScheduled(b.zone.timeline),
      () => describeNotices(b.zone.notices),
    );
    const closeBy = window.deadlineMs + drainMs + NOTICE_SLACK_MS - Date.now();
    for (const c of [a, b]) {
      await waitFor(
        `${c.zone.label}: closing, error ${ERROR_CODES.maintenance.code} and the close`,
        Math.max(1_000, closeBy),
        () => c.zone.leftWith !== undefined,
        () => describeNotices(c.zone.notices),
      );
      const problem = closeSequenceProblem(c.zone.timeline, c === a ? timelineA : 0);
      check(problem === null, `${c.zone.label}: ${String(problem)}`);
    }
    const reminders = lastSecondReminders(a.zone.notices.slice(window.from));
    check(
      reminders >= 5,
      `A got ${reminders} reminders in the last 10 s, expected ≥ 5 (${describeNotices(a.zone.notices)})`,
    );
    log(`  A: ${reminders} per-second reminders, closing → 4010 → close; B the same`);

    // 5. Closed: join refused, meta closed --------------------------------------------------
    log('5. join → 4010; meta.maintenance.closed');
    await expectJoinRejected(
      baseUrl,
      'A',
      joinOptions(actorA.session.accessToken, actorA.character.id),
      ERROR_CODES.maintenance.code,
    );
    const closedMeta = await meta(http);
    check(
      closedMeta?.closed === true,
      `meta.maintenance ${JSON.stringify(closedMeta)}, expected closed`,
    );

    // 6. Cancel reopens; the drain saved the position -------------------------------------
    log('6. cancel → A joins again at the saved position');
    check(await cancelWindow(), 'maintenance cancel after T: nothing was open');
    const again = await joinWithRetry(baseUrl, 'A', actorA, pollMs + NOTICE_SLACK_MS);
    joined.push(again);
    const spawn = await waitFor('A sees its own player after the rejoin', TIMEOUTS.visibility, () =>
      again.zone.player(again.self),
    );
    const off = distance(spawn, point);
    check(
      off <= POSITION_TOLERANCE_M,
      `A rejoined at ${formatPoint(spawn)}, ${off.toFixed(2)} m from the saved ${formatPoint(point)}`,
    );
    log(`  A is back at ${formatPoint(spawn)} (${off.toFixed(2)} m)`);

    // 7. Optional: a server start after T completes the window ------------------------------
    if (!restart) {
      log(
        `7.-8. restart and SIGTERM drain: skipped (set ${E2E_RESTART_CMD_ENV}, e.g. "docker compose restart server")`,
      );
    } else {
      log(`7. announce --in ${RESTART_LEAD_S}s, close, restart → status null, join works`);
      const before = again.zone.timeline.length;
      const restartWindow = await announceAndAwait(again, RESTART_LEAD_S, 'update', pollMs);
      await waitFor(
        'A is closed at T',
        Math.max(1_000, restartWindow.deadlineMs + drainMs + NOTICE_SLACK_MS - Date.now()),
        () => again.zone.leftWith !== undefined,
      );
      const problem = closeSequenceProblem(again.zone.timeline, before);
      check(problem === null, `A (restart window): ${String(problem)}`);
      const result = await spawnCommand(restart, 'restart', E2E_RESTART_CMD_ENV);
      if (result.code !== 0) throw cliFailure(`restart ${restart.join(' ')}`, result);
      await waitForHealth(http, RESTART_HEALTH_MS);
      const after = parseStatusJson(await maintenanceCli(['status', '--json']));
      check(
        after === null,
        `status after the restart: ${JSON.stringify(after)}, expected none (completed)`,
      );
      const restarted = await joinWithRetry(baseUrl, 'A', actorA, 30_000);
      joined.push(restarted);
      log('  the new process completed the window, A joined');

      // 8. SIGTERM with a player inside: restarting → 4010 → close, the position is saved ----
      log('8. A walks again; restart (SIGTERM drain) → restarting → 4010 → close; position saved');
      const moved = await walkSomewhere(restarted);
      const beforeTerm = restarted.zone.timeline.length;
      const term = await spawnCommand(restart, 'restart', E2E_RESTART_CMD_ENV);
      if (term.code !== 0) throw cliFailure(`restart ${restart.join(' ')}`, term);
      await waitFor('A is closed by the SIGTERM drain', TIMEOUTS.message, () =>
        restarted.zone.leftWith !== undefined ? true : undefined,
      );
      const termProblem = closeSequenceProblem(restarted.zone.timeline, beforeTerm, 'restarting');
      check(termProblem === null, `A (SIGTERM): ${String(termProblem)}`);
      await waitForHealth(http, RESTART_HEALTH_MS);
      const afterTerm = await joinWithRetry(baseUrl, 'A', actorA, 30_000);
      joined.push(afterTerm);
      const back = await waitFor(
        'A sees its own player after the restart',
        TIMEOUTS.visibility,
        () => afterTerm.zone.player(afterTerm.self),
      );
      const drift = distance(back, moved);
      check(
        drift <= POSITION_TOLERANCE_M,
        `A rejoined at ${formatPoint(back)}, ${drift.toFixed(2)} m from ${formatPoint(moved)} before SIGTERM`,
      );
      log(`  A is back at ${formatPoint(back)} (${drift.toFixed(2)} m from the SIGTERM position)`);
    }
  } catch (error) {
    failure = error;
  } finally {
    // 8. Cleanup: never leave an open window behind (other scenarios and players would be shut out).
    try {
      if (await cancelWindow()) log('  cleanup: cancelled the open maintenance window');
    } catch (error) {
      failure ??= error;
    }
    for (const j of joined) await j.zone.leaveQuietly();
  }
  if (failure !== undefined) {
    throw failure instanceof Error ? failure : new E2eError(describeError(failure));
  }
  log('maintenance: OK');
}
