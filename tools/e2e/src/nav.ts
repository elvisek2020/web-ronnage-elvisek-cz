/**
 * M4.5 end-to-end scenario `nav` through the public entrypoint (docs/milestones/M4.5.md §12.2,
 * ADR 0016): running and the server side of the orientation features.
 *
 * 1. A fresh verified rune mage joins and gets `run_state {run: false, locked: false}`.
 * 2. `set_run {run: true}` -> `run_state {run: true, locked: false}`.
 * 3. `move_to {run: true}` from the spawn -> `path.speed` = walk speed × run factor (both from
 *    `welcome`, `run-speed.ts`; 5 × 1.8 = 9 m/s with the current balance).
 * 4. `set_run {run: false}` while walking -> `path {retimed: true}` with the same seq, the walking
 *    speed, the current position first and the same last point (no new A*).
 * 5. In the beginner meadow it attacks a passive mob: the first own swing locks running
 *    (`run_state.locked`), the mob's `targetId` is the own entity while it fights back, every
 *    beginner mob has `aggressive: false`; right after the kill `move_to {run: true}` still walks.
 * 6. `regen.fight_over_s` + 1.5 s after the killing swing the server pushes `locked: false` and
 *    `move_to {run: true}` runs again.
 * 7. `move_to` to a point 60 m away diagonally (a far click on the ground or, in super mode, into the atlas)
 *    gets a path, not `too_far`.
 * 8. The built client bundle carries the world guide (areas with level ranges, con bands) and the
 *    settings key (skipped under the Vite dev server, like `shell`).
 *
 * Uses the fixed coordinates of zone.greenhollow (docs/maps.md, content/zones/greenhollow.yaml).
 * Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  API_ROUTES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type MobStateView,
  type PathMessage,
  type RunStateMessage,
} from '@ronnage/protocol';
import { E2eError, check, describeError, sleep, waitFor } from './assert';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, requestMove, type Joined } from './m2';
import { describeMobs, describeOwn, ownDead, walkRoute } from './m3';
import { fightMob } from './m4';
import { distance, formatPoint, pathEnd, type Point } from './movement';
import { PLAY_CONTENT, PLAY_POINTS, pickBeginnerMob } from './play';
import { describeRunSpeeds, runSpeedsOf, type RunSpeeds } from './run-speed';
import type { ZoneClient } from './zone';

/**
 * Content the scenario relies on (content/balance.yaml `movement`, M4.5.md §5.1). The walking
 * speed and the run factor are not here: they come from the server's `welcome` (`runSpeedsOf`).
 */
export const NAV_CONTENT = {
  /** balance.regen.fight_over_s: the only mob in the fight is dead, so the run lock ends this early. */
  fightOverS: 1.5,
  /** Radius of minimap zoom step 2 (`MINIMAP_ZOOM_RADII_M[2]` in the client settings). */
  minimapRadiusM: 60,
  /** Speeds are compared with this tolerance (m/s). */
  speedEpsilon: 1e-6,
} as const;

/** Fixed points of zone.greenhollow used by `nav` (checked on the real nav grid at design time). */
export const NAV_POINTS = {
  spawn: PLAY_POINTS.spawn,
  /** Just outside the town gate, ≈ 44 m from the spawn: long enough to switch speed mid-path. */
  outsideGate: { x: 104, z: 136 },
  /** Centre of the beginner meadow, start of the far `move_to`. */
  meadow: PLAY_POINTS.meadow,
  /**
   * 60 m north-west of the meadow centre (bearing 315°), walkable, straight path ≈ 60 m: a click
   * on the rim of the minimap at zoom step 2.
   */
  minimapTarget: { x: 40.6, z: 33.6 },
  /** M4.15: the waystone `hlaska`, about 1 km from the meadow (a click on the world map). */
  farStone: { x: 830, z: 762 },
} as const satisfies Record<string, Point>;

/** Routes as waypoint lists (each leg below `max_target_distance_m`, 80 m). */
export const NAV_ROUTES = {
  gateToMeadow: [PLAY_POINTS.northPath, PLAY_POINTS.meadow],
} as const satisfies Record<string, readonly Point[]>;

/** Timeouts of the scenario (ms). */
export const NAV_LIMITS = {
  /** The whole scenario. */
  budget: 300_000,
  /** `run_state` after `self` (§12.2 step 1). */
  firstRunState: 2_000,
  /** Walking time before the mid-path walk/run switch. */
  switchAfter: 600,
  /** Unlock: `fightOverS` plus this slack after the last own swing. */
  unlockSlack: 1_500,
  /** One fight (as in `play`). */
  fight: 60_000,
  /** A living beginner mob shows up in view. */
  findMob: 20_000,
  /** Fights tried until the mob was seen targeting the own character. */
  maxFights: 4,
  /** How long the retimed path's first point may lie from the decoded own position (m). */
  retimeStartToleranceM: 1,
  /** M4.15: two next legs of the long walk (about 46 m each while running at 9 m/s). */
  farLegs: 30_000,
  /** M4.15: no next leg may arrive this long after `stop`. */
  afterStop: 1_500,
} as const;

const BEGINNER_MOBS: readonly string[] = PLAY_CONTENT.beginnerMobs;

/** Letters for generated character names (letters only, balance.character.name). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** A fresh rune mage on the reserved `.test` domain ("Bezec" + 8 letters). Password never printed. */
export function freshNavPlayer(random: (n: number) => number = randomInt): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += NAME_LETTERS[random(NAME_LETTERS.length)];
  return {
    label: 'N',
    email: `e2e-nav-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Bezec${suffix}`,
    classId: 'class.rune_mage',
  };
}

/** Whether a speed equals `expected` within `NAV_CONTENT.speedEpsilon`. Pure. */
export function speedIs(speed: number, expected: number): boolean {
  return Math.abs(speed - expected) <= NAV_CONTENT.speedEpsilon;
}

/** Whether a `run_state` equals `{run, locked}`. Pure. */
export function runStateIs(
  state: RunStateMessage | undefined,
  run: boolean,
  locked: boolean,
): boolean {
  return state !== undefined && state.run === run && state.locked === locked;
}

/**
 * Checks the re-timed path of §12.2 step 4 against the planned one: `retimed: true`, the same seq,
 * the expected speed, no `partial`, the first point near `own`, the same last point. Returns an
 * error description or null. Pure.
 */
export function retimedPathMismatch(
  retimed: PathMessage,
  planned: PathMessage,
  speed: number,
  own: Point,
): string | null {
  if (retimed.retimed !== true) return `retimed is ${String(retimed.retimed)}, expected true`;
  if (retimed.seq !== planned.seq) return `seq ${retimed.seq}, expected ${planned.seq}`;
  if (!speedIs(retimed.speed, speed)) return `speed ${retimed.speed}, expected ${speed}`;
  if (retimed.partial !== undefined) return `partial ${String(retimed.partial)} on a re-timed path`;
  if (retimed.points.length < 4 || retimed.points.length % 2 !== 0) {
    return `malformed points (${retimed.points.length} numbers)`;
  }
  const start = { x: retimed.points[0] as number, z: retimed.points[1] as number };
  if (distance(start, own) > NAV_LIMITS.retimeStartToleranceM) {
    return `starts at ${formatPoint(start)}, ${distance(start, own).toFixed(2)} m from the own position ${formatPoint(own)}`;
  }
  const end = pathEnd(retimed.points);
  const plannedEnd = pathEnd(planned.points);
  if (end.x !== plannedEnd.x || end.z !== plannedEnd.z) {
    return `ends at ${formatPoint(end)}, the plan ends at ${formatPoint(plannedEnd)}`;
  }
  return null;
}

/**
 * JS chunk paths referenced by a script (`/assets/x.js`, `./x.js` or `assets/x.js` string
 * literals of a Vite build), resolved against `/assets/`. Pure.
 */
export function chunkPathsOf(code: string): string[] {
  const paths = new Set<string>();
  for (const match of code.matchAll(/["'`](?:\.\/|\/assets\/|assets\/)([\w.-]+\.js)["'`]/g)) {
    paths.add(`/assets/${match[1] as string}`);
  }
  return [...paths];
}

/**
 * Markers of the baked world guide (`__WORLD_GUIDE__`, M4.5.md §5.4) and the settings key that the
 * built client must contain (minifiers drop the quotes of keys and may switch string quotes).
 */
export const WORLD_GUIDE_MARKERS: readonly { label: string; pattern: RegExp }[] = [
  { label: '"id":"honey_meadow"', pattern: /["']?id["']?:\s*["'`]honey_meadow["'`]/ },
  {
    label: '"levelRange":{"min":1,"max":2}',
    pattern: /["']?levelRange["']?:\s*\{\s*["']?min["']?:\s*1\s*,\s*["']?max["']?:\s*2\s*\}/,
  },
  { label: '"conBands"', pattern: /["']?conBands["']?:\s*\{/ },
  { label: 'ronnage.settings.v1', pattern: /ronnage\.settings\.v1/ },
];

/** Labels of the markers missing from the bundle text. Pure. */
export function missingWorldGuideMarkers(bundle: string): string[] {
  return WORLD_GUIDE_MARKERS.filter(({ pattern }) => !pattern.test(bundle)).map((m) => m.label);
}

async function get(baseUrl: string, path: string): Promise<Response> {
  try {
    return await fetch(`${baseUrl}${path}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUTS.http),
    });
  } catch (error) {
    throw new E2eError(`GET ${path}: request failed: ${describeError(error)}`);
  }
}

/** Waits for a `run_state` equal to `{run, locked}` (the latest one). */
async function expectRunState(
  zone: ZoneClient,
  run: boolean,
  locked: boolean,
  timeout: number = TIMEOUTS.message,
): Promise<void> {
  await waitFor(
    `${zone.label} receives run_state {run: ${run}, locked: ${locked}}`,
    timeout,
    () => (runStateIs(zone.runState, run, locked) ? true : undefined),
    () => `run_state log ${JSON.stringify(zone.runStates)}`,
  );
}

/** Sends `move_to` with `run` and checks the speed of the planned path; returns it. */
async function expectMoveSpeed(
  joined: Joined,
  target: Point,
  run: boolean,
  speed: number,
  why: string,
): Promise<PathMessage> {
  const answer = await requestMove(joined, target, run);
  check(
    answer.path,
    `${joined.zone.label}: move_to ${formatPoint(target)} rejected (${answer.rejected?.reason}) at ${describeOwn(joined)}`,
  );
  check(
    speedIs(answer.path.speed, speed),
    `${joined.zone.label}: ${why}: path.speed ${answer.path.speed}, expected ${speed}`,
  );
  return answer.path;
}

/** Waits until the own character stands still. */
async function waitStanding(joined: Joined, timeout: number): Promise<Point> {
  return waitFor(
    `${joined.zone.label} stands still`,
    timeout,
    () => {
      const own = ownPosition(joined);
      return own && !own.moving ? own : undefined;
    },
    () => describeOwn(joined),
  );
}

/**
 * §12.2 step 5-6: fights beginner mobs until one was seen targeting the own character; checks the
 * lock at the first own swing, the walking speed while locked and the unlock after the lockout.
 */
async function fightLocked(
  joined: Joined,
  speeds: RunSpeeds,
  log: (line: string) => void,
): Promise<void> {
  const { zone } = joined;
  const fightOverMs = NAV_CONTENT.fightOverS * 1000;
  for (let fight = 1; fight <= NAV_LIMITS.maxFights; fight++) {
    check(!ownDead(joined), `${zone.label} died in the beginner meadow (${describeOwn(joined)})`);
    const killed = new Set(zone.combatEvents.filter((e) => e.killed).map((e) => e.dst));
    const mob = await waitFor(
      `${zone.label}: a living beginner mob in view`,
      NAV_LIMITS.findMob,
      () => {
        const own = ownPosition(joined);
        return own ? pickBeginnerMob(zone.mobs(), own, killed) : undefined;
      },
      () => describeMobs(zone),
    );
    const visibleBeginners = zone
      .mobs()
      .filter((m: MobStateView) => BEGINNER_MOBS.includes(m.templateId));
    const aggressive = visibleBeginners.filter((m) => m.aggressive);
    check(
      aggressive.length === 0,
      `${zone.label}: beginner mobs flagged aggressive: ${aggressive.map((m) => `#${m.id} ${m.templateId}`).join(', ')}`,
    );
    log(
      `  fight ${fight}: ${mob.templateId} #${mob.id} at ${formatPoint(mob)} ` +
        `(${visibleBeginners.length} beginner mob(s) in view, none aggressive)`,
    );

    // Sample the mob's targetId while the fight runs (it is 0 again once the mob is dead).
    let targetedSelf = false;
    const eventsBefore = zone.combatEvents.length;
    const runStatesBefore = zone.runStates.length;
    const sampler = setInterval(() => {
      if (zone.mob(mob.id)?.targetId === joined.self) targetedSelf = true;
    }, 20);
    let result;
    try {
      result = await fightMob(joined, mob.id, Date.now() + NAV_LIMITS.fight, log);
    } finally {
      clearInterval(sampler);
    }
    check(result !== 'died', `${zone.label} died fighting ${mob.templateId} #${mob.id}`);
    const ownSwings = zone.combatEvents.slice(eventsBefore).filter((e) => e.src === joined.self);
    if (ownSwings.length === 0) continue;
    // The first own swing locks running (the server pushes run_state after that tick).
    await waitFor(
      `${zone.label}: run_state {run: true, locked: true} after the first own swing`,
      TIMEOUTS.message,
      () =>
        zone.runStates.slice(runStatesBefore).some((r) => runStateIs(r, true, true))
          ? true
          : undefined,
      () => `run_state log ${JSON.stringify(zone.runStates)}`,
    );
    if (result !== 'killed') continue;
    log(
      `  ${mob.templateId} #${mob.id} killed; run_state locked, mob targeted the character: ${targetedSelf}`,
    );

    // Still locked right after the kill: a running click walks.
    const lastSwingAt = zone.lastOwnCombatAt ?? Date.now();
    const own = ownPosition(joined);
    check(own, `${zone.label}: own player missing`);
    if (Date.now() - lastSwingAt < fightOverMs - 1000 && zone.runState?.locked === true) {
      const aside = { x: own.x + 2, z: own.z };
      await expectMoveSpeed(joined, aside, true, speeds.walkMps, 'locked by combat');
      log(`  move_to {run: true} while locked: ${speeds.walkMps} m/s`);
    } else {
      log('  (lockout nearly over after the kill: locked move_to check skipped)');
    }

    // Unlock pushed by the server once the fight is over.
    const unlockBy = lastSwingAt + fightOverMs + NAV_LIMITS.unlockSlack;
    await expectRunState(zone, true, false, Math.max(500, unlockBy - Date.now()));
    log(
      `  run_state {locked: false} ${((Date.now() - lastSwingAt) / 1000).toFixed(1)} s after the last swing`,
    );
    await waitStanding(joined, TIMEOUTS.message);
    if (targetedSelf) return;
    log('  the mob never showed targetId = own entity (died too fast?): next fight');
  }
  throw new E2eError(
    `${zone.label}: no beginner mob showed targetId = own entity in ${NAV_LIMITS.maxFights} fights`,
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runNav(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const started = Date.now();

  log(`nav: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Fresh verified account, join, first run_state ------------------------------------
    log('1. fresh account N (rune mage, verified through the mail sink), join, run_state');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const actor = await prepareActor(http, freshNavPlayer(), password, log);
    const n = await join(baseUrl, 'N', actor);
    open.push(n.zone);
    const speeds = runSpeedsOf('N', n.zone.welcome);
    log(`  ${describeRunSpeeds(speeds)} (welcome)`);
    await expectRunState(n.zone, false, false, NAV_LIMITS.firstRunState);
    const spawn = ownPosition(n);
    check(spawn, 'N: own player missing');
    check(
      distance(spawn, NAV_POINTS.spawn) <= 1,
      `N: fresh character at ${formatPoint(spawn)}, expected the spawn ${formatPoint(NAV_POINTS.spawn)}`,
    );
    log(`  run_state {run: false, locked: false} at ${formatPoint(spawn)}`);

    // 2. set_run --------------------------------------------------------------------------
    log('2. set_run {run: true}');
    n.zone.setRun(true);
    await expectRunState(n.zone, true, false);

    // 3. Running path ------------------------------------------------------------------------
    log(`3. move_to ${formatPoint(NAV_POINTS.outsideGate)} with run: true -> ${speeds.runMps} m/s`);
    const planned = await expectMoveSpeed(
      n,
      NAV_POINTS.outsideGate,
      true,
      speeds.runMps,
      'running',
    );
    check(planned.retimed === undefined, 'N: a freshly planned path carries retimed');

    // 4. Walk/run switch mid-path -> re-timed path -----------------------------------------
    log('4. set_run {run: false} mid-path -> path {retimed: true}, same seq, walking speed');
    await sleep(NAV_LIMITS.switchAfter);
    const pathsBefore = n.zone.paths.length;
    n.zone.setRun(false);
    const retimed = await waitFor(
      'N receives the re-timed path',
      TIMEOUTS.message,
      () => n.zone.paths.slice(pathsBefore).find((p) => p.retimed === true),
      () => `paths ${JSON.stringify(n.zone.paths.slice(pathsBefore))}`,
    );
    const own = ownPosition(n);
    check(own, 'N: own player missing');
    const problem = retimedPathMismatch(retimed, planned, speeds.walkMps, own);
    check(problem === null, `N: re-timed path: ${problem}`);
    await expectRunState(n.zone, false, false);
    check(
      n.zone.paths.slice(pathsBefore).every((p) => p.retimed === true),
      'N: the walk/run switch produced a newly planned path',
    );
    log(`  re-timed at ${formatPoint(own)}: seq ${retimed.seq}, ${retimed.speed} m/s`);
    await waitFor(
      `N arrives at ${formatPoint(NAV_POINTS.outsideGate)}`,
      15_000,
      () => {
        const here = ownPosition(n);
        return here && !here.moving && distance(here, NAV_POINTS.outsideGate) <= 0.3
          ? here
          : undefined;
      },
      () => describeOwn(n),
    );

    // 5.-6. Combat lockout ------------------------------------------------------------------
    log('5. run to the beginner meadow, fight: lock at the first swing, targetId, unlock');
    n.zone.setRun(true);
    await expectRunState(n.zone, true, false);
    check((await walkRoute(n, NAV_ROUTES.gateToMeadow)) === 'arrived', 'N died on the way');
    await fightLocked(n, speeds, log);
    log('6. unlocked: move_to {run: true} runs again');
    await expectMoveSpeed(n, NAV_POINTS.meadow, true, speeds.runMps, 'unlocked');

    // 7. A far move_to -----------------------------------------------------------------------
    log(`7. move_to ${NAV_CONTENT.minimapRadiusM} m away diagonally`);
    // The walk of step 6 first ends: a creature that lived close leaves so short a way that a second move_to to the same point
    // reaches the server when the character already stands there, and nothing answers that.
    await waitStanding(n, 15_000);
    check((await walkRoute(n, [NAV_POINTS.meadow])) === 'arrived', 'N died on the way');
    const from = await waitStanding(n, TIMEOUTS.message);
    const gap = distance(from, NAV_POINTS.minimapTarget);
    check(
      gap <= NAV_CONTENT.minimapRadiusM + 1,
      `N: the minimap target is ${gap.toFixed(1)} m away from ${formatPoint(from)} (> ${NAV_CONTENT.minimapRadiusM} m)`,
    );
    const click = await requestMove(n, NAV_POINTS.minimapTarget);
    check(
      click.path,
      `N: move_to ${formatPoint(NAV_POINTS.minimapTarget)} from ${formatPoint(from)} rejected (${click.rejected?.reason}), expected a path`,
    );
    n.zone.stop();
    log(`  path to ${formatPoint(pathEnd(click.path.points))} (${gap.toFixed(1)} m away)`);

    // 7b. M4.15 (ADR 0048): a click on the map across the whole zone --------------------------
    log(
      `7b. "map click": move_to ${formatPoint(NAV_POINTS.farStone)} across the zone, one leg, stop`,
    );
    const before = await waitStanding(n, TIMEOUTS.message);
    const farClick = await requestMove(n, NAV_POINTS.farStone, true);
    check(
      farClick.path?.route,
      `N: move_to ${formatPoint(NAV_POINTS.farStone)}: ${farClick.rejected ? `rejected (${farClick.rejected.reason})` : 'a path without a route'}, expected a long walk`,
    );
    const farSeq = farClick.seq;
    const legs = () => n.zone.paths.filter((p) => p.seq === farSeq && p.extended === true);
    // The character must keep moving over the joins: sample `moving` from the first step on.
    let moved = false;
    let stops = 0;
    const sampler = setInterval(() => {
      const here = ownPosition(n);
      if (!here) return;
      if (here.moving) moved = true;
      else if (moved) stops++;
    }, 50);
    try {
      await waitFor(
        `N receives two next legs of the walk to ${formatPoint(NAV_POINTS.farStone)}`,
        NAV_LIMITS.farLegs,
        () => (legs().length >= 2 ? true : undefined),
        () => `${legs().length} leg(s), route_ended ${JSON.stringify(n.zone.routeEnds)}`,
      );
    } finally {
      clearInterval(sampler);
    }
    check(stops === 0, `N: stood still ${stops} sample(s) between the legs of a long walk`);
    n.zone.stop();
    const farHere = await waitStanding(n, TIMEOUTS.message);
    const legsAtStop = legs().length;
    await sleep(NAV_LIMITS.afterStop);
    check(legs().length === legsAtStop, 'N: a next leg arrived after stop');
    check(n.zone.routeEnds.length === 0, 'N: route_ended after an own stop');
    log(
      `  route of ${farClick.path.route.remainingM.toFixed(0)} m, ${legsAtStop} next legs without a stop, ` +
        `stopped ${distance(before, farHere).toFixed(0)} m from the start`,
    );

    // 8. Bundle -------------------------------------------------------------------------------
    log('8. client bundle carries the world guide and the settings key');
    const index = await get(baseUrl, '/');
    check(index.status === 200, `GET / → ${index.status}, expected 200`);
    const html = await index.text();
    const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)]
      .map((m) => m[1] ?? '')
      .filter((src) => src !== '' && !src.startsWith('/@vite/'));
    check(scripts.length > 0, 'index.html references no module script (is / the SPA?)');
    if (scripts.some((src) => src.startsWith('/src/'))) {
      log('  Vite dev server (no bundle): bundle check skipped');
    } else {
      const queue = [...scripts];
      const seen = new Set<string>();
      let bundle = '';
      while (queue.length > 0) {
        const src = queue.shift() as string;
        if (seen.has(src)) continue;
        seen.add(src);
        const response = await get(baseUrl, src);
        check(response.status === 200, `GET ${src} → ${response.status}`);
        const code = await response.text();
        bundle += code;
        queue.push(...chunkPathsOf(code));
      }
      const missing = missingWorldGuideMarkers(bundle);
      check(missing.length === 0, `bundle (${seen.size} chunk(s)) lacks: ${missing.join(', ')}`);
      log(`  ${seen.size} chunk(s): world guide and settings key present`);
    }

    for (const zone of open) {
      check(
        zone.errors.length === 0,
        `${zone.label}: unexpected error messages ${JSON.stringify(zone.errors)}`,
      );
    }
    const elapsed = Date.now() - started;
    log(`  nav took ${(elapsed / 1000).toFixed(1)} s`);
    check(
      elapsed <= NAV_LIMITS.budget,
      `nav took ${(elapsed / 1000).toFixed(1)} s, budget ${(NAV_LIMITS.budget / 1000).toFixed(0)} s`,
    );
  } finally {
    await Promise.all(open.map((zone) => zone.leaveQuietly()));
  }
}
