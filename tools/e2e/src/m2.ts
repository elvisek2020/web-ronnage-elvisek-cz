/**
 * M2 end-to-end scenario through the public entrypoint (docs/milestones/M2.md §8.3): blocked and
 * snapped click targets, owner-only `path`, AOI visibility (a player walking > 1 AOI cell away
 * disappears from the other client's state while `playerCount` still counts him) and position
 * persistence on leave. Uses the fixed coordinates of M2.md §4.4 on zone.greenhollow.
 * Pure of console output; fails fast with a descriptive E2eError. Never logs credentials.
 */
import {
  API_ROUTES,
  MOVE_REJECT_REASONS,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type CharacterSummary,
  type MoveRejectedMessage,
  type PathMessage,
} from '@ronnage/protocol';
import { ensureCharacter, loginOrRegister, type E2eSession } from './api';
import { E2eError, check, sleep, waitFor } from './assert';
import { E2E_M2_PLAYERS, TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { distance, formatPoint, pathEnd, walkTimeoutMs, type Point, walkGoal } from './movement';
import { joinOptions, joinZone, type ZoneClient } from './zone';

/** Fixed points of zone.greenhollow (M2.md §4.4); generator, content and this scenario agree. */
export const M2_POINTS = {
  /** Market square: player spawn (60, 140) and a free spot next to it. */
  spawn: { x: 60, z: 140 },
  nearSpawn: { x: 64, z: 140 },
  /** Centre of house H1: blocked, no walkable cell within 2 m (the snap radius). */
  houseH1: { x: 36, z: 111 },
  /** Just inside H1's south wall; the nearest walkable cell centre is `snappedH1`. */
  insideH1: { x: 36.1, z: 115.8 },
  snappedH1: { x: 36.25, z: 116.25 },
  /** East of the gate, AOI cell (3, 4), > 2 m inside it; the spawn is in cell (1, 4). */
  beyondAoi: { x: 104, z: 136 },
  /** Rocky slope, 192 m in a straight line from the spawn: a long walk since M4.15 (ADR 0048). */
  farAway: { x: 230, z: 230 },
} as const satisfies Record<string, Point>;

/** Arrival: own position within this distance of the path's last point. */
const ARRIVAL_TOLERANCE_M = 0.1;
/** Persisted position after leave + rejoin (quantised state, ~1.6 cm steps). */
const PERSIST_TOLERANCE_M = 0.05;
/** Snapped target vs. the expected cell centre. */
const SNAP_TOLERANCE_M = 0.01;
/** Normalisation skips a walk when the character already stands this close (M2.md §8.3). */
const NORMALISE_RADIUS_M = 1;

export interface Actor {
  player: E2ePlayer;
  session: E2eSession;
  character: CharacterSummary;
}

export interface Joined {
  zone: ZoneClient;
  self: number;
}

/** Own position as the client sees it, or undefined before the own player is in the state. */
export function ownPosition(joined: Joined): (Point & { moving: boolean }) | undefined {
  const own = joined.zone.player(joined.self);
  return own ? { x: own.x, z: own.z, moving: own.moving } : undefined;
}

export async function prepareActor(
  http: E2eHttp,
  player: E2ePlayer,
  password: string,
  log: (line: string) => void,
): Promise<Actor> {
  const session = await loginOrRegister(http, player, password, log);
  const character = await ensureCharacter(http, session, player, log);
  return { player, session, character };
}

export async function join(baseUrl: string, label: string, actor: Actor): Promise<Joined> {
  const zone = await joinZone(
    baseUrl,
    label,
    joinOptions(actor.session.accessToken, actor.character.id),
  );
  const { welcome, self } = await zone.ready();
  check(
    welcome.protocolVersion === PROTOCOL_VERSION,
    `${label}: welcome.protocolVersion ${welcome.protocolVersion}, expected ${PROTOCOL_VERSION}`,
  );
  check(
    typeof welcome.playerSpeedMps === 'number' && welcome.playerSpeedMps > 0,
    `${label}: welcome.playerSpeedMps ${String(welcome.playerSpeedMps)} is not a positive speed`,
  );
  await waitFor(
    `${label} sees its own player`,
    TIMEOUTS.visibility,
    () => zone.player(self),
    () => zone.describe(),
  );
  return { zone, self };
}

/**
 * Sends `move_to` (M4.5: with `run` when given) and waits for the answer to exactly this request
 * (`path` or `move_rejected` with its seq).
 */
export async function requestMove(
  joined: Joined,
  target: Point,
  run?: boolean,
): Promise<{ seq: number; path?: PathMessage; rejected?: MoveRejectedMessage }> {
  const { zone } = joined;
  const seq = zone.moveTo(target.x, target.z, run);
  const askedAt = Date.now();
  return waitFor(
    `${zone.label} gets path or move_rejected for move_to ${formatPoint(target)} (seq ${seq})`,
    TIMEOUTS.message,
    () => {
      // M4.5: a re-timed path (`retimed: true`) repeats the seq of the plan it re-times, and so
      // does the next leg of a long walk (M4.15, `extended: true`).
      const path = zone.paths.find(
        (p) => p.seq === seq && p.retimed !== true && p.extended !== true,
      );
      if (path) return { seq, path };
      const rejected = zone.moveRejections.find((r) => r.seq === seq);
      if (rejected) return { seq, rejected };
      // M6.4: a hit in the tick of the request ends the running at once, then only the re-timed path is sent.
      const later = Date.now() - askedAt > 1_000 && zone.paths.find((p) => p.seq === seq);
      return later ? { seq, path: later } : undefined;
    },
    () => {
      const own = ownPosition(joined);
      const last = zone.paths.at(-1);
      return (
        `at ${own ? formatPoint(own) : '?'} moving ${own?.moving}, last path ${last?.seq} (${last?.speed} m/s), ` +
        `last refusal ${JSON.stringify(zone.moveRejections.at(-1))}, route_ended ${JSON.stringify(zone.routeEnds.at(-1))}, ` +
        `errors ${JSON.stringify(zone.errors)}`
      );
    },
  );
}

/** Waits until the character stands at the path's last point (own `moving` false). */
async function walkAlong(joined: Joined, path: PathMessage): Promise<Point> {
  const end = walkGoal(path);
  return waitFor(
    `${joined.zone.label} arrives at ${formatPoint(end)}`,
    walkTimeoutMs(path, TIMEOUTS.walkSlack),
    () => {
      const own = ownPosition(joined);
      return own && !own.moving && distance(own, end) <= ARRIVAL_TOLERANCE_M ? own : undefined;
    },
    () => {
      const own = ownPosition(joined);
      return own ? `${formatPoint(own)}, moving ${own.moving}` : 'own player not in the state';
    },
  );
}

/** M2.md §8.3 helper: move_to with a fresh seq, expect a path, wait for the arrival. */
async function walkTo(joined: Joined, target: Point): Promise<PathMessage> {
  const answer = await requestMove(joined, target);
  if (answer.rejected) {
    throw new E2eError(
      `${joined.zone.label}: move_to ${formatPoint(target)} rejected (${answer.rejected.reason}); ` +
        'stale positions from an aborted run? Use a fresh database or move the character back by hand',
    );
  }
  const path = answer.path as PathMessage;
  await walkAlong(joined, path);
  return path;
}

/** Walks to `target` unless the character already stands within NORMALISE_RADIUS_M of it. */
async function normalise(
  joined: Joined,
  target: Point,
  log: (line: string) => void,
): Promise<void> {
  const own = ownPosition(joined);
  check(own, `${joined.zone.label}: own player missing from the state`);
  if (distance(own, target) <= NORMALISE_RADIUS_M) {
    log(`  ${joined.zone.label} already at ${formatPoint(own)}`);
    return;
  }
  await walkTo(joined, target);
  log(`  ${joined.zone.label} walked ${formatPoint(own)} -> ${formatPoint(target)}`);
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runM2(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const track = (joined: Joined): Joined => {
    open.push(joined.zone);
    return joined;
  };

  log(`m2: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Accounts, characters, join -------------------------------------------------------
    log('1. accounts C and D, characters, join');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const c = await prepareActor(http, E2E_M2_PLAYERS.c, password, log);
    const d = await prepareActor(http, E2E_M2_PLAYERS.d, password, log);
    let zoneC = track(await join(baseUrl, 'C', c));
    const zoneD = track(await join(baseUrl, 'D', d));
    check(zoneC.self !== zoneD.self, `C and D got the same entity id ${zoneC.self}`);

    // 2. Normalise the start positions (they persist between runs) -------------------------
    log('2. normalise positions');
    await normalise(zoneC, M2_POINTS.nearSpawn, log);
    await normalise(zoneD, M2_POINTS.spawn, log);
    const dPathsBefore = zoneD.zone.paths.length;

    // 3. Click into a house: blocked, no path ----------------------------------------------
    log('3. move_to into house H1 -> move_rejected blocked');
    const blocked = await requestMove(zoneC, M2_POINTS.houseH1);
    check(
      blocked.rejected,
      `C: move_to ${formatPoint(M2_POINTS.houseH1)} got a path ending at ` +
        `${blocked.path ? formatPoint(pathEnd(blocked.path.points)) : '?'}, expected move_rejected blocked`,
    );
    check(
      blocked.rejected.reason === 'blocked',
      `C: move_rejected reason ${blocked.rejected.reason}, expected blocked`,
    );
    check(
      blocked.rejected.i18nKey === MOVE_REJECT_REASONS.blocked.i18nKey,
      `C: move_rejected i18nKey ${blocked.rejected.i18nKey}, expected ${MOVE_REJECT_REASONS.blocked.i18nKey}`,
    );
    await sleep(TIMEOUTS.noPath);
    check(
      !zoneC.zone.paths.some((p) => p.seq === blocked.seq),
      `C: got a path for the rejected move_to (seq ${blocked.seq})`,
    );

    // 3b. M4.15 (ADR 0048): a far click is a long walk; `stop` ends it with its route ----------
    log('3b. move_to far away -> path with a route; stop ends the whole walk');
    const far = await requestMove(zoneC, M2_POINTS.farAway);
    check(
      far.path?.route,
      `C: move_to ${formatPoint(M2_POINTS.farAway)} answered ` +
        `${far.rejected ? `move_rejected ${far.rejected.reason}` : 'with a path without a route'}, expected a long walk`,
    );
    check(
      far.path.partial === undefined && far.path.route.remainingM > 190,
      `C: long walk ${JSON.stringify(far.path.route)}, partial ${String(far.path.partial)}`,
    );
    zoneC.zone.stop();
    await sleep(TIMEOUTS.noPath);
    const stopped = ownPosition(zoneC);
    await sleep(TIMEOUTS.noPath);
    const still = ownPosition(zoneC);
    check(
      stopped && still && !still.moving && distance(still, stopped) <= ARRIVAL_TOLERANCE_M,
      `C: walks on after stop (${still ? formatPoint(still) : 'not in the state'})`,
    );
    check(zoneC.zone.routeEnds.length === 0, 'C: route_ended after an own stop');

    // 4. Click just inside the wall: snapped to the nearest walkable cell -------------------
    log('4. move_to inside the wall of H1 -> snapped path');
    const snapped = await requestMove(zoneC, M2_POINTS.insideH1);
    check(
      snapped.path,
      `C: move_to ${formatPoint(M2_POINTS.insideH1)} rejected (${snapped.rejected?.reason}), expected a snapped path`,
    );
    const snapEnd = pathEnd(snapped.path.points);
    check(
      Math.abs(snapEnd.x - M2_POINTS.snappedH1.x) <= SNAP_TOLERANCE_M &&
        Math.abs(snapEnd.z - M2_POINTS.snappedH1.z) <= SNAP_TOLERANCE_M,
      `C: path ends at ${formatPoint(snapEnd)}, expected the snapped cell centre ${formatPoint(M2_POINTS.snappedH1)}`,
    );
    await walkAlong(zoneC, snapped.path);
    log(`  C walked to ${formatPoint(snapEnd)} (${snapped.path.points.length / 2} points)`);

    // 5. AOI: walk out of D's area of interest ---------------------------------------------
    log('5. C walks beyond the AOI of D');
    await waitFor(
      'D sees C',
      TIMEOUTS.visibility,
      () => zoneD.zone.player(zoneC.self),
      () => zoneD.zone.describe(),
    );
    await walkTo(zoneC, M2_POINTS.beyondAoi);
    await waitFor(
      `D no longer sees C at ${formatPoint(M2_POINTS.beyondAoi)}`,
      TIMEOUTS.visibility,
      () => zoneD.zone.player(zoneC.self) === undefined,
      () => zoneD.zone.describe(),
    );
    check(zoneD.zone.player(zoneD.self), 'D: own player vanished from its own state');
    const total = zoneD.zone.state?.playerCount ?? 0;
    check(total >= 2, `D: playerCount ${total}, expected it to still count C and D`);
    log(`  ${zoneD.zone.describe()}, playerCount ${total}`);

    // 6. Leave + rejoin: position persisted --------------------------------------------------
    log('6. C leaves and rejoins at the walked position');
    await zoneC.zone.leave();
    zoneC = track(await join(baseUrl, 'C (rejoin)', c));
    const rejoined = ownPosition(zoneC);
    check(rejoined, 'C (rejoin): own player missing from the state');
    check(
      distance(rejoined, M2_POINTS.beyondAoi) <= PERSIST_TOLERANCE_M,
      `C (rejoin): position ${formatPoint(rejoined)}, expected the saved ${formatPoint(M2_POINTS.beyondAoi)}` +
        ' (the rejoin follows the leave at once, like a quick "Vstoupit znovu": the server must not' +
        ' load the character before the save of its despawn tick finished)',
    );

    // 7. Walk back: D sees C again -----------------------------------------------------------
    log('7. C walks back into the AOI of D');
    await walkTo(zoneC, M2_POINTS.nearSpawn);
    await waitFor(
      'D sees C again',
      TIMEOUTS.visibility,
      () => zoneD.zone.player(zoneC.self),
      () => zoneD.zone.describe(),
    );
    check(
      zoneD.zone.paths.length === dPathsBefore,
      `D received ${zoneD.zone.paths.length - dPathsBefore} path message(s) for C's moves (owner only)`,
    );
    for (const joined of [zoneC, zoneD]) {
      check(
        joined.zone.errors.length === 0,
        `${joined.zone.label}: unexpected error messages ${JSON.stringify(joined.zone.errors)}`,
      );
    }

    // 8. Both leave -------------------------------------------------------------------------
    log('8. C and D leave');
    await zoneC.zone.leave();
    await waitFor(
      'D sees C removed',
      TIMEOUTS.visibility,
      () => zoneD.zone.player(zoneC.self) === undefined,
      () => zoneD.zone.describe(),
    );
    await zoneD.zone.leave();
  } finally {
    await Promise.all(open.map((zone) => zone.leaveQuietly()));
  }
}
