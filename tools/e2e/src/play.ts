/**
 * M4.2 end-to-end scenario `play` through the public entrypoint (docs/milestones/M4.2.md §10): a
 * fresh rune mage (generated account, verified through the dev mail sink) walks from the spawn to
 * the beginner meadow `honey_meadow`, wins its first fight against a passive level-1 mob with at
 * least half of its HP left, keeps hunting until it reaches level 2, crosses the stream through
 * the ford, gets a partial path for a long detour and a `detour` rejection for an even longer one.
 * Finding 7 (save barrier) is checked twice: right after the level-up kill G leaves while still in
 * combat (combat-logout linger) and `GET /api/characters` already shows level 2, then G rejoins
 * (takes the lingering character over) and plays on; at the end G leaves out of combat (despawn)
 * and the list shows level 2 again.
 * Uses the fixed coordinates of zone.greenhollow (tools/map-gen/src/layout.ts, docs/maps.md); the
 * partial/detour target pairs are proven on the real nav grid by tools/map-gen/src/routes.test.ts.
 * Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  MOVE_REJECT_REASONS,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type MobStateView,
  type PathMessage,
  type ProgressMessage,
} from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, requestMove, type Actor, type Joined } from './m2';
import { describeMobs, describeOwn, ownDead, walkRoute } from './m3';
import { checkLevelUp, expectXpForKill, fightMob } from './m4';
import { distance, formatPoint, pathEnd, pathLength, walkTimeoutMs, type Point } from './movement';
import type { ZoneClient } from './zone';

/** Fixed points of zone.greenhollow used by `play` (docs/milestones/M4.2.md §5, docs/maps.md). */
export const PLAY_POINTS = {
  spawn: { x: 60, z: 140 },
  gate: { x: 96, z: 136 },
  /** North path, west of the stream, between the gate fork (S1) and the meadow corner (S2). */
  northPath: { x: 104, z: 112 },
  /** Centre of the beginner mob area `honey_meadow` (x 64-102, z 62-90). */
  meadow: { x: 83, z: 76 },
  /** West bank of the ford, the ford (x 111-117, z 92-98) and its east bank. */
  fordWest: { x: 106, z: 95 },
  fordEast: { x: 120, z: 95 },
  /** Partial path: 40 m west of the spawn behind the town wall, shortest path ≈ 174 m. */
  partialTarget: { x: 20, z: 140 },
  /** Detour: from inside the west wall to just outside it, shortest path ≈ 209 m. */
  detourStart: { x: 28, z: 140 },
  detourTarget: { x: 10, z: 140 },
} as const satisfies Record<string, Point>;

/** Routes as waypoint lists (each leg stays below `max_target_distance_m`, 80 m). */
export const PLAY_ROUTES = {
  spawnToMeadow: [PLAY_POINTS.gate, PLAY_POINTS.northPath, PLAY_POINTS.meadow],
  meadowToFord: [PLAY_POINTS.fordWest],
  fordToSpawn: [PLAY_POINTS.fordWest, PLAY_POINTS.northPath, PLAY_POINTS.gate, PLAY_POINTS.spawn],
} as const satisfies Record<string, readonly Point[]>;

/** Content the scenario relies on (content/zones/greenhollow.yaml, content/balance.yaml). */
export const PLAY_CONTENT = {
  /** Passive level-1 mobs of `honey_meadow` (M4.2 §4.2). */
  beginnerMobs: ['mob.field_longear', 'mob.moss_beetle'],
  /** balance.movement.max_path_length_m: a partial path is cut to exactly this length. */
  maxPathLengthM: 160,
  /** East edge of the ford rect: arriving east of it means the stream was crossed. */
  fordEastEdgeX: 117,
} as const;

/** M4.2 §10 limits (ms unless noted). */
export const PLAY_LIMITS = {
  /** The whole scenario. */
  budget: 360_000,
  /** Hunting in the beginner meadow until `level_up` to 2 (M4.2 §10: 4 min). */
  levelUpBudget: 240_000,
  /** The first fight must end with at least this share of maxHp (acceptance: >= 50 %). */
  firstFightMinHpShare: 0.5,
  /** Before a further fight, rest (passive mobs never attack first) when HP is below this share… */
  restBelowHpShare: 0.5,
  /** …until it is back at this share (balance.regen: 8 s out of combat, then 2 %/s). */
  restUntilHpShare: 0.9,
  /** One fight. */
  fight: 60_000,
  /** A living beginner mob shows up in view. */
  findMob: 20_000,
  /** Tolerance of the partial path length around max_path_length_m (metres). */
  partialToleranceM: 1,
  /** Crossing the ford from bank to bank must not detour over the bridge (metres). */
  fordMaxPathM: 20,
  /**
   * balance.regen.out_of_combat_s (8 s) in ms: the in-combat leave right after the level-up kill
   * must happen within it, so it really starts a combat-logout linger.
   */
  outOfCombat: 8_000,
} as const;

/** Letters for generated character names (letters only, balance.character.name). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * A fresh rune mage identity on the reserved `.test` domain: random e-mail and a random
 * letters-only name ("Novic" + 8 letters, 13 characters, within 3..16). The password is the shared
 * E2E test password (never printed).
 */
export function freshPlayPlayer(random: (n: number) => number = randomInt): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += NAME_LETTERS[random(NAME_LETTERS.length)];
  return {
    label: 'G',
    email: `e2e-play-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Novic${suffix}`,
    classId: 'class.rune_mage',
  };
}

/**
 * The beginner mob to fight next: the nearest living one of `templates` that has no `killed`
 * combat event yet (the state patch may lag behind `combat_events`). Pure.
 */
export function pickBeginnerMob(
  mobs: readonly MobStateView[],
  own: Point,
  killed: ReadonlySet<number>,
  templates: readonly string[] = PLAY_CONTENT.beginnerMobs,
): MobStateView | undefined {
  let best: MobStateView | undefined;
  for (const mob of mobs) {
    if (mob.dead || killed.has(mob.id) || !templates.includes(mob.templateId)) continue;
    if (!best || distance(own, mob) < distance(own, best)) best = mob;
  }
  return best;
}

/**
 * Checks the `path` answer to the partial-path click (M4.2 §3): `partial: true`, the polyline
 * starts at the own position and is cut to `max_path_length_m` (± tolerance). Returns an error
 * description or null. Pure.
 */
export function partialPathMismatch(path: PathMessage, from: Point): string | null {
  if (path.partial !== true) return `path.partial is ${String(path.partial)}, expected true`;
  const length = pathLength(path.points);
  if (Math.abs(length - PLAY_CONTENT.maxPathLengthM) > PLAY_LIMITS.partialToleranceM) {
    return `partial path length ${length.toFixed(2)} m, expected ${PLAY_CONTENT.maxPathLengthM} ± ${PLAY_LIMITS.partialToleranceM} m`;
  }
  const start = { x: path.points[0] as number, z: path.points[1] as number };
  if (distance(start, from) > 1) {
    return `partial path starts at ${formatPoint(start)}, not at the own position ${formatPoint(from)}`;
  }
  return null;
}

const hpShare = (zone: ZoneClient): number =>
  zone.vitals && zone.vitals.maxHp > 0 ? zone.vitals.hp / zone.vitals.maxHp : 0;

/** Polls until `probe` returns a value or `deadline` (epoch ms) passes; undefined on timeout. */
async function pollUntil<T>(deadline: number, probe: () => T | undefined): Promise<T | undefined> {
  for (;;) {
    const value = probe();
    if (value !== undefined) return value;
    if (Date.now() >= deadline) return undefined;
    await sleep(50);
  }
}

/** Waits until the own character stands still (after `stop` or the end of a path). */
async function waitStanding(joined: Joined): Promise<Point> {
  return waitFor(
    `${joined.zone.label} stands still`,
    TIMEOUTS.message,
    () => {
      const own = ownPosition(joined);
      return own && !own.moving ? own : undefined;
    },
    () => describeOwn(joined),
  );
}

/**
 * Checks that no zone client got an `error`, leaves the zone with `joined` and asserts with ONE
 * request (no polling) that `GET /api/characters` already lists `level`: the server waits for the
 * leave or linger-start save (CharacterSaveBarrier, M4.2 finding 7).
 */
async function expectFreshLevelAfterLeave(
  http: E2eHttp,
  actor: Actor,
  joined: Joined,
  open: ZoneClient[],
  level: number,
): Promise<void> {
  for (const zone of open) {
    check(
      zone.errors.length === 0,
      `${zone.label}: unexpected error messages ${JSON.stringify(zone.errors)}`,
    );
  }
  await joined.zone.leave();
  open.splice(open.indexOf(joined.zone), 1);
  const list = expectOk(
    await http.get(API_ROUTES.characters, { bearer: actor.session.accessToken }),
    200,
    CharacterListResponseSchema,
  );
  const summary = list.characters.find((c) => c.id === actor.character.id);
  check(summary, `GET ${API_ROUTES.characters}: character ${actor.character.id} missing`);
  check(
    summary.level === level,
    `GET ${API_ROUTES.characters} right after leaving: level ${summary.level}, expected ${level} (stale list, M4.2 finding 7)`,
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runPlay(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const started = Date.now();

  log(`play: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Fresh verified account, rune mage, join ------------------------------------------
    log('1. fresh account G (rune mage, verified through the mail sink), join');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const actor: Actor = await prepareActor(http, freshPlayPlayer(), password, log);
    let g = await join(baseUrl, 'G', actor);
    open.push(g.zone);
    const first = await waitFor(
      'G receives progress',
      TIMEOUTS.message,
      () => g.zone.progress,
      () => describeOwn(g),
    );
    check(
      first.level === 1 && first.xp === 0,
      `G: first progress ${JSON.stringify(first)}, expected level 1 with 0 XP`,
    );
    const vitals = await waitFor('G receives vitals', TIMEOUTS.message, () => g.zone.vitals);
    check(vitals.hp === vitals.maxHp, `G: vitals ${vitals.hp}/${vitals.maxHp}, expected full HP`);
    log(`  level 1, HP ${vitals.hp}/${vitals.maxHp}`);

    // 2. Beginner meadow: first fight, then hunt until level 2 ----------------------------
    log('2. walk to the beginner meadow, win the first fight, hunt until level 2');
    check((await walkRoute(g, PLAY_ROUTES.spawnToMeadow)) === 'arrived', 'G died on the way');
    log(`  arrived in the beginner meadow at ${describeOwn(g)} after ${elapsedS(started)} s`);
    const huntDeadline = Date.now() + PLAY_LIMITS.levelUpBudget;
    let kills = 0;
    let last: ProgressMessage = first;
    while (g.zone.levelUps.length === 0) {
      check(
        Date.now() < huntDeadline,
        `G: no level-up within ${PLAY_LIMITS.levelUpBudget / 1000} s (${kills} kill(s), progress ${JSON.stringify(last)})`,
      );
      check(
        !ownDead(g),
        `G died in the beginner meadow after ${kills} kill(s) (${describeOwn(g)})`,
      );
      if (kills > 0 && hpShare(g.zone) < PLAY_LIMITS.restBelowHpShare) {
        log(`  HP ${g.zone.vitals?.hp}/${g.zone.vitals?.maxHp}: resting (passive mobs)`);
        await pollUntil(huntDeadline, () =>
          hpShare(g.zone) >= PLAY_LIMITS.restUntilHpShare ? true : undefined,
        );
        continue;
      }
      const killed = new Set(g.zone.combatEvents.filter((e) => e.killed).map((e) => e.dst));
      const mob = await waitFor(
        'G: a living beginner mob in view',
        Math.max(1, Math.min(PLAY_LIMITS.findMob, huntDeadline - Date.now())),
        () => {
          const own = ownPosition(g);
          return own ? pickBeginnerMob(g.zone.mobs(), own, killed) : undefined;
        },
        () => describeMobs(g.zone),
      );
      const before = g.zone.progress ?? last;
      const gainsBefore = g.zone.xpGains.length;
      const levelUpsBefore = g.zone.levelUps.length;
      log(
        `  attacking ${mob.templateId} #${mob.id} (level ${mob.level}) at ${formatPoint(mob)} ` +
          `(HP ${g.zone.vitals?.hp}/${g.zone.vitals?.maxHp})`,
      );
      const result = await fightMob(
        g,
        mob.id,
        Math.min(Date.now() + PLAY_LIMITS.fight, huntDeadline),
        log,
      );
      check(result !== 'died', `G died fighting ${mob.templateId} #${mob.id} (level ${mob.level})`);
      if (result !== 'killed') continue;
      const { gain, after } = await expectXpForKill(g, mob.id, before, gainsBefore, levelUpsBefore);
      kills++;
      last = after;
      const share = hpShare(g.zone);
      log(
        `  ${mob.templateId} #${mob.id} killed: xp_gain ${gain.xp} / sp ${gain.sp}, ` +
          `HP ${g.zone.vitals?.hp}/${g.zone.vitals?.maxHp} -> ${JSON.stringify(after)}`,
      );
      if (kills === 1) {
        check(
          !ownDead(g) && share >= PLAY_LIMITS.firstFightMinHpShare,
          `G: first fight left HP ${g.zone.vitals?.hp}/${g.zone.vitals?.maxHp} ` +
            `(${Math.round(share * 100)} %), expected >= ${PLAY_LIMITS.firstFightMinHpShare * 100} %`,
        );
      }
    }
    await checkLevelUp(g, 0, log);
    const level = g.zone.levelUps[0]?.message.level ?? 0;
    check(level === 2, `G: first level_up to ${level}, expected 2`);
    log(`  level 2 after ${kills} kill(s), ${elapsedS(started)} s into the run`);

    // 2b. Leave in combat right after the level-up kill (finding 7, linger case) ----------
    log('2b. leave in combat right after the level-up, GET /api/characters shows level 2, rejoin');
    const sinceCombat =
      g.zone.lastOwnCombatAt === undefined ? Infinity : Date.now() - g.zone.lastOwnCombatAt;
    check(
      sinceCombat < PLAY_LIMITS.outOfCombat,
      `G: last own combat event ${sinceCombat} ms ago, expected < ${PLAY_LIMITS.outOfCombat} ms (the leave must start a combat-logout linger)`,
    );
    await expectFreshLevelAfterLeave(http, actor, g, open, 2);
    log(`  left ${sinceCombat} ms after the last own hit: list shows level 2 while lingering`);
    g = await join(baseUrl, 'G', actor);
    open.push(g.zone);
    const rejoined = await waitFor(
      'G receives progress after the rejoin',
      TIMEOUTS.message,
      () => g.zone.progress,
      () => describeOwn(g),
    );
    check(rejoined.level === 2, `G: progress after the rejoin ${JSON.stringify(rejoined)}`);
    log(`  rejoined (took the lingering character over) at ${describeOwn(g)}`);

    // 3. Ford ------------------------------------------------------------------------------
    log('3. cross the stream through the ford');
    check((await walkRoute(g, PLAY_ROUTES.meadowToFord)) === 'arrived', 'G died on the way');
    const ford = await requestMove(g, PLAY_POINTS.fordEast);
    check(
      ford.path,
      `G: move_to ${formatPoint(PLAY_POINTS.fordEast)} rejected (${ford.rejected?.reason}) at ${describeOwn(g)}`,
    );
    const fordLength = pathLength(ford.path.points);
    check(
      fordLength <= PLAY_LIMITS.fordMaxPathM,
      `G: path across the ford is ${fordLength.toFixed(1)} m (> ${PLAY_LIMITS.fordMaxPathM} m: not through the ford?)`,
    );
    const fordEnd = pathEnd(ford.path.points);
    const crossed = await waitFor(
      `G arrives at ${formatPoint(fordEnd)} east of the ford`,
      walkTimeoutMs(ford.path, TIMEOUTS.walkSlack),
      () => {
        const own = ownPosition(g);
        return own && !own.moving && distance(own, fordEnd) <= 0.3 ? own : undefined;
      },
      () => describeOwn(g),
    );
    check(
      crossed.x > PLAY_CONTENT.fordEastEdgeX,
      `G: stands at ${formatPoint(crossed)} after the ford, expected x > ${PLAY_CONTENT.fordEastEdgeX}`,
    );
    log(`  crossed the ford: ${fordLength.toFixed(1)} m to ${formatPoint(crossed)}`);

    // 4. Partial path and detour -----------------------------------------------------------
    log('4. long detour -> partial path, longer detour -> move_rejected detour');
    check((await walkRoute(g, PLAY_ROUTES.fordToSpawn)) === 'arrived', 'G died on the way');
    const atSpawn = await waitStanding(g);
    const partial = await requestMove(g, PLAY_POINTS.partialTarget);
    check(
      partial.path,
      `G: move_to ${formatPoint(PLAY_POINTS.partialTarget)} rejected (${partial.rejected?.reason}, ${partial.rejected?.i18nKey}), expected a partial path`,
    );
    const partialProblem = partialPathMismatch(partial.path, atSpawn);
    g.zone.stop();
    check(
      partialProblem === null,
      `G: move_to ${formatPoint(PLAY_POINTS.partialTarget)}: ${partialProblem}`,
    );
    log(
      `  partial path: ${pathLength(partial.path.points).toFixed(2)} m ending at ` +
        `${formatPoint(pathEnd(partial.path.points))} (target ${formatPoint(PLAY_POINTS.partialTarget)})`,
    );
    await waitStanding(g);
    check(
      (await walkRoute(g, [PLAY_POINTS.detourStart])) === 'arrived',
      'G died on the way (in town?)',
    );
    const detour = await requestMove(g, PLAY_POINTS.detourTarget);
    check(
      detour.rejected?.reason === 'detour' &&
        detour.rejected.i18nKey === MOVE_REJECT_REASONS.detour.i18nKey,
      `G: move_to ${formatPoint(PLAY_POINTS.detourTarget)} from ${formatPoint(PLAY_POINTS.detourStart)}: ` +
        (detour.path
          ? `path of ${pathLength(detour.path.points).toFixed(1)} m (partial ${String(detour.path.partial)})`
          : `move_rejected ${detour.rejected?.reason} (${detour.rejected?.i18nKey})`) +
        `, expected move_rejected detour (${MOVE_REJECT_REASONS.detour.i18nKey})`,
    );
    await sleep(TIMEOUTS.noPath);
    check(
      !g.zone.paths.some((p) => p.seq === detour.seq),
      'G: a path arrived after the detour rejection',
    );
    log(`  move_rejected detour (${detour.rejected.i18nKey})`);

    // 5. Leave and the fresh level in the character list -----------------------------------
    log('5. leave (out of combat: despawn), then at once GET /api/characters shows level 2');
    await expectFreshLevelAfterLeave(http, actor, g, open, 2);
    log(`  GET ${API_ROUTES.characters}: level 2`);

    const elapsed = Date.now() - started;
    log(`  play took ${(elapsed / 1000).toFixed(1)} s`);
    check(
      elapsed <= PLAY_LIMITS.budget,
      `play took ${(elapsed / 1000).toFixed(1)} s, budget ${(PLAY_LIMITS.budget / 1000).toFixed(0)} s`,
    );
  } finally {
    await Promise.all(open.map((zone) => zone.leaveQuietly()));
  }
}

const elapsedS = (since: number): string => ((Date.now() - since) / 1000).toFixed(1);
