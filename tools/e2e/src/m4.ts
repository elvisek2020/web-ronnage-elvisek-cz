/**
 * M4 end-to-end scenario through the public entrypoint (docs/milestones/M4.md §9): a fresh warden
 * (generated account, so it always starts at level 1 with 0 XP) walks to the forest meadow, kills
 * grey wolves and sees `xp_gain` and `progress` grow; if it reaches level 2 within the budget the
 * level-up is checked (`level_up`, `progress`, `stats`, `PlayerState.level`, HP refill). Then it
 * leaves, `GET /api/characters` shows the stored level and a rejoin restores the same progress.
 * Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type MobStateView,
  type ProgressMessage,
  type XpGainMessage,
} from '@ronnage/protocol';
import { E2eError, check, sleep, waitFor } from './assert';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, type Actor, type Joined } from './m2';
import {
  M3_CONTENT,
  M3_POINTS,
  M3_ROUTES,
  M3_TIMEOUTS,
  describeMobs,
  describeOwn,
  ownDead,
  respawnInTown,
  startAttack,
  walkRoute,
} from './m3';
import { distance, formatPoint } from './movement';
import type { ZoneClient } from './zone';

/** M4.md §9 timeouts and limits. */
export const M4_LIMITS = {
  /** The whole scenario (M4.md §9: <= 3 minutes). */
  budget: 180_000,
  /** Step 3: further wolves after the first kill (M4.md §9: <= 75 s). */
  huntBudget: 75_000,
  /** Stop starting new fights below this share of maxHp (M4.md §9: 35 %). */
  minHpShare: 0.35,
  /**
   * Below minHpShare the warden retreats once to the meadow path (out of aggro range) and
   * regenerates (balance.regen: 8 s out of combat, then 2 %/s) to this share before it goes back –
   * only when at least `retreatMinBudget` ms of the hunt budget are left, keeping `returnReserve`
   * ms for the way back and one more fight.
   */
  resumeHpShare: 0.75,
  retreatMinBudget: 50_000,
  returnReserve: 20_000,
  /** `xp_gain` / `progress` / `stats` after the kill or the level-up. */
  answer: 3_000,
  /** Quiet time after `stop` before the last `progress` counts as final. */
  settle: 600,
  /** The level saved on leave shows up in `GET /api/characters` within this time. */
  saved: 5_000,
  /**
   * Out of combat = no own swing/hit for `balance.regen.out_of_combat_s` (8 s) + slack. A leave in
   * combat keeps the character in the world (combat logout, ADR 0009 §10) and saves it later.
   */
  outOfCombat: 9_000,
  /** Longest wait for out-of-combat before leaving anyway (then the save waits for the linger). */
  outOfCombatWait: 25_000,
  /** `balance.combat.logout_linger_max_s` (30 s) + slack: the save of a lingering leave. */
  lingerSave: 35_000,
} as const;

/** Letters for generated character names (letters only, balance.character.name). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * A fresh warden identity on the reserved `.test` domain: random e-mail and a random letters-only
 * character name ("Lovec" + 8 letters, 13 characters, within 3..16). The password is the shared
 * E2E test password (never printed).
 */
export function freshM4Player(random: (n: number) => number = randomInt): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += NAME_LETTERS[random(NAME_LETTERS.length)];
  const tag = randomBytes(6).toString('hex');
  return {
    label: 'F',
    email: `e2e-m4-${tag}@ronnage.test`,
    characterName: `Lovec${suffix}`,
    classId: 'class.warden',
  };
}

/**
 * Checks a `progress` that follows `before` after one `xp_gain` (M4.md §9 step 2). Without a
 * level-up xp and sp add up; with a level-up (`levelUp` = the new level) the level matches and
 * the remaining xp is below the new requirement (one level: before.xp + gain - before.xpToNext).
 * Returns an error description or null.
 */
export function progressMismatch(
  before: ProgressMessage,
  gain: XpGainMessage,
  after: ProgressMessage,
  levelUp: number | undefined,
): string | null {
  const show = (p: ProgressMessage): string => JSON.stringify(p);
  if (after.sp !== before.sp + gain.sp) {
    return `sp ${after.sp}, expected ${before.sp} + ${gain.sp} (before ${show(before)}, after ${show(after)})`;
  }
  if (levelUp === undefined) {
    if (after.level !== before.level || after.xp !== before.xp + gain.xp) {
      return `progress ${show(after)}, expected level ${before.level} xp ${before.xp + gain.xp} (before ${show(before)}, gain ${gain.xp})`;
    }
    return null;
  }
  if (after.level !== levelUp || after.level <= before.level) {
    return `progress level ${after.level}, expected the level_up level ${levelUp} > ${before.level}`;
  }
  if (after.xpToNext > 0 ? after.xp < 0 || after.xp >= after.xpToNext : after.xp !== 0) {
    return `progress ${show(after)}: xp outside 0..xpToNext after the level-up`;
  }
  if (after.level === before.level + 1 && after.xpToNext > 0) {
    const expected = before.xp + gain.xp - before.xpToNext;
    if (after.xp !== expected) {
      return `progress xp ${after.xp}, expected ${before.xp} + ${gain.xp} - ${before.xpToNext} = ${expected}`;
    }
  }
  return null;
}

const sameProgress = (a: ProgressMessage, b: ProgressMessage): boolean =>
  a.level === b.level && a.xp === b.xp && a.xpToNext === b.xpToNext && a.sp === b.sp;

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

/**
 * The wolf to fight next: a living one that already hits the character, else the nearest living
 * one. Wolves with a `killed` combat event are skipped even while the state still shows them
 * alive (the state patch may lag behind `combat_events`).
 */
function pickWolf(joined: Joined): MobStateView | undefined {
  const { zone } = joined;
  const own = ownPosition(joined);
  if (!own) return undefined;
  const killed = new Set(zone.combatEvents.filter((e) => e.killed).map((e) => e.dst));
  const alive = zone
    .mobs()
    .filter((m) => m.templateId === M3_CONTENT.wolf && !m.dead && !killed.has(m.id));
  for (let i = zone.combatEvents.length - 1; i >= 0; i--) {
    const event = zone.combatEvents[i];
    if (event?.dst !== joined.self) continue;
    const attacker = alive.find((m) => m.id === event.src);
    if (attacker) return attacker;
  }
  let best: MobStateView | undefined;
  for (const mob of alive) {
    if (!best || distance(own, mob) < distance(own, best)) best = mob;
  }
  return best;
}

export type FightResult = 'killed' | 'died' | 'timeout';

/**
 * Since M4.2 the hollow has 4 wolves instead of 6, so the nearest living one may stand past
 * `balance.combat.max_target_distance_m` (40 m) and `attack` would be rejected with
 * `out_of_range`. Wolves farther than this are approached first (as m3 does for the mini-boss).
 */
const WOLF_CLOSE_IN_M = 30;

/**
 * Walks towards a wolf beyond WOLF_CLOSE_IN_M until it is about 25 m away (best effort: a blocked
 * or rejected walk is ignored and the attack is tried from where the character stands).
 */
async function closeInOnWolf(
  joined: Joined,
  wolf: MobStateView,
  log: (line: string) => void,
): Promise<'ok' | 'died'> {
  const here = ownPosition(joined);
  if (!here || ownDead(joined)) return 'ok';
  const gap = distance(here, wolf);
  if (gap <= WOLF_CLOSE_IN_M) return 'ok';
  const share = (gap - WOLF_CLOSE_IN_M + 5) / gap;
  const step = { x: here.x + (wolf.x - here.x) * share, z: here.z + (wolf.z - here.z) * share };
  log(`  wolf #${wolf.id} ${gap.toFixed(1)} m away: closing in to ${formatPoint(step)}`);
  try {
    return (await walkRoute(joined, [step])) === 'died' ? 'died' : 'ok';
  } catch (error) {
    log(`  closing in failed (${(error as Error).message}); attacking from here`);
    return 'ok';
  }
}

/**
 * Attacks the mob `wolfId` until the own character lands the killing blow, dies, or `deadline`
 * passes (then the auto-attack is stopped). Re-attacks when the auto-attack stops early (as in
 * m3). Also used for the beginner mobs of the `play` scenario (M4.2).
 */
export async function fightMob(
  joined: Joined,
  wolfId: number,
  deadline: number,
  log: (line: string) => void,
): Promise<FightResult> {
  const { zone } = joined;
  const deathsBefore = zone.deaths.length;
  const eventsBefore = zone.combatEvents.length;
  await startAttack(joined, wolfId);
  let reattacks = 0;
  for (;;) {
    const kill = zone.combatEvents
      .slice(eventsBefore)
      .find((e) => e.src === joined.self && e.dst === wolfId && e.killed);
    if (kill) return 'killed';
    if (ownDead(joined) || zone.deaths.length > deathsBefore) return 'died';
    const target = zone.mob(wolfId);
    if (!target || target.dead) {
      // Somebody else (or nothing we saw) finished the mob: no XP for us, pick the next one.
      return 'timeout';
    }
    const last = zone.autoAttacks[zone.autoAttacks.length - 1];
    if (last && last.target === null && last.reason !== 'target_died') {
      check(
        reattacks < 3,
        `${zone.label}: auto-attack on #${wolfId} keeps stopping (${last.reason})`,
      );
      reattacks++;
      log(`  auto-attack stopped (${last.reason}), attacking #${wolfId} again`);
      await startAttack(joined, wolfId);
    }
    if (Date.now() >= deadline) {
      zone.stop();
      return 'timeout';
    }
    await sleep(50);
  }
}

/** Waits for the `xp_gain` of a kill and the matching `progress`; returns both. */
export async function expectXpForKill(
  joined: Joined,
  wolfId: number,
  before: ProgressMessage,
  gainsBefore: number,
  levelUpsBefore: number,
): Promise<{ gain: XpGainMessage; after: ProgressMessage }> {
  const { zone } = joined;
  const gain = await waitFor(
    `${zone.label}: xp_gain for mob #${wolfId}`,
    M4_LIMITS.answer,
    () => zone.xpGains[gainsBefore],
    () => `xp_gain ${JSON.stringify(zone.xpGains.slice(gainsBefore))}`,
  );
  check(
    Number.isInteger(gain.xp) && gain.xp > 0 && Number.isInteger(gain.sp) && gain.sp >= 0,
    `${zone.label}: xp_gain ${JSON.stringify(gain)}, expected xp > 0 and sp >= 0`,
  );
  check(
    gain.source === wolfId,
    `${zone.label}: xp_gain.source ${gain.source}, expected the killed mob #${wolfId}`,
  );
  let mismatch: string | null = 'no progress after the xp_gain';
  const after = await waitFor(
    `${zone.label}: progress reflecting xp_gain ${JSON.stringify(gain)}`,
    M4_LIMITS.answer,
    () => {
      const current = zone.progress;
      if (!current || sameProgress(current, before)) return undefined;
      const levelUp = zone.levelUps.slice(levelUpsBefore)[0]?.message.level;
      mismatch = progressMismatch(before, gain, current, levelUp);
      return mismatch === null ? current : undefined;
    },
    () => mismatch ?? '',
  );
  return { gain, after };
}

/** Level-up checks of M4.md §9 step 3 (reported, not required). */
export async function checkLevelUp(joined: Joined, index: number, log: (line: string) => void) {
  const { zone } = joined;
  const mark = zone.levelUps[index];
  check(mark, `${zone.label}: level_up #${index} missing`);
  const level = mark.message.level;
  await waitFor(
    `${zone.label}: progress.level ${level} after level_up`,
    M4_LIMITS.answer,
    () => zone.progress?.level === level,
    () => JSON.stringify(zone.progress),
  );
  const stats = await waitFor(
    `${zone.label}: stats.level ${level} after level_up`,
    M4_LIMITS.answer,
    () => (zone.stats?.level === level ? zone.stats : undefined),
    () => JSON.stringify(zone.stats),
  );
  await waitFor(
    `${zone.label}: own PlayerState.level ${level}`,
    TIMEOUTS.visibility,
    () => zone.player(joined.self)?.level === level,
    () => describeOwn(joined),
  );
  // The refill: the first vitals after level_up carries the new maxHp at full HP. A mob may hit in
  // the same tick, so a lower hp is only accepted when a hit on us arrived after the level_up.
  const refill = await waitFor(
    `${zone.label}: vitals with the new maxHp ${stats.maxHp} after level_up`,
    M4_LIMITS.answer,
    () => zone.vitalsLog.slice(mark.vitalsAt).find((v) => v.maxHp === stats.maxHp),
    () => JSON.stringify(zone.vitals),
  );
  if (refill.hp !== refill.maxHp) {
    const hit = zone.combatEvents
      .slice(mark.combatEventsAt)
      .some((e) => e.dst === joined.self && e.dmg > 0);
    check(
      hit,
      `${zone.label}: vitals ${refill.hp}/${refill.maxHp} right after level_up ${level}, expected a full refill`,
    );
    log(`  vitals ${refill.hp}/${refill.maxHp} after level_up (a mob hit in the same tick)`);
  }
  log(
    `  level_up ${level}: maxHp ${stats.maxHp}, patk ${stats.patk}, pdef ${stats.pdef}, ` +
      `crit ${stats.critChance}, PlayerState.level ${level}, HP refilled`,
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runM4(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const started = Date.now();
  const track = (joined: Joined): Joined => {
    open.push(joined.zone);
    return joined;
  };

  log(`m4: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Fresh account and warden, join, first progress / stats ----------------------------
    log('1. fresh account F (warden), join, progress and stats');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const actor: Actor = await prepareActor(http, freshM4Player(), password, log);
    let f = track(await join(baseUrl, 'F', actor));
    const first = await waitFor(
      'F receives progress',
      TIMEOUTS.message,
      () => f.zone.progress,
      () => describeOwn(f),
    );
    check(
      first.level === 1 && first.xp === 0 && first.sp === 0 && first.xpToNext > 0,
      `F: first progress ${JSON.stringify(first)}, expected level 1, xp 0, sp 0, xpToNext > 0`,
    );
    const stats1 = await waitFor('F receives stats', TIMEOUTS.message, () => f.zone.stats);
    const vitals1 = await waitFor('F receives vitals', TIMEOUTS.message, () => f.zone.vitals);
    check(
      stats1.level === 1 && stats1.maxHp > 0 && vitals1.maxHp === stats1.maxHp,
      `F: stats level ${stats1.level} maxHp ${stats1.maxHp}, vitals.maxHp ${vitals1.maxHp}; expected level 1 and equal maxHp`,
    );
    check(
      f.zone.player(f.self)?.level === 1,
      `F: own PlayerState.level ${f.zone.player(f.self)?.level}, expected 1`,
    );
    log(
      `  progress ${JSON.stringify(first)}, maxHp ${stats1.maxHp}, patk ${stats1.patk}, ` +
        `attributes ${JSON.stringify(stats1.attributes)}`,
    );

    // 2. Meadow, first wolf: xp_gain and progress ------------------------------------------
    log('2. walk to the meadow, kill a grey wolf, xp_gain + progress');
    check((await walkRoute(f, M3_ROUTES.spawnToMeadow)) === 'arrived', 'F died on the way');
    log(`  arrived in the meadow at ${describeOwn(f)}`);
    let kills = 0;
    let xpTotal = 0;
    let last: ProgressMessage = first;
    let levelUpsChecked = 0;
    const killOne = async (deadline: number, required: boolean): Promise<FightResult> => {
      const wolf = required
        ? await waitFor(
            `F: a living ${M3_CONTENT.wolf} in view`,
            M3_TIMEOUTS.findMob,
            () => pickWolf(f),
            () => describeMobs(f.zone),
          )
        : await pollUntil(deadline, () => pickWolf(f));
      if (!wolf) return 'timeout';
      const gainsBefore = f.zone.xpGains.length;
      const levelUpsBefore = f.zone.levelUps.length;
      const before = f.zone.progress ?? last;
      if ((await closeInOnWolf(f, wolf, log)) === 'died') return 'died';
      log(`  attacking wolf #${wolf.id} at ${formatPoint(wolf)} (HP ${f.zone.vitals?.hp})`);
      const result = await fightMob(f, wolf.id, deadline, log);
      if (result !== 'killed') return result;
      const { gain, after } = await expectXpForKill(
        f,
        wolf.id,
        before,
        gainsBefore,
        levelUpsBefore,
      );
      kills++;
      xpTotal += gain.xp;
      last = after;
      log(
        `  wolf #${wolf.id} killed: xp_gain ${gain.xp} / sp ${gain.sp} -> ${JSON.stringify(after)}`,
      );
      return 'killed';
    };

    const firstKill = await killOne(Date.now() + M3_TIMEOUTS.fight, true);
    if (firstKill !== 'killed') {
      throw new E2eError(
        `F: no wolf kill (${firstKill}) within ${M3_TIMEOUTS.fight} ms (${describeOwn(f)}; ${describeMobs(f.zone)})`,
      );
    }

    // 3. More wolves while the budget and HP allow; check a level-up if one comes -----------
    log('3. more wolves (<= 75 s, HP >= 35 %), level-up if reached');
    const huntDeadline = Date.now() + M4_LIMITS.huntBudget;
    let retreated = false;
    for (;;) {
      while (levelUpsChecked < f.zone.levelUps.length)
        await checkLevelUp(f, levelUpsChecked++, log);
      if (levelUpsChecked > 0) {
        log('  level-up reached: hunt done');
        break;
      }
      if (Date.now() >= huntDeadline) {
        log('  hunt budget used up');
        break;
      }
      if (ownDead(f)) {
        log('  F died while hunting: respawn (XP penalty is 0)');
        await respawnInTown(f, 'F');
        break;
      }
      if (hpShare(f.zone) < M4_LIMITS.minHpShare) {
        const hp = `${f.zone.vitals?.hp}/${f.zone.vitals?.maxHp}`;
        if (retreated || huntDeadline - Date.now() < M4_LIMITS.retreatMinBudget) {
          log(`  HP ${hp} below 35 %: no more fights`);
          break;
        }
        retreated = true;
        log(
          `  HP ${hp} below 35 %: retreat to ${formatPoint(M3_POINTS.meadowPath)} and regenerate`,
        );
        f.zone.stop();
        if ((await walkRoute(f, [M3_POINTS.meadowPath])) === 'died') continue;
        await pollUntil(huntDeadline - M4_LIMITS.returnReserve, () =>
          ownDead(f) || hpShare(f.zone) >= M4_LIMITS.resumeHpShare ? true : undefined,
        );
        if (ownDead(f)) continue;
        log(`  regenerated to ${f.zone.vitals?.hp}/${f.zone.vitals?.maxHp}, back to the meadow`);
        if (hpShare(f.zone) < M4_LIMITS.minHpShare) break;
        if ((await walkRoute(f, [M3_POINTS.meadow])) === 'died') continue;
        continue;
      }
      const result = await killOne(huntDeadline, false);
      if (result === 'died') continue; // respawn + stop on the next round
    }
    while (levelUpsChecked < f.zone.levelUps.length) await checkLevelUp(f, levelUpsChecked++, log);
    check(
      xpTotal > 0 && (last.level > 1 || last.xp === xpTotal),
      `F: ${kills} kill(s) gave ${xpTotal} XP but progress is ${JSON.stringify(last)}`,
    );
    log(
      `  ${kills} wolf kill(s), ${xpTotal} XP, progress ${JSON.stringify(last)}` +
        (levelUpsChecked > 0 ? `, level-up to ${last.level}` : ', no level-up within the budget'),
    );

    // 4. Leave, API level, rejoin with the same progress -----------------------------------
    log('4. leave, GET /api/characters level, rejoin with the same progress');
    if (ownDead(f)) {
      log('  F is dead: respawn first');
      await respawnInTown(f, 'F');
    }
    f.zone.stop();
    // Leave out of combat, so the leave saves at once (no combat-logout linger): walk out of the
    // meadow when still in it and wait until no swing touched the character for 9 s.
    const at = ownPosition(f);
    if (at && distance(at, M3_POINTS.meadow) < distance(at, M3_POINTS.spawn)) {
      if ((await walkRoute(f, [M3_POINTS.meadowPath])) === 'died') {
        log('  F died on the way out: respawn');
        await respawnInTown(f, 'F');
      }
    }
    const calm = await pollUntil(Date.now() + M4_LIMITS.outOfCombatWait, () =>
      f.zone.lastOwnCombatAt === undefined ||
      Date.now() - f.zone.lastOwnCombatAt >= M4_LIMITS.outOfCombat
        ? true
        : undefined,
    );
    if (!calm) log('  still in combat: the leave lingers, waiting longer for the save');
    await sleep(M4_LIMITS.settle);
    const final = f.zone.progress;
    check(final, 'F: no progress before leaving');
    if (!sameProgress(final, last)) {
      log(`  progress changed after the hunt: ${JSON.stringify(last)} -> ${JSON.stringify(final)}`);
    }
    await f.zone.leave();
    // The leave saves asynchronously: poll the list until the stored level shows up.
    const apiDeadline = Date.now() + (calm ? M4_LIMITS.saved : M4_LIMITS.lingerSave);
    let storedLevel: number | undefined;
    for (;;) {
      const list = expectOk(
        await http.get(API_ROUTES.characters, { bearer: actor.session.accessToken }),
        200,
        CharacterListResponseSchema,
      );
      const summary = list.characters.find((c) => c.id === actor.character.id);
      check(summary, `GET ${API_ROUTES.characters}: character ${actor.character.id} missing`);
      storedLevel = summary.level;
      if (storedLevel === final.level || Date.now() >= apiDeadline) break;
      await sleep(250);
    }
    check(
      storedLevel === final.level,
      `GET ${API_ROUTES.characters}: level ${storedLevel} after leaving, expected ${final.level}`,
    );
    log(`  GET ${API_ROUTES.characters}: level ${storedLevel}`);
    f = track(await join(baseUrl, 'F (rejoin)', actor));
    const again = await waitFor(
      'F (rejoin) receives progress',
      TIMEOUTS.message,
      () => f.zone.progress,
      () => describeOwn(f),
    );
    check(
      sameProgress(again, final),
      `F (rejoin): progress ${JSON.stringify(again)}, expected ${JSON.stringify(final)} from before leaving`,
    );
    const statsAgain = await waitFor(
      'F (rejoin) receives stats',
      TIMEOUTS.message,
      () => f.zone.stats,
    );
    check(
      statsAgain.level === final.level,
      `F (rejoin): stats.level ${statsAgain.level}, expected ${final.level}`,
    );
    await waitFor(
      `F (rejoin): own PlayerState.level ${final.level}`,
      TIMEOUTS.visibility,
      () => f.zone.player(f.self)?.level === final.level,
      () => describeOwn(f),
    );
    const here = ownPosition(f);
    log(
      `  rejoined with ${JSON.stringify(again)} at ${here ? formatPoint(here) : '?'}` +
        (here && distance(here, M3_POINTS.spawn) <= 1 ? ' (spawn)' : ''),
    );
    for (const zone of open) {
      check(
        zone.errors.length === 0,
        `${zone.label}: unexpected error messages ${JSON.stringify(zone.errors)}`,
      );
    }
    await f.zone.leave();

    const elapsed = Date.now() - started;
    log(`  m4 took ${(elapsed / 1000).toFixed(1)} s`);
    check(
      elapsed <= M4_LIMITS.budget,
      `m4 took ${(elapsed / 1000).toFixed(1)} s, budget ${(M4_LIMITS.budget / 1000).toFixed(0)} s`,
    );
  } finally {
    await Promise.all(open.map((zone) => zone.leaveQuietly()));
  }
}
