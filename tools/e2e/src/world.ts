/**
 * M6.2 end-to-end scenario `world` through the public entrypoint (docs/milestones/M6.2.md §13.2,
 * ADR 0040): the acceptance walk of the 1 km world.
 *
 * 1. A fresh verified warden joins: `discoveries.waystones` is exactly `['lipovec', 'kotvin']`.
 * 2. It runs the Lipovská stezka out of the valley through Potoční soutěska to Návrší and on to
 *    Rákosná (`move_to` hops of ≤ 60 m, partial paths continued): `discovery_found` for `navrsi`
 *    and `rakosna`.
 * 3. On along the Pobřežní cesta to Sedlo: the position lies in the `highland` region (levels
 *    12–16) and `discovery_found sedlo` arrives.
 * 4. `waystone_travel {to: 'rakosna'}` → a 4 s channel (`travel_state`), then the arrival within
 *    the 2–4 m landing ring; at once `waystone_travel {to: 'lipovec'}` → `travel_rejected
 *    cooldown` with the seconds left.
 * 5. Leave and rejoin: `discoveries` lists `lipovec, navrsi, rakosna, sedlo` exactly once each and
 *    the character stands at Rákosná; no `discovery_found` is repeated.
 * 6. `waystone_travel {to: 'lipovec'}` works again (the cooldown is not persisted): arrival at
 *    Lipovec.
 * 7. A death on the way fails with a clear message (a mob area too close to the road).
 *
 * Never logs credentials. Needs a fresh character (it walks from the spawn).
 */
import { API_ROUTES, MetaResponseSchema, PROTOCOL_VERSION } from '@ronnage/protocol';
import { E2eError, check, sleep, waitFor } from './assert';
import { TIMEOUTS, e2ePassword } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, requestMove, type Actor, type Joined } from './m2';
import { describeMobs, describeOwn, ownDead } from './m3';
import { distance, formatPoint, pathEnd, walkTimeoutMs, type Point } from './movement';
import {
  WORLD_CONTENT,
  WORLD_LIMITS,
  WORLD_ROUTES,
  arrivalProblem,
  channelProblem,
  densifyRoute,
  discoveriesProblem,
  freshWorldPlayer,
  inRect,
  nudges,
  standPoint,
  type WorldStone,
} from './world-scenario';
import type { ZoneClient } from './zone';

function diedMessage(joined: Joined, where: string): E2eError {
  return new E2eError(
    `${joined.zone.label} died ${where} (${describeOwn(joined)}); a mob area too close to the ` +
      `road? (M6.2 §3.9: ≥ 20 m from every road centreline). ${describeMobs(joined.zone)}`,
  );
}

/**
 * Runs to `target`: repeats `move_to` (run) until the character stands within
 * `WORLD_LIMITS.reachM` (a partial path stops short: the next request continues), nudging the
 * target around when the server says it is blocked or unreachable.
 */
async function runTo(joined: Joined, target: Point, log: (line: string) => void): Promise<void> {
  const { zone } = joined;
  let candidates: Point[] = [target];
  let attempts = 0;
  while (attempts < WORLD_LIMITS.attemptsPerWaypoint) {
    if (ownDead(joined)) throw diedMessage(joined, `on the way to ${formatPoint(target)}`);
    const here = ownPosition(joined);
    check(here, `${zone.label}: own player missing from the state`);
    if (distance(here, target) <= WORLD_LIMITS.reachM) return;
    const goal = candidates[0] ?? target;
    attempts++;
    const answer = await requestMove(joined, goal, true);
    if (answer.rejected) {
      const reason = answer.rejected.reason;
      if (reason === 'immobile') throw diedMessage(joined, `before ${formatPoint(goal)}`);
      if (reason === 'busy') {
        await sleep(500);
        continue;
      }
      if (candidates.length === 1 && (reason === 'blocked' || reason === 'unreachable')) {
        candidates = nudges(target, WORLD_LIMITS.nudgeRadiiM);
        log(`    ${formatPoint(goal)} ${reason}: trying nearby points`);
        continue;
      }
      candidates.shift();
      if (candidates.length === 0) {
        throw new E2eError(
          `${zone.label}: move_to ${formatPoint(goal)} refused (${reason}) at ${describeOwn(joined)}`,
        );
      }
      continue;
    }
    const path = answer.path;
    check(path, `${zone.label}: no path for move_to ${formatPoint(goal)}`);
    const end = pathEnd(path.points);
    await waitFor(
      `${zone.label} runs to ${formatPoint(end)}`,
      walkTimeoutMs(path, TIMEOUTS.walkSlack),
      () => {
        if (ownDead(joined)) return true;
        const own = ownPosition(joined);
        return own && !own.moving && distance(own, end) <= 0.2 ? true : undefined;
      },
      () => describeOwn(joined),
    );
    if (ownDead(joined)) throw diedMessage(joined, `running to ${formatPoint(end)}`);
    // A nudged goal reached: close enough to the waypoint for the next hop.
    if (goal !== target) return;
  }
  const own = ownPosition(joined);
  throw new E2eError(
    `${zone.label}: could not reach ${formatPoint(target)} in ${WORLD_LIMITS.attemptsPerWaypoint} ` +
      `move_to attempts (at ${own ? formatPoint(own) : '?'})`,
  );
}

async function runRoute(
  joined: Joined,
  route: readonly Point[],
  log: (line: string) => void,
): Promise<void> {
  const from = ownPosition(joined);
  check(from, `${joined.zone.label}: own player missing from the state`);
  for (const hop of densifyRoute(from, route, WORLD_LIMITS.hopM)) await runTo(joined, hop, log);
}

/** Walks to a stone's stand point and waits for its `discovery_found`. */
async function discoverStone(
  joined: Joined,
  stone: WorldStone,
  route: readonly Point[],
  log: (line: string) => void,
): Promise<void> {
  const { zone } = joined;
  const at = WORLD_CONTENT.waystones[stone];
  const before = zone.discoveryFound.length;
  await runRoute(joined, [...route, standPoint(at)], log);
  const found = await waitFor(
    `${zone.label}: discovery_found ${stone}`,
    WORLD_LIMITS.discovery,
    () => zone.discoveryFound.slice(before).find((d) => d.kind === 'waystone' && d.id === stone),
    () =>
      `at ${describeOwn(joined)}, found so far ${JSON.stringify(zone.discoveryFound.slice(before))}`,
  );
  check(found.xp === 0, `${zone.label}: waystone ${stone} granted ${found.xp} XP, expected 0`);
  const landmarks = zone.discoveryFound
    .slice(before)
    .filter((d) => d.kind === 'landmark')
    .map((d) => `${d.id} (+${d.xp} XP)`);
  log(
    `  discovery_found ${stone} at ${formatPoint(ownPosition(joined) ?? at)}` +
      (landmarks.length ? `; on the way also ${landmarks.join(', ')}` : ''),
  );
}

/** Waits until no own combat event happened for `out_of_combat_s` (travel refuses in combat). */
async function waitOutOfCombat(zone: ZoneClient): Promise<void> {
  const last = zone.lastOwnCombatAt;
  if (last === undefined) return;
  const wait = last + WORLD_LIMITS.outOfCombat - Date.now();
  if (wait > 0) await sleep(wait);
}

/** `waystone_travel` → channel → arrival within the landing ring of `to`. */
export async function travel(
  joined: Joined,
  to: WorldStone,
  log: (line: string) => void,
): Promise<void> {
  const { zone } = joined;
  await waitOutOfCombat(zone);
  const statesBefore = zone.travelStates.length;
  const rejectionsBefore = zone.travelRejections.length;
  zone.waystoneTravel(to);
  const start = await waitFor(
    `${zone.label}: travel_state channel to ${to}`,
    TIMEOUTS.message,
    () => {
      const rejected = zone.travelRejections[rejectionsBefore];
      if (rejected) {
        throw new E2eError(
          `${zone.label}: waystone_travel ${to} refused: ${JSON.stringify(rejected)}`,
        );
      }
      return zone.travelStates.slice(statesBefore).find((s) => s.message.to === to);
    },
    () => `travel_state log ${JSON.stringify(zone.travelStates.slice(statesBefore))}`,
  );
  const problem = channelProblem(start.message, to, WORLD_CONTENT.channelS);
  check(problem === null, `${zone.label}: channel to ${to}: ${problem ?? ''}`);
  const end = await waitFor(
    `${zone.label}: travel_state arrived at ${to}`,
    WORLD_CONTENT.channelS * 1000 + WORLD_LIMITS.channelSlack,
    () =>
      zone.travelStates
        .slice(statesBefore)
        .find((s) => s.message.to === null && s.message.reason !== undefined),
    () => `travel_state log ${JSON.stringify(zone.travelStates.slice(statesBefore))}`,
  );
  check(
    end.message.reason === 'arrived',
    `${zone.label}: channel to ${to} ended ${String(end.message.reason)} (${describeOwn(joined)})`,
  );
  check(
    Math.abs(end.message.cooldownMs - WORLD_CONTENT.cooldownS * 1000) <= 200,
    `${zone.label}: cooldown after the arrival ${end.message.cooldownMs} ms, expected ${WORLD_CONTENT.cooldownS} s`,
  );
  const channelMs = end.atMs - start.atMs;
  const stone = WORLD_CONTENT.waystones[to];
  const landed = await waitFor(
    `${zone.label}: own position at ${to}`,
    TIMEOUTS.visibility,
    () => {
      const own = ownPosition(joined);
      return own &&
        arrivalProblem(own, stone, WORLD_CONTENT.arrivalRing.max, WORLD_LIMITS.arrivalSlackM) ===
          null
        ? own
        : undefined;
    },
    () =>
      arrivalProblem(
        ownPosition(joined),
        stone,
        WORLD_CONTENT.arrivalRing.max,
        WORLD_LIMITS.arrivalSlackM,
      ) ?? '',
  );
  log(
    `  channel ${(channelMs / 1000).toFixed(1)} s → arrived at ${formatPoint(landed)} ` +
      `(${distance(landed, stone).toFixed(2)} m from the ${to} stone)`,
  );
}

async function rejoin(
  baseUrl: string,
  actor: Actor,
  previous: ZoneClient,
  open: ZoneClient[],
): Promise<Joined> {
  await previous.leave();
  // The save on leave finishes before the character list / the next join (CharacterSaveBarrier).
  await sleep(500);
  const joined = await join(baseUrl, 'W2', actor);
  open.push(joined.zone);
  return joined;
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runWorld(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const started = Date.now();

  log(`world: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Fresh verified account, join, discoveries = known by default --------------------------
    log('1. fresh account W (warden, verified through the mail sink), join, discoveries');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const actor = await prepareActor(http, freshWorldPlayer(), password, log);
    let w = await join(baseUrl, 'W', actor);
    open.push(w.zone);
    check(
      w.zone.welcome?.zone.width === WORLD_CONTENT.zoneSizeM.width &&
        w.zone.welcome.zone.depth === WORLD_CONTENT.zoneSizeM.depth,
      `W: welcome zone ${w.zone.welcome?.zone.width}×${w.zone.welcome?.zone.depth} m, expected ${WORLD_CONTENT.zoneSizeM.width}×${WORLD_CONTENT.zoneSizeM.depth} m`,
    );
    const first = await waitFor(
      'W: discoveries after self',
      TIMEOUTS.message,
      () => w.zone.discoveries,
    );
    const firstProblem = discoveriesProblem(first, WORLD_CONTENT.knownByDefault);
    check(firstProblem === null, `W: first discoveries: ${firstProblem ?? ''}`);
    check(
      w.zone.travelStates.length >= 1 && w.zone.travelStates[0]?.message.to === null,
      `W: travel_state after self ${JSON.stringify(w.zone.travelStates)}`,
    );
    log(`  discoveries ${JSON.stringify(first)}, idle travel_state`);

    // 2. Lipovská stezka to Návrší and Rákosná ---------------------------------------------
    log('2. run the Lipovská stezka: Lipovec → Potoční soutěska → Návrší → Rákosná');
    await discoverStone(w, 'navrsi', WORLD_ROUTES.toNavrsi, log);
    await discoverStone(w, 'rakosna', WORLD_ROUTES.toRakosna, log);

    // 3. Pobřežní cesta to Sedlo (highland, levels 12–16) ------------------------------------
    log('3. run the Pobřežní cesta to Sedlo (highland region)');
    await discoverStone(w, 'sedlo', WORLD_ROUTES.toSedlo, log);
    const atSedlo = ownPosition(w);
    check(
      atSedlo && inRect(atSedlo, WORLD_CONTENT.highland),
      `W: at Sedlo ${atSedlo ? formatPoint(atSedlo) : '?'} is not inside the highland region`,
    );
    log(
      `  ${formatPoint(atSedlo)} lies in highland (levels ${WORLD_CONTENT.highland.min}–${WORLD_CONTENT.highland.max})`,
    );

    // 4. Travel to Rákosná, then the cooldown refusal ----------------------------------------
    log('4. waystone_travel sedlo → rakosna, then at once rakosna → lipovec (cooldown)');
    await travel(w, 'rakosna', log);
    const rejectionsBefore = w.zone.travelRejections.length;
    const seq = w.zone.waystoneTravel('lipovec');
    const refused = await waitFor(
      'W: travel_rejected cooldown',
      TIMEOUTS.message,
      () => w.zone.travelRejections[rejectionsBefore],
      () => `travel_state log ${JSON.stringify(w.zone.travelStates.slice(-3))}`,
    );
    check(
      refused.reason === 'cooldown' && refused.i18nKey === 'error.travel_cooldown',
      `W: travel right after the arrival answered ${JSON.stringify(refused)}, expected cooldown`,
    );
    const seconds = refused.params?.seconds ?? -1;
    check(
      seconds >= 1 && seconds <= WORLD_CONTENT.cooldownS,
      `W: cooldown seconds ${seconds}, expected 1..${WORLD_CONTENT.cooldownS}`,
    );
    check(
      refused.seq === undefined || refused.seq === seq,
      `W: travel_rejected seq ${String(refused.seq)}, sent ${seq}`,
    );
    log(`  travel_rejected {cooldown, seconds: ${seconds}}`);

    // 4b. The stone of Zvěd Vít (M6.4) ----------------------------------------------------------
    log('4b. over Rákosný most to the stone of Rákosná jih');
    await discoverStone(w, 'rakosna_south', WORLD_ROUTES.toRakosnaSouth, log);

    // 5. Relog: discoveries exactly once, position at Rákosná jih --------------------------------
    log('5. leave and rejoin: discoveries exactly once each, still at Rákosná jih');
    const foundBefore = w.zone.discoveryFound.length;
    w = await rejoin(baseUrl, actor, w.zone, open);
    const again = await waitFor(
      'W2: discoveries after the rejoin',
      TIMEOUTS.message,
      () => w.zone.discoveries,
    );
    const expected = ['kotvin', 'lipovec', 'navrsi', 'rakosna', 'rakosna_south', 'sedlo'];
    const againProblem = discoveriesProblem(again, expected);
    check(againProblem === null, `W2: discoveries after the rejoin: ${againProblem ?? ''}`);
    const here = ownPosition(w);
    check(
      here && distance(here, WORLD_CONTENT.waystones.rakosna_south) <= WORLD_LIMITS.rejoinNearM,
      `W2: after the rejoin at ${here ? formatPoint(here) : '?'}, expected near the stone of Rákosná jih`,
    );
    await sleep(1_000);
    check(
      w.zone.discoveryFound.length === 0,
      `W2: discovery_found repeated after the rejoin ${JSON.stringify(w.zone.discoveryFound)} (before: ${foundBefore})`,
    );
    log(`  discoveries ${JSON.stringify(again.waystones)}, at ${formatPoint(here)}`);

    // 6. Travel to Lipovec (cooldown not persisted) ---------------------------------------
    log('6. waystone_travel rakosna_south → lipovec (the cooldown did not survive the relog)');
    await travel(w, 'lipovec', log);

    log(`world: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    for (const zone of open) await zone.leave().catch(() => {});
  }
}
