/**
 * M4.6 end-to-end scenario `steer` through the public entrypoint (docs/milestones/M4.6.md §9.3,
 * ADR 0022): server-authoritative keyboard steering.
 *
 * 1. A fresh verified character S and an observer O join; walking speed and run factor come from
 *    S's `welcome` (`run-speed.ts`, currently 5 m/s and 1.8).
 * 2. `steer {angle: west}` with 200 ms heartbeats for 1 s -> active `steer_ack`s, steps >= 1,
 *    x decreasing by exactly 0.5 m per step, positions multiples of 1/1024 m.
 * 3. Keeps steering west until x stops changing (the west town wall, x = 25.0), then north-west
 *    for 4 s: every ack keeps x >= 25.0, x ends in [25.0, 25.05], z drops >= 3 m (the character
 *    slid along the wall) and O sees `moving: true`.
 * 4. `angle: null` (new seq) -> `steer_ack {active: false, ended: 'released'}`, `moving` false.
 * 5. A new seq without heartbeats -> `ended: 'expired'` within 1.5 s; repeating that seq does not
 *    move the character (no active ack within 0.5 s).
 * 6. Steering east, then `move_to` -> `ended: 'superseded'` for the steer seq and a `path`.
 * 7. `run: true` -> steps of `stepUnitsOf(walk × runFactor)`/1024 m (9 m/s at 10 Hz = 922).
 * 8. In the beginner meadow: attack a passive mob, steer -> `auto_attack {target: null}`.
 * 9. 30 `steer` messages in under a second -> `error` rate_limited, the connection stays.
 * 10. A duplicate login S2 takes S over (S closes with 4006) and steers east with S's last
 *     (released) seq: the server forgot the old intent on the takeover, so it is a new intent that
 *     moves the character (review fix, no stale ack of the old seq first).
 *
 * Uses the fixed coordinates of zone.greenhollow (docs/maps.md). Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  API_ROUTES,
  ERROR_CODES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  STEER_HEARTBEAT_MS,
  type SteerAckMessage,
} from '@ronnage/protocol';
import { E2eError, check, sleep, waitFor } from './assert';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, requestMove, type Joined } from './m2';
import { describeMobs, describeOwn, ownDead, startAttack, walkRoute } from './m3';
import { distance, formatPoint, walkTimeoutMs, type Point } from './movement';
import { PLAY_POINTS, PLAY_ROUTES, pickBeginnerMob } from './play';
import { describeRunSpeeds, runSpeedsOf } from './run-speed';
import type { ZoneClient } from './zone';

/** Steering positions are integers in units of 1/1024 m (`STEER_UNITS_PER_M` in @ronnage/shared). */
export const STEER_UNITS_PER_M = 1024;

/**
 * Content the scenario relies on (content/balance.yaml `movement`, server tick rate). The walking
 * speed and the run factor are not here: they come from the server's `welcome` (`runSpeedsOf`).
 */
export const STEER_CONTENT = {
  /** balance.movement.steer_timeout_s */
  timeoutS: 0.6,
  /** TICK_RATE_HZ 10 */
  tickMs: 100,
} as const;

/** 16-bit world headings (0 = +Z, 16384 = +X; dx = sin, dz = cos). */
export const STEER_ANGLES = {
  east: 16_384,
  west: 49_152,
  /** 225°: -x and -z. */
  northWest: 40_960,
} as const;

/** Fixed points of zone.greenhollow (checked on the compiled nav grid at design time). */
export const STEER_POINTS = {
  spawn: PLAY_POINTS.spawn,
  /** The west town wall: blocked for x < 25.0 between z 110 and 170, walkable from x = 25.0. */
  wallX: 25,
  wallZ: { min: 110, max: 170 },
} as const;

/** Timeouts and tolerances of the scenario (ms unless noted). */
export const STEER_LIMITS = {
  /** The whole scenario. */
  budget: 300_000,
  /** Step 2: steering west before checking the acks. */
  freeSteer: 1_000,
  /** Step 3: walking from the spawn to the wall (35 m at 5 m/s plus slack). */
  reachWall: 12_000,
  /** Step 3: sliding north-west along the wall. */
  slide: 4_000,
  /** Step 3: x may end this far east of the wall (metres). */
  wallToleranceM: 0.05,
  /** Step 3: minimum slide along the wall (metres). */
  minSlideM: 3,
  /** Step 5: the expired ack arrives within this time. */
  expiry: 1_500,
  /** Step 5: how long a repeat of the expired seq must not move the character. */
  noRevival: 500,
  /** Step 5: state positions are 16-bit quantised (≈ 1.6 cm). */
  stateToleranceM: 0.05,
  /** Step 7: running steer before checking the acks. */
  runSteer: 1_000,
  /** Step 8: a living beginner mob shows up in view. */
  findMob: 20_000,
  /** Step 8: attempts when the mob died before the steer cancelled the auto-attack. */
  maxAttackTries: 3,
  /** Step 9: messages of the flood (rate limit 20/s). */
  flood: 30,
} as const;

/** Units the server moves a steering character per tick at `speedMps` (`steerStepUnits`). Pure. */
export function stepUnitsOf(speedMps: number, tickMs: number = STEER_CONTENT.tickMs): number {
  return Math.round((speedMps * tickMs * STEER_UNITS_PER_M) / 1000);
}

/**
 * Why the fixed points and timeouts of steps 2-3 do not fit a walking speed (`welcome`), or null:
 * the walk from the spawn to the wall must leave 3 s of `reachWall` slack and the north-west
 * slide (`slide` plus 5 ticks of latency, `cos 45°` of each step along z) must reach `minSlideM`
 * while staying on the straight wall section (z > `wallZ.min`). Pure.
 */
export function walkSpeedProblem(walkMps: number): string | null {
  const reachMs = ((STEER_POINTS.spawn.x - STEER_POINTS.wallX) / walkMps) * 1000;
  if (reachMs > STEER_LIMITS.reachWall - 3000) {
    return `walking ${walkMps} m/s needs ${Math.round(reachMs)} ms to the wall (limit ${STEER_LIMITS.reachWall} ms incl. 3 s slack)`;
  }
  const slideStepM = (stepUnitsOf(walkMps) * Math.SQRT1_2) / STEER_UNITS_PER_M;
  const maxSlideM = (STEER_LIMITS.slide / STEER_CONTENT.tickMs + 5) * slideStepM;
  if (STEER_POINTS.spawn.z - maxSlideM <= STEER_POINTS.wallZ.min) {
    return `walking ${walkMps} m/s slides up to ${maxSlideM.toFixed(1)} m, past the wall end at z ${STEER_POINTS.wallZ.min}`;
  }
  if (maxSlideM - 10 * slideStepM < STEER_LIMITS.minSlideM) {
    return `walking ${walkMps} m/s slides less than ${STEER_LIMITS.minSlideM} m in ${STEER_LIMITS.slide} ms`;
  }
  return null;
}

/** Whether a position in metres is an exact multiple of 1/1024 m. Pure. */
export function isUnitExact(metres: number): boolean {
  return Number.isInteger(metres * STEER_UNITS_PER_M);
}

/** The acks of one intent, in arrival order. Pure. */
export function acksOfSeq(acks: readonly SteerAckMessage[], seq: number): SteerAckMessage[] {
  return acks.filter((ack) => ack.seq === seq);
}

/**
 * Checks the active acks of a free (unobstructed) steering intent: every ack active with
 * `steps >= 1`, unit-exact positions, strictly growing step counts, and between consecutive acks
 * exactly `stepUnits` per step along `(dirX, dirZ)` (each -1, 0 or 1, axis-aligned headings
 * only). Returns an error description or null. Pure.
 */
export function freeSteerProblem(
  acks: readonly SteerAckMessage[],
  dir: { readonly x: -1 | 0 | 1; readonly z: -1 | 0 | 1 },
  stepUnits: number,
): string | null {
  if (acks.length < 2) return `${acks.length} ack(s), expected at least 2`;
  for (const [i, ack] of acks.entries()) {
    if (!ack.active) return `ack #${i} is inactive (ended ${String(ack.ended)})`;
    if (ack.steps < 1) return `ack #${i} has steps ${ack.steps}`;
    if (!isUnitExact(ack.x) || !isUnitExact(ack.z)) {
      return `ack #${i} position ${formatPoint(ack)} is not a multiple of 1/1024 m`;
    }
    const before = acks[i - 1];
    if (!before) continue;
    const steps = ack.steps - before.steps;
    if (steps < 1) return `ack #${i} steps ${ack.steps} after ${before.steps}`;
    const dx = Math.round((ack.x - before.x) * STEER_UNITS_PER_M);
    const dz = Math.round((ack.z - before.z) * STEER_UNITS_PER_M);
    if (dx !== dir.x * stepUnits * steps || dz !== dir.z * stepUnits * steps) {
      return (
        `ack #${i}: moved (${dx}, ${dz}) units in ${steps} step(s), expected ` +
        `(${dir.x * stepUnits * steps}, ${dir.z * stepUnits * steps})`
      );
    }
  }
  return null;
}

/**
 * The ack at which the character stopped advancing: the last of two consecutive active acks with
 * the same position (blocked steps still count). Undefined while it still moves. Pure.
 */
export function blockedAck(acks: readonly SteerAckMessage[]): SteerAckMessage | undefined {
  const active = acks.filter((ack) => ack.active);
  const last = active.at(-1);
  const before = active.at(-2);
  if (!last || !before || last.steps <= before.steps) return undefined;
  return last.x === before.x && last.z === before.z ? last : undefined;
}

/**
 * Checks the acks of the slide along the west wall (§9.3 step 3): active, unit-exact, never west
 * of `wallX`, the last x within `wallX + toleranceM`, z dropped by at least `minSlideM` from
 * `startZ`. Returns an error description or null. Pure.
 */
export function wallSlideProblem(
  acks: readonly SteerAckMessage[],
  wallX: number,
  startZ: number,
  minSlideM: number,
  toleranceM: number = STEER_LIMITS.wallToleranceM,
): string | null {
  if (acks.length < 2) return `${acks.length} ack(s) while sliding, expected at least 2`;
  for (const [i, ack] of acks.entries()) {
    if (!ack.active) return `ack #${i} is inactive (ended ${String(ack.ended)})`;
    if (!isUnitExact(ack.x) || !isUnitExact(ack.z)) {
      return `ack #${i} position ${formatPoint(ack)} is not a multiple of 1/1024 m`;
    }
    if (ack.x < wallX) return `ack #${i} at ${formatPoint(ack)} is inside the wall (x < ${wallX})`;
  }
  const last = acks[acks.length - 1] as SteerAckMessage;
  if (last.x > wallX + toleranceM) {
    return `ends at ${formatPoint(last)}, more than ${toleranceM} m east of the wall`;
  }
  if (startZ - last.z < minSlideM) {
    return `slid ${(startZ - last.z).toFixed(2)} m along the wall (from z ${startZ.toFixed(2)}), expected >= ${minSlideM} m`;
  }
  return null;
}

/** Letters for generated character names (letters only, balance.character.name). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * A fresh warden ("Ridic" + 8 letters) or observer ("Divak" + 8 letters) on the reserved `.test`
 * domain. The password is the shared E2E test password (never printed).
 */
export function freshSteerPlayer(
  role: 'driver' | 'observer',
  random: (n: number) => number = randomInt,
): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += NAME_LETTERS[random(NAME_LETTERS.length)];
  const driver = role === 'driver';
  return {
    label: driver ? 'S' : 'O',
    email: `e2e-steer-${driver ? 's' : 'o'}-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `${driver ? 'Ridic' : 'Divak'}${suffix}`,
    classId: 'class.warden',
  };
}

function describeAcks(acks: readonly SteerAckMessage[]): string {
  return JSON.stringify(acks.slice(-6));
}

/** Waits for the first ack of `seq` that matches `predicate`. */
async function ackWhere(
  zone: ZoneClient,
  seq: number,
  description: string,
  timeout: number,
  predicate: (ack: SteerAckMessage) => boolean,
): Promise<SteerAckMessage> {
  return waitFor(
    `${zone.label}: steer_ack of seq ${seq} ${description}`,
    timeout,
    () => acksOfSeq(zone.steerAcks, seq).find(predicate),
    () => `acks ${describeAcks(acksOfSeq(zone.steerAcks, seq))}`,
  );
}

/** Waits for the inactive ack of `seq` and checks its `ended` reason. */
async function expectEnded(
  zone: ZoneClient,
  seq: number,
  reason: NonNullable<SteerAckMessage['ended']>,
  timeout: number = TIMEOUTS.message,
): Promise<SteerAckMessage> {
  const ack = await ackWhere(zone, seq, 'with active: false', timeout, (a) => !a.active);
  check(
    ack.ended === reason,
    `${zone.label}: seq ${seq} ended with ${String(ack.ended)}, expected ${reason} (${JSON.stringify(ack)})`,
  );
  return ack;
}

/** Waits until the own character stands still (own view) and O sees it standing. */
async function waitStanding(s: Joined, o: Joined): Promise<void> {
  await waitFor(
    'S stands still (own view and O)',
    TIMEOUTS.visibility,
    () =>
      ownPosition(s)?.moving === false && o.zone.player(s.self)?.moving === false
        ? true
        : undefined,
    () => `${describeOwn(s)}; O sees moving ${String(o.zone.player(s.self)?.moving)}`,
  );
}

/** §9.3 step 8: attack a beginner mob and steer: the auto-attack stops with reason `command`. */
async function steerCancelsAttack(s: Joined, log: (line: string) => void): Promise<void> {
  const { zone } = s;
  for (let attempt = 1; attempt <= STEER_LIMITS.maxAttackTries; attempt++) {
    check(!ownDead(s), `S died in the beginner meadow (${describeOwn(s)})`);
    const killed = new Set(zone.combatEvents.filter((e) => e.killed).map((e) => e.dst));
    const mob = await waitFor(
      'S: a living beginner mob in view',
      STEER_LIMITS.findMob,
      () => {
        const own = ownPosition(s);
        return own ? pickBeginnerMob(zone.mobs(), own, killed) : undefined;
      },
      () => describeMobs(zone),
    );
    await startAttack(s, mob.id);
    const autoBefore = zone.autoAttacks.length;
    const seq = zone.steer(STEER_ANGLES.east);
    const stopped = await waitFor(
      `S: auto_attack {target: null} after steering (seq ${seq})`,
      TIMEOUTS.message,
      () => zone.autoAttacks.slice(autoBefore).find((a) => a.target === null),
      () => `auto_attack log ${JSON.stringify(zone.autoAttacks.slice(autoBefore))}`,
    );
    const release = zone.steer(null);
    await expectEnded(zone, release, 'released');
    if (stopped.reason === 'command') {
      log(`  attack on ${mob.templateId} #${mob.id} stopped by steering (reason command)`);
      return;
    }
    log(`  auto-attack stopped with ${String(stopped.reason)} before the steer: next mob`);
  }
  throw new E2eError(
    `S: steering never stopped the auto-attack with reason command (${STEER_LIMITS.maxAttackTries} tries)`,
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runSteer(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const started = Date.now();

  log(`steer: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Fresh driver and observer -------------------------------------------------------------
    log('1. fresh accounts S (driver) and O (observer), verified through the mail sink, join');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const driver = await prepareActor(http, freshSteerPlayer('driver'), password, log);
    const observer = await prepareActor(http, freshSteerPlayer('observer'), password, log);
    const s = await join(baseUrl, 'S', driver);
    open.push(s.zone);
    const o = await join(baseUrl, 'O', observer);
    open.push(o.zone);
    const speeds = runSpeedsOf('S', s.zone.welcome);
    const walkUnits = stepUnitsOf(speeds.walkMps);
    const runUnits = stepUnitsOf(speeds.runMps);
    const walkProblem = walkSpeedProblem(speeds.walkMps);
    check(walkProblem === null, `S: ${walkProblem}`);
    const spawn = ownPosition(s);
    check(spawn, 'S: own player missing');
    check(
      distance(spawn, STEER_POINTS.spawn) <= 1,
      `S: fresh character at ${formatPoint(spawn)}, expected the spawn ${formatPoint(STEER_POINTS.spawn)}`,
    );
    await waitFor(
      'O sees S',
      TIMEOUTS.visibility,
      () => o.zone.player(s.self),
      () => o.zone.describe(),
    );
    log(`  S at ${formatPoint(spawn)}, ${describeRunSpeeds(speeds)} (welcome)`);

    // 2. Free steering west ----------------------------------------------------------------------
    log(`2. steer west with heartbeats for 1 s: exact ${walkUnits}/1024 m steps`);
    const west = s.zone.steer(STEER_ANGLES.west);
    await sleep(STEER_LIMITS.freeSteer);
    const free = acksOfSeq(s.zone.steerAcks, west);
    const freeProblem = freeSteerProblem(free, { x: -1, z: 0 }, walkUnits);
    check(freeProblem === null, `S: steering west: ${freeProblem} (acks ${describeAcks(free)})`);
    check(
      free[0]?.steps === 1,
      `S: the first ack of a new intent has steps ${String(free[0]?.steps)}, expected 1`,
    );
    log(
      `  ${free.length} ack(s), last ${formatPoint(free.at(-1) as Point)} after ${free.at(-1)?.steps} steps`,
    );

    // 3. Into the wall, then slide along it ------------------------------------------------------
    log(`3. keep steering west to the town wall (x ${STEER_POINTS.wallX}), then slide north-west`);
    const atWall = await waitFor(
      'S stops at the west wall',
      STEER_LIMITS.reachWall,
      () => blockedAck(acksOfSeq(s.zone.steerAcks, west)),
      () => `acks ${describeAcks(acksOfSeq(s.zone.steerAcks, west))}`,
    );
    check(
      atWall.x >= STEER_POINTS.wallX &&
        atWall.x <= STEER_POINTS.wallX + STEER_LIMITS.wallToleranceM,
      `S: stopped at ${formatPoint(atWall)}, expected x in [${STEER_POINTS.wallX}, ${STEER_POINTS.wallX + STEER_LIMITS.wallToleranceM}]`,
    );
    check(
      atWall.z > STEER_POINTS.wallZ.min + 10 && atWall.z < STEER_POINTS.wallZ.max,
      `S: stopped at ${formatPoint(atWall)}, outside the straight wall section`,
    );
    let observedMoving = false;
    const sampler = setInterval(() => {
      if (o.zone.player(s.self)?.moving === true) observedMoving = true;
    }, 20);
    const slideSeq = s.zone.steer(STEER_ANGLES.northWest);
    try {
      await sleep(STEER_LIMITS.slide);
    } finally {
      clearInterval(sampler);
    }
    const slide = acksOfSeq(s.zone.steerAcks, slideSeq);
    const slideProblem = wallSlideProblem(
      slide,
      STEER_POINTS.wallX,
      atWall.z,
      STEER_LIMITS.minSlideM,
    );
    check(slideProblem === null, `S: sliding: ${slideProblem} (acks ${describeAcks(slide)})`);
    check(observedMoving, 'O never saw S with moving: true while it slid along the wall');
    log(
      `  wall at ${formatPoint(atWall)}, slid to ${formatPoint(slide.at(-1) as Point)}; O saw moving`,
    );

    // 4. Release -----------------------------------------------------------------------------------
    log('4. angle: null -> released, moving false');
    const release = s.zone.steer(null);
    const released = await expectEnded(s.zone, release, 'released');
    check(released.steps === 0, `S: the null intent has steps ${released.steps}, expected 0`);
    await waitStanding(s, o);

    // 5. Expiry, no revival ------------------------------------------------------------------------
    log('5. a new intent without heartbeats expires; its seq does not revive it');
    const lonely = s.zone.steer(STEER_ANGLES.east, { heartbeat: false });
    const expired = await expectEnded(s.zone, lonely, 'expired', STEER_LIMITS.expiry);
    await waitStanding(s, o);
    const acksBefore = s.zone.steerAcks.length;
    s.zone.sendSteer({ angle: STEER_ANGLES.east, seq: lonely });
    await sleep(STEER_LIMITS.noRevival);
    const revived = s.zone.steerAcks.slice(acksBefore).filter((a) => a.seq === lonely && a.active);
    check(
      revived.length === 0,
      `S: a repeat of the expired seq revived it: ${JSON.stringify(revived)}`,
    );
    const still = ownPosition(s);
    check(
      still !== undefined &&
        !still.moving &&
        distance(still, expired) <= STEER_LIMITS.stateToleranceM,
      `S: moved after the repeat of the expired seq (${describeOwn(s)}, ended at ${formatPoint(expired)})`,
    );
    log(`  expired at ${formatPoint(expired)} after ${expired.steps} step(s)`);

    // 6. move_to supersedes ------------------------------------------------------------------------
    log(`6. steer east, then move_to ${formatPoint(STEER_POINTS.spawn)} -> superseded + path`);
    const east = s.zone.steer(STEER_ANGLES.east);
    await ackWhere(s.zone, east, 'active', TIMEOUTS.message, (a) => a.active);
    const answer = await requestMove(s, STEER_POINTS.spawn);
    s.zone.stopSteerHeartbeat();
    check(answer.path, `S: move_to the spawn rejected (${answer.rejected?.reason})`);
    await expectEnded(s.zone, east, 'superseded');
    await waitFor(
      `S arrives at ${formatPoint(STEER_POINTS.spawn)}`,
      walkTimeoutMs(answer.path, TIMEOUTS.walkSlack),
      () => {
        const own = ownPosition(s);
        return own && !own.moving && distance(own, STEER_POINTS.spawn) <= 0.3 ? own : undefined;
      },
      () => describeOwn(s),
    );

    // 7. Running -------------------------------------------------------------------------------------
    log(`7. steer east with run: true -> ${runUnits}/1024 m per step`);
    const run = s.zone.steer(STEER_ANGLES.east, { run: true });
    await sleep(STEER_LIMITS.runSteer);
    const running = acksOfSeq(s.zone.steerAcks, run);
    const runProblem = freeSteerProblem(running, { x: 1, z: 0 }, runUnits);
    check(runProblem === null, `S: running east: ${runProblem} (acks ${describeAcks(running)})`);
    const stopRun = s.zone.steer(null, { run: false });
    await expectEnded(s.zone, stopRun, 'released');
    await waitStanding(s, o);

    // 8. Steering stops the auto-attack ------------------------------------------------------------
    log('8. beginner meadow: attack a passive mob, steer -> auto_attack {target: null}');
    check((await walkRoute(s, PLAY_ROUTES.spawnToMeadow)) === 'arrived', 'S died on the way');
    await steerCancelsAttack(s, log);

    // 9. Rate limit ----------------------------------------------------------------------------------
    log(
      `9. ${STEER_LIMITS.flood} steer messages in under a second -> rate_limited, still connected`,
    );
    await sleep(1_100); // a full bucket
    const flood = s.zone.steer(null);
    const errorsBefore = s.zone.errors.length;
    for (let i = 0; i < STEER_LIMITS.flood; i++) s.zone.sendSteer({ angle: null, seq: flood });
    await waitFor(
      'S receives error rate_limited',
      TIMEOUTS.message,
      () =>
        s.zone.errors.slice(errorsBefore).some((e) => e.code === ERROR_CODES.rate_limited.code)
          ? true
          : undefined,
      () => `errors ${JSON.stringify(s.zone.errors.slice(errorsBefore))}`,
    );
    await sleep(1_100);
    check(
      s.zone.leftWith === undefined,
      `S: disconnected (${String(s.zone.leftWith)}) by the flood`,
    );
    const after = s.zone.steer(null);
    await expectEnded(s.zone, after, 'released');

    const unexpected = s.zone.errors.filter((e) => e.code !== ERROR_CODES.rate_limited.code);
    check(unexpected.length === 0, `S: unexpected error messages ${JSON.stringify(unexpected)}`);
    check(
      o.zone.errors.length === 0,
      `O: unexpected error messages ${JSON.stringify(o.zone.errors)}`,
    );
    check(
      s.zone.moveRejections.length === 0,
      `S: unexpected move_rejected ${JSON.stringify(s.zone.moveRejections)}`,
    );
    // 10. Takeover with a reused seq (review fix correctness-1) ---------------------------------
    log(`10. duplicate login S2 steers with S's last seq ${after}: a new intent, not a heartbeat`);
    const s2 = await join(baseUrl, 'S2', driver);
    open.push(s2.zone);
    await waitFor(
      'S: closed with kicked_duplicate_login',
      TIMEOUTS.message,
      () =>
        s.zone.errors.some((e) => e.code === ERROR_CODES.kicked_duplicate_login.code)
          ? true
          : undefined,
      () => `errors ${JSON.stringify(s.zone.errors)}`,
    );
    const takeoverStart = ownPosition(s2);
    check(takeoverStart, 'S2: own player missing after the takeover');
    const staleAcks = acksOfSeq(s2.zone.steerAcks, after);
    const reused = { angle: STEER_ANGLES.east, seq: after };
    s2.zone.sendSteer(reused);
    const reusedTimer = setInterval(() => s2.zone.sendSteer(reused), STEER_HEARTBEAT_MS);
    let reusedAck: SteerAckMessage;
    try {
      reusedAck = await ackWhere(
        s2.zone,
        after,
        'active with 3+ steps after the takeover',
        TIMEOUTS.message,
        (a) => a.active && a.steps >= 3,
      );
    } finally {
      clearInterval(reusedTimer);
    }
    check(
      staleAcks.length === 0,
      `S2: got stale acks of the old page's seq before steering: ${describeAcks(staleAcks)}`,
    );
    check(
      reusedAck.x > takeoverStart.x + 1,
      `S2: steering east with the reused seq moved to ${formatPoint(reusedAck)} from ${formatPoint(takeoverStart)}`,
    );
    s2.zone.sendSteer({ angle: null, seq: after + 1 });
    await expectEnded(s2.zone, after + 1, 'released');
    log(`  S2 moved ${formatPoint(takeoverStart)} -> ${formatPoint(reusedAck)} with seq ${after}`);
    check(s2.zone.errors.length === 0, `S2: unexpected errors ${JSON.stringify(s2.zone.errors)}`);

    const elapsed = Date.now() - started;
    log(`  steer took ${(elapsed / 1000).toFixed(1)} s`);
    check(
      elapsed <= STEER_LIMITS.budget,
      `steer took ${(elapsed / 1000).toFixed(1)} s, budget ${(STEER_LIMITS.budget / 1000).toFixed(0)} s`,
    );
  } finally {
    await Promise.all(open.map((zone) => zone.leaveQuietly()));
  }
}
