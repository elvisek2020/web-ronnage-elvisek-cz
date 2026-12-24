/**
 * M4.8 end-to-end scenario `rest` through the public entrypoint (docs/milestones/M4.8.md §10.1,
 * ADR 0025): sitting down to rest.
 *
 * 1. A fresh verified rune mage joins and gets `sit_state {sitting: false, regenFactor: 3}`.
 * 2. `sit {sit: true}` -> `sit_state {sitting: true, reason: 'command'}`; the own `players` entry
 *    has `sitting: true` (others see the posture).
 * 3. M4.9 (stand up first, docs/milestones/M4.9.md §7): seated `move_to` towards the town gate ->
 *    `move_rejected {reason: 'immobile', i18nKey: 'error.sit_stand_first'}`, no `sit_state`, own
 *    `players` entry still `sitting: true`; a new `steer` intent -> the same, its heartbeats are not
 *    answered again; an `attack` on a mob out of reach (when one is in view) -> `combat_rejected
 *    {out_of_range, error.sit_stand_first}`; `sit {sit: false}` -> `sit_state {sitting: false,
 *    reason: 'command'}`; `move_to` -> `path`.
 * 4. In the beginner meadow it attacks a passive mob; right after the first swing (`combat_events`
 *    with the own character as `src` or `dst`) `sit {sit: true}` -> `sit_rejected {in_combat}`.
 * 5. After the kill (more fights, at most `REST_LIMITS.maxFights` = 4, until the HP deficit is big
 *    enough to measure; a smaller deficit after the last fight shrinks both measurement windows,
 *    `measurementWindows`) it waits for the first HP that comes back, measures the HP regeneration rate
 *    standing, sits down and measures it seated: seated ≥ 2.5 × standing (expected 3×).
 *    Still seated in the meadow, an `attack` on a living mob out of reach (but within
 *    `max_target_distance_m`) -> `combat_rejected {out_of_range, error.sit_stand_first}` and the
 *    character keeps sitting (skipped with a log line when no such mob is in view).
 * 6. `sit {sit: false}` -> `sit_state {sitting: false, reason: 'command'}`.
 *
 * Rates come from the arrival times of the `vitals` messages (HP rises by whole points, so the rate
 * between the first and the last change of a window is far more exact than the gain of a fixed
 * window). Uses the fixed coordinates of zone.greenhollow (docs/maps.md). Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  API_ROUTES,
  type CombatRejectedMessage,
  MetaResponseSchema,
  type MobStateView,
  type MoveRejectedMessage,
  PROTOCOL_VERSION,
  SIT_STAND_FIRST_I18N_KEY,
  type SitChangeReason,
  type SitStateMessage,
} from '@ronnage/protocol';
import { E2eError, check, sleep, waitFor } from './assert';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, requestMove, type Joined } from './m2';
import { describeMobs, describeOwn, ownDead, walkRoute } from './m3';
import { fightMob } from './m4';
import { distance, formatPoint, type Point } from './movement';
import { PLAY_POINTS, PLAY_ROUTES, pickBeginnerMob } from './play';
import type { ZoneClient } from './zone';

/** Content the scenario relies on (content/balance.yaml `regen`; checked by rest.test.ts). */
export const REST_CONTENT = {
  /** balance.regen.sit_factor (also compared with `sit_state.regenFactor`). */
  sitFactor: 3,
  /** balance.regen.out_of_combat_s */
  outOfCombatS: 8,
  /** balance.regen.player_hp_pct_per_s */
  hpPctPerS: 0.02,
  /** Acceptance: the seated rate must be at least this multiple of the standing one (§10.1). */
  minRatio: 2.5,
  /** M4.9: `i18nKey` of a movement intent refused while seated (protocol `SIT_STAND_FIRST_I18N_KEY`). */
  standFirstKey: SIT_STAND_FIRST_I18N_KEY,
  /** content/classes/rune_mage.yaml `combat.attack_range` (the scenario's class). */
  mageAttackRangeM: 10,
  /** balance.combat.range_tolerance_m */
  rangeToleranceM: 0.5,
  /** balance.combat.max_target_distance_m (farther targets answer a plain `out_of_range`). */
  maxTargetDistanceM: 40,
} as const;

/** M4.9: a far mob must be this much beyond the reach / inside the target limit (mobs wander). */
export const FAR_MOB_MARGIN_M = 4;

/** M7: beginner mobs that never flee (content/mobs/*.yaml without `ai.flee`), tried first. */
export const REST_PREFERRED_MOBS: readonly string[] = ['mob.moss_beetle'];

/** Timeouts and windows of the scenario (ms unless noted). */
export const REST_LIMITS = {
  /** The whole scenario. */
  budget: 300_000,
  /** One fight. */
  fight: 60_000,
  /** A living beginner mob shows up in view. */
  findMob: 20_000,
  /**
   * Fights until the HP deficit is big enough to measure (the in-combat check is in the first).
   * 4 beginner kills give at most 4 × 20 XP < 100 (xp_to_next[0]), so no level-up refills the HP.
   */
  maxFights: 4,
  /** Slack after `out_of_combat_s` (from the last own combat event) for the regeneration to start. */
  outOfCombatSlack: 1_000,
  /** Standing measurement window. */
  standingWindow: 3_000,
  /** Seated measurement window. */
  seatedWindow: 2_000,
  /**
   * Shortest windows when the fights left a smaller deficit (the windows shrink proportionally,
   * `measurementWindows`): still several whole-HP changes at the content's rates.
   */
  minStandingWindow: 1_800,
  minSeatedWindow: 1_000,
  /** Every window needs at least this many HP changes for a rate. */
  minSamples: 3,
  /** Extra HP deficit (share of maxHp) on top of what both windows regenerate. */
  deficitMarginShare: 0.04,
  /** M4.9: how long the refused steer intent keeps sending heartbeats before the release. */
  steerHeartbeatWindow: 1_000,
} as const;

/** M4.9: steering angle east (+X) in the `heading` convention (0 = +Z, 16384 = +X). */
const STEER_EAST = 16384;

/** Letters for generated character names (letters only, balance.character.name). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** A fresh rune mage on the reserved `.test` domain ("Sedi" + 8 letters). Password never printed. */
export function freshRestPlayer(random: (n: number) => number = randomInt): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += NAME_LETTERS[random(NAME_LETTERS.length)];
  return {
    label: 'R',
    email: `e2e-rest-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Sedi${suffix}`,
    classId: 'class.rune_mage',
  };
}

/**
 * Whether a `sit_state` matches `sitting`, the content's factor and `reason` (`null` = the
 * initial / resent state without a reason). Pure.
 */
export function sitStateIs(
  state: SitStateMessage | undefined,
  sitting: boolean,
  reason: SitChangeReason | null,
  factor: number = REST_CONTENT.sitFactor,
): boolean {
  if (state === undefined || state.sitting !== sitting || state.regenFactor !== factor) {
    return false;
  }
  return reason === null ? state.reason === undefined : state.reason === reason;
}

/** One HP observation: `hp` at the arrival time `atMs` of a `vitals` message. */
export interface HpSample {
  atMs: number;
  hp: number;
}

/** `vitals` log + arrival times -> samples (the shorter list decides the length). Pure. */
export function hpSamplesOf(
  vitals: readonly { hp: number }[],
  times: readonly number[],
): HpSample[] {
  const samples: HpSample[] = [];
  const n = Math.min(vitals.length, times.length);
  for (let i = 0; i < n; i++) {
    samples.push({ atMs: times[i] as number, hp: (vitals[i] as { hp: number }).hp });
  }
  return samples;
}

/**
 * HP regeneration rate (HP per second) inside `[fromMs, toMs]`: between the first and the last
 * sample of the window. Null when the window has fewer than `minSamples` samples, no time between
 * them, or HP fell (a hit: not a regeneration window). Pure.
 */
export function regenRate(
  samples: readonly HpSample[],
  fromMs: number,
  toMs: number,
  minSamples: number = REST_LIMITS.minSamples,
): number | null {
  const inside = samples.filter((s) => s.atMs >= fromMs && s.atMs <= toMs);
  if (inside.length < minSamples) return null;
  for (let i = 1; i < inside.length; i++) {
    if ((inside[i] as HpSample).hp < (inside[i - 1] as HpSample).hp) return null;
  }
  const first = inside[0] as HpSample;
  const last = inside[inside.length - 1] as HpSample;
  const spanMs = last.atMs - first.atMs;
  if (spanMs <= 0) return null;
  return ((last.hp - first.hp) * 1000) / spanMs;
}

/**
 * HP below max needed before measuring: what both windows regenerate at the content's rates (the
 * HP must not reach the maximum before the seated window ends) plus a margin. Pure.
 */
export function requiredDeficit(maxHp: number): number {
  const perS = maxHp * REST_CONTENT.hpPctPerS;
  const standing = (perS * REST_LIMITS.standingWindow) / 1000;
  const seated = (perS * REST_CONTENT.sitFactor * REST_LIMITS.seatedWindow) / 1000;
  return Math.ceil(standing + seated + maxHp * REST_LIMITS.deficitMarginShare);
}

/** Lengths of the standing and seated measurement windows in ms. */
export interface MeasurementWindows {
  readonly standing: number;
  readonly seated: number;
}

/**
 * Windows that the HP deficit allows: the full windows when the deficit reaches
 * `requiredDeficit`, otherwise both shrunk by the same share (the margin stays), never below the
 * minimum windows; null when even the minimum windows would regenerate the HP to the maximum. Pure.
 */
export function measurementWindows(deficit: number, maxHp: number): MeasurementWindows | null {
  const full: MeasurementWindows = {
    standing: REST_LIMITS.standingWindow,
    seated: REST_LIMITS.seatedWindow,
  };
  const needed = requiredDeficit(maxHp);
  if (deficit >= needed) return full;
  const perS = maxHp * REST_CONTENT.hpPctPerS;
  const margin = maxHp * REST_LIMITS.deficitMarginShare;
  const regenOf = (w: MeasurementWindows): number =>
    (perS * w.standing) / 1000 + (perS * REST_CONTENT.sitFactor * w.seated) / 1000;
  const share = (deficit - margin) / regenOf(full);
  if (!(share > 0)) return null;
  const windows: MeasurementWindows = {
    standing: Math.max(REST_LIMITS.minStandingWindow, Math.floor(full.standing * share)),
    seated: Math.max(REST_LIMITS.minSeatedWindow, Math.floor(full.seated * share)),
  };
  return regenOf(windows) + margin <= deficit ? windows : null;
}

/**
 * Checks the two measured rates: both positive, seated ≥ `minRatio` × standing. Returns an error
 * description or null. Pure.
 */
export function regenRatioProblem(
  standing: number | null,
  seated: number | null,
  minRatio: number = REST_CONTENT.minRatio,
): string | null {
  if (standing === null) return 'no standing regeneration measured (too few vitals)';
  if (seated === null) return 'no seated regeneration measured (too few vitals)';
  if (standing <= 0) return `standing rate ${standing.toFixed(2)} HP/s is not positive`;
  const ratio = seated / standing;
  if (ratio < minRatio) {
    return `seated ${seated.toFixed(2)} HP/s is only ${ratio.toFixed(2)}× standing ${standing.toFixed(2)} HP/s (expected ≥ ${minRatio}×)`;
  }
  return null;
}

/** Waits for a `sit_state` after index `from` that matches `sitting`/`reason`; returns it. */
async function expectSitState(
  zone: ZoneClient,
  from: number,
  sitting: boolean,
  reason: SitChangeReason | null,
  timeout: number = TIMEOUTS.message,
): Promise<SitStateMessage> {
  return waitFor(
    `${zone.label} receives sit_state {sitting: ${sitting}${reason === null ? '' : `, reason: ${reason}`}}`,
    timeout,
    () => zone.sitStates.slice(from).find((s) => sitStateIs(s, sitting, reason)),
    () => `sit_state log ${JSON.stringify(zone.sitStates)}`,
  );
}

/** M4.9: whether a `move_rejected` is the "stand up first" refusal (`immobile` + the key). Pure. */
export function isStandFirstMove(rejected: MoveRejectedMessage | undefined): boolean {
  return rejected?.reason === 'immobile' && rejected.i18nKey === REST_CONTENT.standFirstKey;
}

/** M4.9: whether a `combat_rejected` is the seated far-attack refusal. Pure. */
export function isStandFirstAttack(rejected: CombatRejectedMessage | undefined): boolean {
  return (
    rejected?.action === 'attack' &&
    rejected.reason === 'out_of_range' &&
    rejected.i18nKey === REST_CONTENT.standFirstKey
  );
}

/**
 * M4.9: the nearest living mob that is clearly out of the rune mage's reach (attack range +
 * tolerance + `FAR_MOB_MARGIN_M`) but clearly inside `max_target_distance_m` (− the margin), so a
 * seated attack on it can only be refused as "stand up first". Undefined when none. Pure.
 */
export function pickFarMob(mobs: readonly MobStateView[], own: Point): MobStateView | undefined {
  const min = REST_CONTENT.mageAttackRangeM + REST_CONTENT.rangeToleranceM + FAR_MOB_MARGIN_M;
  const max = REST_CONTENT.maxTargetDistanceM - FAR_MOB_MARGIN_M;
  let best: MobStateView | undefined;
  for (const mob of mobs) {
    if (mob.dead) continue;
    const d = distance(own, mob);
    if (d < min || d > max) continue;
    if (!best || d < distance(own, best)) best = mob;
  }
  return best;
}

/**
 * M4.9: while seated, an `attack` on a mob out of reach is refused with `combat_rejected
 * {out_of_range, error.sit_stand_first}`; nothing starts and the character keeps sitting. Returns
 * false (after a log line) when no suitable mob is in view.
 */
async function checkSeatedFarAttack(joined: Joined, log: (line: string) => void): Promise<boolean> {
  const { zone } = joined;
  const own = ownPosition(joined);
  const mob = own ? pickFarMob(zone.mobs(), own) : undefined;
  if (!own || !mob) {
    log('  no living mob out of reach in view: seated far attack not checked here');
    return false;
  }
  const rejectionsBefore = zone.combatRejections.length;
  const autoAttacksBefore = zone.autoAttacks.length;
  const sitStatesBefore = zone.sitStates.length;
  zone.attack(mob.id);
  const rejected = await waitFor(
    `${zone.label}: combat_rejected for the seated attack on ${mob.templateId} #${mob.id}`,
    TIMEOUTS.message,
    () => zone.combatRejections[rejectionsBefore],
    () => `${describeOwn(joined)}, mob at ${formatPoint(mob)}`,
  );
  check(
    isStandFirstAttack(rejected),
    `${zone.label}: seated attack ${distance(own, mob).toFixed(1)} m away answered ${JSON.stringify(rejected)}, expected out_of_range + ${REST_CONTENT.standFirstKey}`,
  );
  await sleep(300);
  check(
    zone.sitStates.length === sitStatesBefore && zone.player(joined.self)?.sitting === true,
    `${zone.label}: the refused attack stood the character up (${JSON.stringify(zone.sitStates.slice(sitStatesBefore))})`,
  );
  check(
    !zone.autoAttacks.slice(autoAttacksBefore).some((a) => a.target === mob.id),
    `${zone.label}: the refused seated attack started an auto-attack`,
  );
  log(
    `  seated attack on ${mob.templateId} #${mob.id} ${distance(own, mob).toFixed(1)} m away -> combat_rejected {out_of_range, ${REST_CONTENT.standFirstKey}}`,
  );
  return true;
}

/** The HP deficit of the own character (maxHp - hp), from the latest `vitals`. */
function deficitOf(zone: ZoneClient): { deficit: number; maxHp: number } {
  const vitals = zone.vitals;
  check(vitals, `${zone.label}: no vitals received`);
  return { deficit: vitals.maxHp - vitals.hp, maxHp: vitals.maxHp };
}

/**
 * §10.1 steps 4-5: fights beginner mobs; in the first fight sends `sit` right after the first own
 * combat event and expects `sit_rejected {in_combat}`. Stops once the HP deficit is enough for the
 * measurement.
 */
async function fightForDeficit(
  joined: Joined,
  log: (line: string) => void,
): Promise<MeasurementWindows> {
  const { zone } = joined;
  let inCombatChecked = false;
  for (let fight = 1; fight <= REST_LIMITS.maxFights; fight++) {
    check(!ownDead(joined), `${zone.label} died in the beginner meadow (${describeOwn(joined)})`);
    const killed = new Set(zone.combatEvents.filter((e) => e.killed).map((e) => e.dst));
    const mob = await waitFor(
      `${zone.label}: a living beginner mob in view`,
      REST_LIMITS.findMob,
      () => {
        const own = ownPosition(joined);
        if (!own) return undefined;
        // M4.13: a field longear takes fright once at 35 % HP and hits nobody meanwhile, so prefer
        // moss beetles (they never stop hitting back and build the HP deficit faster); any beginner
        // mob as a fallback.
        return (
          pickBeginnerMob(zone.mobs(), own, killed, REST_PREFERRED_MOBS) ??
          pickBeginnerMob(zone.mobs(), own, killed)
        );
      },
      () => describeMobs(zone),
    );
    log(`  fight ${fight}: ${mob.templateId} #${mob.id} at ${formatPoint(mob)}`);
    const eventsBefore = zone.combatEvents.length;
    const rejectionsBefore = zone.sitRejections.length;
    const sitStatesBefore = zone.sitStates.length;
    const fighting = fightMob(joined, mob.id, Date.now() + REST_LIMITS.fight, log);
    if (!inCombatChecked) {
      await waitFor(
        `${zone.label}: the first combat event of the fight`,
        REST_LIMITS.fight,
        () =>
          zone.combatEvents
            .slice(eventsBefore)
            .some((e) => e.src === joined.self || e.dst === joined.self)
            ? true
            : undefined,
        () => describeOwn(joined),
      );
      zone.sit(true);
      const rejection = await waitFor(
        `${zone.label}: sit_rejected for sit during the fight`,
        TIMEOUTS.message,
        () => zone.sitRejections[rejectionsBefore],
        () => `sit_state log ${JSON.stringify(zone.sitStates)}`,
      );
      check(
        rejection.reason === 'in_combat' && rejection.i18nKey === 'error.sit_in_combat',
        `${zone.label}: sit in combat answered ${JSON.stringify(rejection)}, expected in_combat`,
      );
      check(
        zone.sitStates.length === sitStatesBefore,
        `${zone.label}: a refused sit changed the seated state (${JSON.stringify(zone.sitStates.slice(sitStatesBefore))})`,
      );
      inCombatChecked = true;
      log('  sit right after the first swing -> sit_rejected {in_combat}');
    }
    const result = await fighting;
    check(result !== 'died', `${zone.label} died fighting ${mob.templateId} #${mob.id}`);
    const { deficit, maxHp } = deficitOf(zone);
    const needed = requiredDeficit(maxHp);
    log(`  fight ${fight} ended (${result}): HP ${maxHp - deficit}/${maxHp}, deficit ${deficit}`);
    if (deficit >= needed) return measurementWindows(deficit, maxHp)!;
    if (fight < REST_LIMITS.maxFights) {
      log(`  deficit ${deficit} < ${needed} HP needed for the measurement: next fight`);
    }
  }
  const { deficit, maxHp } = deficitOf(zone);
  const shorter = measurementWindows(deficit, maxHp);
  if (shorter) {
    log(
      `  deficit ${deficit} < ${requiredDeficit(maxHp)} HP: shorter windows ` +
        `${shorter.standing} ms standing, ${shorter.seated} ms seated`,
    );
    return shorter;
  }
  throw new E2eError(
    `${zone.label}: HP deficit ${deficit}/${maxHp} after ${REST_LIMITS.maxFights} fights, ` +
      `${requiredDeficit(maxHp)} HP needed to measure the regeneration`,
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runRest(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const started = Date.now();

  log(`rest: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Fresh verified account, join, initial sit_state ----------------------------------
    log('1. fresh account R (rune mage, verified through the mail sink), join, sit_state');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const actor = await prepareActor(http, freshRestPlayer(), password, log);
    const r = await join(baseUrl, 'R', actor);
    const { zone } = r;
    open.push(zone);
    await expectSitState(zone, 0, false, null);
    check(
      zone.player(r.self)?.sitting === false,
      `R: own PlayerState.sitting ${String(zone.player(r.self)?.sitting)} after the join`,
    );
    log(`  sit_state {sitting: false, regenFactor: ${REST_CONTENT.sitFactor}}`);

    // 2. Sit down -----------------------------------------------------------------------------
    log('2. sit {sit: true} -> sit_state {sitting: true, reason: command}, PlayerState.sitting');
    let from = zone.sitStates.length;
    zone.sit(true);
    await expectSitState(zone, from, true, 'command');
    await waitFor(
      'R: own PlayerState.sitting true',
      TIMEOUTS.visibility,
      () => (zone.player(r.self)?.sitting === true ? true : undefined),
      () => describeOwn(r),
    );

    // 3. Stand up first (M4.9) -------------------------------------------------------------
    log(
      `3. seated move_to ${formatPoint(PLAY_POINTS.gate)}, new steer -> move_rejected {immobile, ${REST_CONTENT.standFirstKey}}`,
    );
    from = zone.sitStates.length;
    const pathsBefore = zone.paths.length;
    const refused = await requestMove(r, PLAY_POINTS.gate);
    check(
      !refused.path && isStandFirstMove(refused.rejected),
      `R: seated move_to answered ${JSON.stringify(refused.path ?? refused.rejected)}, expected move_rejected {immobile, ${REST_CONTENT.standFirstKey}}`,
    );
    // A new steering intent (keys held), with heartbeats every 200 ms like the client.
    const steerSeq = zone.steer(STEER_EAST);
    const steerRefusal = await waitFor(
      `R: move_rejected for the seated steer (seq ${steerSeq})`,
      TIMEOUTS.message,
      () => zone.moveRejections.find((m) => m.seq === steerSeq),
      () => describeOwn(r),
    );
    check(
      isStandFirstMove(steerRefusal),
      `R: seated steer answered ${JSON.stringify(steerRefusal)}, expected immobile + ${REST_CONTENT.standFirstKey}`,
    );
    await sleep(REST_LIMITS.steerHeartbeatWindow);
    zone.steer(null, { heartbeat: false });
    await sleep(300);
    check(
      zone.moveRejections.filter((m) => m.seq === steerSeq).length === 1,
      `R: heartbeats of the refused steer were answered again (${JSON.stringify(zone.moveRejections)})`,
    );
    check(
      zone.sitStates.length === from,
      `R: a refused movement intent changed the seated state (${JSON.stringify(zone.sitStates.slice(from))})`,
    );
    check(
      zone.paths.length === pathsBefore,
      `R: a refused movement intent produced a path (${JSON.stringify(zone.paths.slice(pathsBefore))})`,
    );
    check(
      zone.player(r.self)?.sitting === true && zone.player(r.self)?.moving === false,
      `R: not seated in place after the refused intents (${describeOwn(r)})`,
    );
    log('  move_to and steer refused, heartbeats ignored, still seated');
    await checkSeatedFarAttack(r, log);

    log(
      `   sit {sit: false} -> sit_state {command}, then move_to ${formatPoint(PLAY_POINTS.gate)}`,
    );
    from = zone.sitStates.length;
    zone.sit(false);
    await expectSitState(zone, from, false, 'command');
    const answer = await requestMove(r, PLAY_POINTS.gate);
    check(
      answer.path,
      `R: move_to ${formatPoint(PLAY_POINTS.gate)} after standing up rejected (${JSON.stringify(answer.rejected)}) at ${describeOwn(r)}`,
    );
    await waitFor(
      'R: own PlayerState.sitting false while walking',
      TIMEOUTS.visibility,
      () => (zone.player(r.self)?.sitting === false ? true : undefined),
      () => describeOwn(r),
    );

    // 4.-5. Fight (sit refused in combat), measure regeneration -----------------------------
    log('4. walk to the beginner meadow, fight: sit right after a swing is refused');
    check((await walkRoute(r, PLAY_ROUTES.spawnToMeadow)) === 'arrived', 'R died on the way');
    const windows = await fightForDeficit(r, log);
    check(
      zone.levelUps.length === 0,
      'R: a level-up refilled the HP during the fights (beginner XP changed? lower REST_LIMITS.maxFights)',
    );

    log('5. out of combat: regeneration standing vs seated');
    const lastCombatAt = zone.lastOwnCombatAt ?? Date.now();
    // The fight ends `fight_over_s` after a kill, `out_of_combat_s` when something still fights R: the
    // first HP that comes back says which. Waiting the long time would heal the deficit meanwhile.
    await waitFor(
      'R: the HP come back after the fight',
      REST_CONTENT.outOfCombatS * 1000 + REST_LIMITS.outOfCombatSlack,
      () => {
        const calm = hpSamplesOf(zone.vitalsLog, zone.vitalsTimes).filter(
          (sample) => sample.atMs >= lastCombatAt,
        );
        return calm.length > 1 && calm.at(-1)!.hp > calm[0]!.hp;
      },
    );
    log(`  regeneration started ${Date.now() - lastCombatAt} ms after the last blow`);
    check(zone.sitState?.sitting === false, 'R: seated before the standing window');
    const standingFrom = Date.now();
    await sleep(windows.standing);
    const standingTo = Date.now();
    from = zone.sitStates.length;
    zone.sit(true);
    const seatedState = await expectSitState(zone, from, true, 'command');
    check(
      seatedState.regenFactor === REST_CONTENT.sitFactor,
      `R: sit_state.regenFactor ${seatedState.regenFactor}, content expects ${REST_CONTENT.sitFactor}`,
    );
    const seatedFrom = Date.now();
    await sleep(windows.seated);
    const seatedTo = Date.now();
    const samples = hpSamplesOf(zone.vitalsLog, zone.vitalsTimes);
    const standing = regenRate(samples, standingFrom, standingTo);
    const seated = regenRate(samples, seatedFrom, seatedTo);
    const problem = regenRatioProblem(standing, seated);
    check(
      problem === null,
      `R: ${problem} (HP samples ${JSON.stringify(samples.filter((s) => s.atMs >= standingFrom))})`,
    );
    log(
      `  standing ${standing?.toFixed(2)} HP/s, seated ${seated?.toFixed(2)} HP/s ` +
        `(${((seated ?? 0) / (standing ?? 1)).toFixed(2)}×)`,
    );
    // M4.9: still seated in the meadow, an attack on a mob out of reach is refused.
    await checkSeatedFarAttack(r, log);

    // 6. Stand up -----------------------------------------------------------------------------
    log('6. sit {sit: false} -> sit_state {sitting: false, reason: command}');
    from = zone.sitStates.length;
    zone.sit(false);
    await expectSitState(zone, from, false, 'command');
    await waitFor(
      'R: own PlayerState.sitting false',
      TIMEOUTS.visibility,
      () => (zone.player(r.self)?.sitting === false ? true : undefined),
      () => describeOwn(r),
    );

    for (const client of open) {
      check(
        client.errors.length === 0,
        `${client.label}: unexpected error messages ${JSON.stringify(client.errors)}`,
      );
    }
    const elapsed = Date.now() - started;
    log(`  rest took ${(elapsed / 1000).toFixed(1)} s`);
    check(
      elapsed <= REST_LIMITS.budget,
      `rest took ${(elapsed / 1000).toFixed(1)} s, budget ${(REST_LIMITS.budget / 1000).toFixed(0)} s`,
    );
  } finally {
    await Promise.all(open.map((client) => client.leaveQuietly()));
  }
}
