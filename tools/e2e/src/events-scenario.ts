/**
 * M5.1 scenario `events` (docs/milestones/M5.1.md §11, ADR 0033): a short town invasion against
 * the running stack. Two fresh verified accounts (A warden, B rune mage, mail sink); A becomes GM
 * through the moderation CLI before joining. Both walk inside the east gate.
 *
 * 1. A `/gm event xp 1` (manual override: a weekend window cannot spoil the XP baseline).
 * 2. A running invasion is stopped first; A `/gm event start gate_drill` → both see
 *    `event_state` announced, then running (wave 1/1), two invasion mobs with `eventMob`.
 * 3. Both fight whelp 1 → the killer's `xp_gain` = the whelp's base XP; A `/gm event xp 2` →
 *    `event_state xp_boost running x2`; both fight whelp 2 → the killer's `xp_gain` = 2 × base.
 * 4. Both get `event_progress` (eligible), `event_state success`, exactly one `event_reward`
 *    (the drill reward) and an `inventory_delta` with reason `event_reward`.
 * 5. B leaves and joins again → no second `event_reward`; `inventory ledger <B> --json` has
 *    exactly one `event_reward` currency row.
 * 6. CLI `events start event.gate_drill --wait 20` → ok, clients see it announced; CLI `events stop`
 *    → ok, clients see `ended` (stopped); CLI `events status` exit 0.
 * 7. Cleanup (always): `/gm event xp off`, a running invasion stopped, role back to player.
 *
 * Needs the dev mail sink, the moderation CLI (`chat` settings) and the events and inventory CLIs
 * with access to the stack's database: RONNAGE_E2E_EVENTS_CMD (default `npx --yes pnpm@12.30.1
 * --filter @ronnage/server events`; compose: `docker compose exec -T server node dist/events.js`),
 * RONNAGE_E2E_INVENTORY_CMD (default `… inventory`; compose: `… dist/inventory.js`), both run
 * with DATABASE_URL=$RONNAGE_E2E_DATABASE_URL. Never logs credentials.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  API_ROUTES,
  CLIENT_MESSAGE_RATE_LIMITS,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type GmCommandPayload,
  type GmResultMessage,
  type MobStateView,
} from '@ronnage/protocol';
import { E2eError, check, describeError, sleep, waitFor } from './assert';
import { E2E_DATABASE_URL_ENV, redactSecrets } from './chat';
import { runModerationCli } from './chat-scenario';
import { TIMEOUTS, e2ePassword } from './config';
import {
  E2E_EVENTS_CMD_ENV,
  E2E_INVENTORY_CMD_ENV,
  EVENTS_CONTENT,
  EVENTS_LIMITS,
  cliSaidOk,
  describeStates,
  eventRewardCurrencyRows,
  eventsCommand,
  freshEventsPlayers,
  invasionActive,
  invasionPhase,
  inventoryCommand,
  latestState,
  rewardProblems,
} from './events';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, type Actor, type Joined } from './m2';
import { describeMobs, describeOwn, ownDead, walkRoute } from './m3';
import { distance, formatPoint } from './movement';
import type { ZoneClient } from './zone';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** One CLI call (npx + tsx start-up included). */
const CLI_TIMEOUT_MS = 120_000;
/** `gm_command` is limited to 2/s (bucket of 2): keep a gap between two commands. */
const GM_COMMAND_GAP_MS = 1_000 / CLIENT_MESSAGE_RATE_LIMITS.gm_command + 100;

interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function spawnCli(argv: readonly string[], what: string, envName: string): Promise<CliResult> {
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

/** Runs an operator CLI; fails with its output on a non-zero exit. */
export async function cli(
  argv: readonly string[],
  what: string,
  envName: string,
  options: { allowFailure?: boolean } = {},
): Promise<CliResult> {
  const result = await spawnCli(argv, what, envName);
  if (result.code !== 0 && options.allowFailure !== true) {
    const output = redactSecrets((result.stderr.trim() || result.stdout.trim()).slice(-600));
    throw new E2eError(
      `${what}: exit ${result.code ?? '?'}${output ? `: ${output}` : ''} ` +
        `(CLI: ${envName}, database: ${E2E_DATABASE_URL_ENV})`,
    );
  }
  return result;
}

export const eventsCli = (args: readonly string[], options?: { allowFailure?: boolean }) =>
  cli([...eventsCommand(), ...args], `events ${args.join(' ')}`, E2E_EVENTS_CMD_ENV, options);
export const inventoryCli = (args: readonly string[]) =>
  cli([...inventoryCommand(), ...args], `inventory ${args.join(' ')}`, E2E_INVENTORY_CMD_ENV);

const lastGmAt = new WeakMap<ZoneClient, number>();

/** Sends a GM command (paced) and waits for its `gm_result`. */
export async function gm(zone: ZoneClient, payload: GmCommandPayload): Promise<GmResultMessage> {
  const wait = (lastGmAt.get(zone) ?? 0) + GM_COMMAND_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  const before = zone.gmResults.length;
  zone.gm(payload);
  lastGmAt.set(zone, Date.now());
  return waitFor(`${zone.label}: gm_result for ${payload.cmd}`, TIMEOUTS.message, () =>
    zone.gmResults.slice(before).find((result) => result.cmd === payload.cmd),
  );
}

export async function gmOk(zone: ZoneClient, payload: GmCommandPayload): Promise<GmResultMessage> {
  const result = await gm(zone, payload);
  check(result.ok, `${zone.label}: ${payload.cmd} refused: ${JSON.stringify(result)}`);
  return result;
}

const invasionMobs = (zone: ZoneClient): MobStateView[] =>
  zone.mobs().filter((mob) => mob.eventMob && mob.templateId === EVENTS_CONTENT.whelp);

/** Respawns a dead character and waits until it is alive again. */
export async function reviveIfDead(joined: Joined, log: (line: string) => void): Promise<void> {
  if (!ownDead(joined)) return;
  log(`  ${joined.zone.label} died, respawning (the whelps march into town anyway)`);
  joined.zone.respawn();
  await waitFor(
    `${joined.zone.label} is alive after respawn`,
    TIMEOUTS.message * 2,
    () => (ownDead(joined) ? undefined : true),
    () => describeOwn(joined),
  );
}

/**
 * Both players attack the invasion mob `mobId` until it is dead (re-attacking when the
 * auto-attack stops, respawning after a death). Returns the killer's `xp_gain` for it.
 */
async function killTogether(
  players: readonly Joined[],
  mobId: number,
  log: (line: string) => void,
): Promise<{ killer: Joined; xp: number }> {
  const deadline = Date.now() + EVENTS_LIMITS.fight;
  const gainsBefore = players.map((p) => p.zone.xpGains.length);
  const attackedAt = new Map<Joined, number>();
  let goneSince: number | null = null;
  for (;;) {
    for (const [index, player] of players.entries()) {
      const gain = player.zone.xpGains.slice(gainsBefore[index]).find((g) => g.source === mobId);
      if (gain) return { killer: player, xp: gain.xp };
    }
    check(
      Date.now() < deadline,
      `whelp #${mobId} still alive after ${EVENTS_LIMITS.fight} ms (${describeMobs(players[0]!.zone)})`,
    );
    const view = players.map((p) => p.zone.mob(mobId)).find((mob) => mob !== undefined);
    if (!view || view.dead) {
      // Dead or out of view: the killer's xp_gain may still be on its way.
      goneSince ??= Date.now();
      check(
        Date.now() - goneSince < 3_000,
        `whelp #${mobId} is dead or gone but neither A nor B got an xp_gain for it`,
      );
      await sleep(100);
      continue;
    }
    goneSince = null;
    for (const player of players) {
      await reviveIfDead(player, log);
      const last = player.zone.autoAttacks.at(-1);
      if (last?.target !== mobId && Date.now() - (attackedAt.get(player) ?? 0) > 1_000) {
        player.zone.attack(mobId);
        attackedAt.set(player, Date.now());
      }
    }
    await sleep(100);
  }
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runEvents(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const started = Date.now();
  let roleGranted = false;
  let actorA: Actor | null = null;
  let a: Joined | null = null;

  log(`events: ${baseUrl} (protocol v${PROTOCOL_VERSION}), CLI ${eventsCommand().join(' ')}`);
  try {
    // 0. Accounts, GM role, positions ---------------------------------------------------------
    log(
      '0. fresh accounts A (warden, GM via the moderation CLI) and B (rune mage) at the east gate',
    );
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const players = freshEventsPlayers();
    actorA = await prepareActor(http, players.a, password, log);
    const actorB = await prepareActor(http, players.b, password, log);
    await runModerationCli(['role', actorA.character.name, 'gm', '--operator', 'e2e']);
    roleGranted = true;
    a = await join(baseUrl, 'A', actorA);
    open.push(a.zone);
    let b = await join(baseUrl, 'B', actorB);
    open.push(b.zone);
    const [walkA, walkB] = await Promise.all([
      walkRoute(a, [EVENTS_CONTENT.gateInside]),
      walkRoute(b, [{ x: EVENTS_CONTENT.gateInside.x - 2, z: EVENTS_CONTENT.gateInside.z }]),
    ]);
    check(walkA === 'arrived' && walkB === 'arrived', 'A or B died on the way to the gate');

    // 1. Manual XP factor 1 ------------------------------------------------------------------
    log('1. A /gm event xp 1 (manual override, the weekend window cannot spoil the baseline)');
    const xp1 = await gmOk(a.zone, { cmd: 'event_xp', factor: 1 });
    check(
      xp1.i18nKey === 'ui.gm.result.event_xp_set' && xp1.params?.factor === 1,
      `A: gm_result ${JSON.stringify(xp1)}, expected event_xp_set {factor: 1}`,
    );
    await waitFor('B: no active xp boost', TIMEOUTS.message, () => {
      const boost = latestState(b.zone.eventStates, 'xp_boost');
      return boost === undefined || boost.phase === 'ended' ? true : undefined;
    });

    // 2. Start the drill -----------------------------------------------------------------------
    if (invasionActive(a.zone.eventStates)) {
      log('  an invasion is active: A /gm event stop first');
      await gm(a.zone, { cmd: 'event_stop' });
      await waitFor('the previous invasion ended', EVENTS_LIMITS.ended, () =>
        invasionActive(a!.zone.eventStates) ? undefined : true,
      );
    }
    log(
      `2. A /gm event start gate_drill: announced, running, ${EVENTS_CONTENT.drillMobs} invasion mobs`,
    );
    const statesBefore = [a.zone.eventStates.length, b.zone.eventStates.length];
    const startResult = await gmOk(a.zone, { cmd: 'event_start', eventId: EVENTS_CONTENT.drill });
    check(
      startResult.i18nKey === 'ui.gm.result.event_started' &&
        startResult.params?.event === EVENTS_CONTENT.drillNameKey,
      `A: gm_result ${JSON.stringify(startResult)}, expected event_started {event: ${EVENTS_CONTENT.drillNameKey}}`,
    );
    for (const [index, joined] of [a, b].entries()) {
      const { zone } = joined;
      await waitFor(
        `${zone.label}: event_state announced`,
        EVENTS_LIMITS.announced,
        () =>
          invasionPhase(zone.eventStates, 'announced', EVENTS_CONTENT.drill, statesBefore[index]),
        () => describeStates(zone.eventStates),
      );
      const running = await waitFor(
        `${zone.label}: event_state running`,
        EVENTS_LIMITS.running,
        () => invasionPhase(zone.eventStates, 'running', EVENTS_CONTENT.drill, statesBefore[index]),
        () => describeStates(zone.eventStates),
      );
      check(
        running.wave === 1 && running.waves === 1,
        `${zone.label}: running wave ${running.wave}/${running.waves}, expected 1/1`,
      );
    }
    const mobs = await waitFor(
      `A sees ${EVENTS_CONTENT.drillMobs} invasion mobs (eventMob)`,
      TIMEOUTS.visibility * 2,
      () => {
        const list = invasionMobs(a!.zone).filter((mob) => !mob.dead);
        return list.length >= EVENTS_CONTENT.drillMobs ? list : undefined;
      },
      () => describeMobs(a!.zone),
    );
    log(`  invasion mobs: ${mobs.map((m) => `#${m.id} @${formatPoint(m)}`).join(', ')}`);

    // 3. Kill XP at factor 1, then at factor 2 -------------------------------------------------
    log('3. whelp 1 at factor 1, A /gm event xp 2, whelp 2 at factor 2');
    const nearest = (list: MobStateView[]) => {
      const own = ownPosition(a!);
      return [...list].sort((m, n) => (own ? distance(own, m) - distance(own, n) : 0))[0]!;
    };
    const first = nearest(mobs);
    const kill1 = await killTogether([a, b], first.id, log);
    check(
      kill1.xp === EVENTS_CONTENT.whelpXp,
      `${kill1.killer.zone.label}: xp_gain ${kill1.xp} for whelp #${first.id}, expected ${EVENTS_CONTENT.whelpXp}`,
    );
    log(`  whelp #${first.id} killed by ${kill1.killer.zone.label}: ${kill1.xp} XP`);
    const xp2 = await gmOk(a.zone, { cmd: 'event_xp', factor: 2 });
    check(xp2.params?.factor === 2, `A: gm_result ${JSON.stringify(xp2)}, expected factor 2`);
    for (const { zone } of [a, b]) {
      await waitFor(
        `${zone.label}: event_state xp_boost running x2`,
        TIMEOUTS.message,
        () => {
          const boost = latestState(zone.eventStates, 'xp_boost');
          return boost?.phase === 'running' && boost.xpFactor === 2 ? true : undefined;
        },
        () => describeStates(zone.eventStates),
      );
    }
    const second = await waitFor(
      'the second whelp is still alive',
      TIMEOUTS.visibility,
      () => invasionMobs(a!.zone).find((mob) => !mob.dead && mob.id !== first.id),
      () => describeMobs(a!.zone),
    );
    const kill2 = await killTogether([a, b], second.id, log);
    check(
      kill2.xp === 2 * EVENTS_CONTENT.whelpXp,
      `${kill2.killer.zone.label}: xp_gain ${kill2.xp} for whelp #${second.id} at x2, expected ${2 * EVENTS_CONTENT.whelpXp}`,
    );
    log(`  whelp #${second.id} killed by ${kill2.killer.zone.label}: ${kill2.xp} XP (x2)`);

    // 4. Success and rewards -------------------------------------------------------------------
    log(
      '4. success: event_progress eligible, exactly one event_reward each, inventory_delta event_reward',
    );
    for (const [index, joined] of [a, b].entries()) {
      const { zone } = joined;
      await waitFor(
        `${zone.label}: event_state success`,
        EVENTS_LIMITS.reward,
        () => invasionPhase(zone.eventStates, 'success', EVENTS_CONTENT.drill, statesBefore[index]),
        () => describeStates(zone.eventStates),
      );
      const reward = await waitFor(
        `${zone.label}: event_reward`,
        EVENTS_LIMITS.reward,
        () => zone.eventRewards[0],
      );
      const problems = rewardProblems(reward, {
        id: EVENTS_CONTENT.drill,
        nameKey: EVENTS_CONTENT.drillNameKey,
        ...EVENTS_CONTENT.reward,
      });
      check(problems.length === 0, `${zone.label}: event_reward: ${problems.join('; ')}`);
      check(
        zone.eventProgress.some((p) => p.id === EVENTS_CONTENT.drill && p.eligible),
        `${zone.label}: no eligible event_progress (${JSON.stringify(zone.eventProgress.slice(-3))})`,
      );
      await waitFor(`${zone.label}: inventory_delta event_reward`, TIMEOUTS.message, () =>
        zone.inventoryDeltas.find((delta) => delta.reason === 'event_reward'),
      );
    }
    await sleep(1_000);
    for (const { zone } of [a, b]) {
      check(
        zone.eventRewards.length === 1,
        `${zone.label}: ${zone.eventRewards.length} event_reward messages, expected 1`,
      );
    }
    log(
      `  rewards: ${EVENTS_CONTENT.reward.xp} XP, ${EVENTS_CONTENT.reward.currency} money for A and B`,
    );

    // 5. Rejoin, no duplicate; ledger ------------------------------------------------------------
    log(
      '5. B leaves and joins again: no second event_reward; inventory ledger has one event_reward row',
    );
    await b.zone.leave();
    b = await join(baseUrl, 'B2', actorB);
    open.push(b.zone);
    await sleep(EVENTS_LIMITS.noDuplicate);
    check(
      b.zone.eventRewards.length === 0,
      `B2: unexpected event_reward ${JSON.stringify(b.zone.eventRewards)}`,
    );
    const ledger = await inventoryCli([
      'ledger',
      actorB.character.name,
      '--limit',
      '100',
      '--json',
    ]);
    const rows = eventRewardCurrencyRows(ledger.stdout);
    check(
      rows.length === 1 && rows[0]?.currencyDelta === EVENTS_CONTENT.reward.currency,
      `inventory ledger B: event_reward currency rows ${JSON.stringify(rows)}, expected one of +${EVENTS_CONTENT.reward.currency}`,
    );

    // 6. CLI start / stop / status ---------------------------------------------------------------
    log('6. CLI events start event.gate_drill, events stop, events status');
    await waitFor(
      'the drill ended after its result display',
      EVENTS_LIMITS.ended,
      () => (invasionActive(a!.zone.eventStates) ? undefined : true),
      () => describeStates(a!.zone.eventStates),
    );
    const cliStatesFrom = a.zone.eventStates.length;
    const start = await eventsCli([
      'start',
      EVENTS_CONTENT.drill,
      '--wait',
      String(EVENTS_LIMITS.cliWaitS),
      '--operator',
      'e2e',
    ]);
    check(cliSaidOk(start.stdout), `events start: ${redactSecrets(start.stdout.slice(-300))}`);
    await waitFor(
      'A: event_state announced after the CLI start',
      EVENTS_LIMITS.announced,
      () => invasionPhase(a!.zone.eventStates, 'announced', EVENTS_CONTENT.drill, cliStatesFrom),
      () => describeStates(a!.zone.eventStates),
    );
    const stop = await eventsCli([
      'stop',
      '--wait',
      String(EVENTS_LIMITS.cliWaitS),
      '--operator',
      'e2e',
    ]);
    check(cliSaidOk(stop.stdout), `events stop: ${redactSecrets(stop.stdout.slice(-300))}`);
    for (const { zone } of [a, b]) {
      await waitFor(
        `${zone.label}: event_state ended (stopped)`,
        EVENTS_LIMITS.announced,
        () => {
          const state = latestState(zone.eventStates, 'invasion');
          return state?.phase === 'ended' && state.outcome === 'stopped' ? true : undefined;
        },
        () => describeStates(zone.eventStates),
      );
    }
    const status = await eventsCli(['status']);
    check(
      /effective xp factor: x2 \(manual\)/.test(status.stdout),
      `events status: ${status.stdout.slice(-400)}`,
    );

    for (const zone of open) {
      check(
        zone.errors.length === 0,
        `${zone.label}: error messages ${JSON.stringify(zone.errors)}`,
      );
    }
    log(`events: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    // 7. Cleanup: never leave a boost, an invasion or a GM role behind ----------------------------
    const zone = a?.zone;
    if (zone && zone.leftWith === undefined) {
      await gm(zone, { cmd: 'event_xp', factor: null }).catch(() => undefined);
      if (invasionActive(zone.eventStates))
        await gm(zone, { cmd: 'event_stop' }).catch(() => undefined);
    } else {
      await eventsCli(['xp', 'off', '--wait', '15', '--operator', 'e2e'], {
        allowFailure: true,
      }).catch(() => undefined);
    }
    if (roleGranted && actorA) {
      await runModerationCli(['role', actorA.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: role reset failed: ${describeError(error)}`),
      );
    }
    for (const open1 of open) await open1.leaveQuietly();
  }
}
