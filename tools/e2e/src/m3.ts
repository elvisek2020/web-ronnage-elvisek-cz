/**
 * M3 end-to-end scenario through the public entrypoint (docs/milestones/M3.md §8): a warden walks
 * to the forest meadow, kills a grey wolf that fights back, sees the corpse vanish and a new wolf
 * respawn, gets killed by the mini-boss on the rocky slope, respawns in town, dies once more and
 * rejoins dead -> alive at the spawn point with full HP. Uses the fixed coordinates of
 * zone.greenhollow (M2.md §4.4, M3.md §8). Never logs credentials.
 */
import {
  API_ROUTES,
  MOVE_REJECT_REASONS,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type CombatEventMessage,
  type MobStateView,
} from '@ronnage/protocol';
import { E2eError, check, waitFor } from './assert';
import { E2E_M3_PLAYERS, TIMEOUTS, e2ePassword } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, requestMove, type Actor, type Joined } from './m2';
import { distance, formatPoint, walkTimeoutMs, type Point, walkGoal } from './movement';
import type { ZoneClient } from './zone';

/** Fixed points of zone.greenhollow used by M3 (M3.md §8). */
export const M3_POINTS = {
  spawn: { x: 60, z: 140 },
  gate: { x: 96, z: 136 },
  /** Fork east of the gate: north to the meadow, south to the rocky slope. */
  fork: { x: 150, z: 136 },
  meadowPath: { x: 160, z: 100 },
  /** Centre of the `hollow_meadow` mob area (wolves, boars). */
  meadow: { x: 190, z: 62 },
  slopePath: { x: 165, z: 180 },
  /** Inside the `rocky_slope` mob area (beetles, the mini-boss). */
  slope: { x: 195, z: 210 },
} as const satisfies Record<string, Point>;

/** Routes as waypoint lists (each leg stays below `max_target_distance_m`). */
export const M3_ROUTES = {
  spawnToMeadow: [M3_POINTS.gate, M3_POINTS.fork, M3_POINTS.meadowPath, M3_POINTS.meadow],
  meadowToSlope: [
    M3_POINTS.meadow,
    M3_POINTS.meadowPath,
    M3_POINTS.fork,
    M3_POINTS.slopePath,
    M3_POINTS.slope,
  ],
  spawnToSlope: [M3_POINTS.gate, M3_POINTS.fork, M3_POINTS.slopePath, M3_POINTS.slope],
} as const satisfies Record<string, readonly Point[]>;

/**
 * Content numbers the scenario relies on (content/mobs, balance.yaml). Since M4 the warden's maxHp
 * is derived from attributes and level (and E levels up over reruns), so the scenario reads it
 * from `vitals` / `stats` instead of a constant.
 */
export const M3_CONTENT = {
  wolf: 'mob.grey_wolf',
  /** M5: the wolf slot may respawn as its rare named variant (`rare` in the zone, chance 0.05). */
  wolfRare: 'mob.greyfang_elder',
  boss: 'mob.ancient_stoneshell',
  bossNameKey: 'mob.ancient_stoneshell.name',
  wolfRespawnS: 15,
  corpseS: 4,
} as const;

/** M3.md §8 timeouts (ms). */
export const M3_TIMEOUTS = {
  /** The whole scenario (M3.md §8: <= 4 minutes; 1.5x when a step was retried). */
  budget: 240_000,
  /** A wolf with `dead: false` shows up in view after arriving in the meadow. */
  findMob: 15_000,
  /** The wolf dies (step 3) / the mini-boss kills the character (step 5, 7). */
  fight: 60_000,
  /** `auto_attack` / `combat_rejected` answer to `attack`. */
  answer: 3_000,
  /** Corpse removal after the kill: corpse_s + 2 s. */
  corpse: (M3_CONTENT.corpseS + 2) * 1000,
  /** New wolf after the kill: respawn_s + 10 s. */
  respawn: (M3_CONTENT.wolfRespawnS + 10) * 1000,
  /** State / vitals catch up after a death or a respawn. */
  settle: 5_000,
  /** Out-of-combat regeneration to full HP at the start (aborted earlier run). */
  regen: 60_000,
} as const;

/** Arrival at a waypoint: own position within this distance of the path end, standing. */
const ARRIVAL_TOLERANCE_M = 0.3;
/** A waypoint this close to the own position is skipped (no trivial move_to). */
const SKIP_WAYPOINT_M = 1;
/** Respawn / rejoin position vs. the zone spawn point (M3.md §8: ±1 m). */
const SPAWN_TOLERANCE_M = 1;

export type WalkResult = 'arrived' | 'died';

export const ownDead = (joined: Joined): boolean => joined.zone.player(joined.self)?.dead === true;

export function describeOwn(joined: Joined): string {
  const own = joined.zone.player(joined.self);
  const vitals = joined.zone.vitals;
  return own
    ? `${formatPoint(own)} moving ${own.moving} dead ${own.dead} hpPct ${own.hpPct}` +
        (vitals ? ` vitals ${vitals.hp}/${vitals.maxHp}` : '')
    : 'own player not in the state';
}

export function describeMobs(zone: ZoneClient): string {
  const mobs = zone
    .mobs()
    .map((m) => `#${m.id} ${m.templateId} @${formatPoint(m)}${m.dead ? ' dead' : ` ${m.hpPct}%`}`);
  return `${zone.label} sees ${mobs.length} mob(s)${mobs.length ? `: ${mobs.join('; ')}` : ''}`;
}

/** How often a walk among aggressive mobs may be taken up again after a hit ended its route. */
const MAX_WALK_RESUMES = 8;
/** The skill of the weavers that roots its target (content/skills/weaver_web.yaml). */
const WEB_SKILL = 'skill.weaver_web';

const isWebbed = ({ zone, self }: Joined): boolean =>
  zone.effectsOf(self)?.list.some((effect) => effect.skillId === WEB_SKILL) === true;

const webLetsGo = (joined: Joined): Promise<true> =>
  waitFor(
    `${joined.zone.label}: the web lets go`,
    M3_TIMEOUTS.settle,
    () => !isWebbed(joined) || undefined,
  );

/**
 * Walks the waypoints one after another (move_to with a fresh seq, wait for `path`, then for the
 * arrival). Returns 'died' as soon as the own character is dead (a mob caught it on the way).
 * Two stops belong to the game, the walk is then sent again: a hit ends a long walk (M4.15,
 * `route_ended combat`, the character finishes its leg), and a weaver's web holds the character for a
 * moment (M7). Any other stop on the way is a failure.
 */
export async function walkRoute(joined: Joined, route: readonly Point[]): Promise<WalkResult> {
  const { zone } = joined;
  for (const target of route) {
    for (let resumes = 0; ; resumes += 1) {
      if (ownDead(joined)) return 'died';
      const here = ownPosition(joined);
      if (here && distance(here, target) <= SKIP_WAYPOINT_M) break;
      const answer = await requestMove(joined, target);
      if (answer.rejected) {
        if (answer.rejected.reason === 'immobile') {
          if (!isWebbed(joined) || resumes >= MAX_WALK_RESUMES) return 'died';
          await webLetsGo(joined);
          continue;
        }
        throw new E2eError(
          `${zone.label}: move_to ${formatPoint(target)} rejected (${answer.rejected.reason}) ` +
            `at ${describeOwn(joined)}; stale position from an aborted run? Use a fresh database`,
        );
      }
      const path = answer.path;
      check(path, `${zone.label}: no path for move_to ${formatPoint(target)}`);
      const end = walkGoal(path);
      const endedByFight = () =>
        zone.routeEnds.some((ended) => ended.seq === answer.seq && ended.reason === 'combat');
      const effectsBefore = zone.effectsLog.length;
      const webbed = () =>
        zone.effectsLog
          .slice(effectsBefore)
          .some((m) => m.entity === joined.self && m.list.some((e) => e.skillId === WEB_SKILL));
      const result = await waitFor<WalkResult | 'stopped'>(
        `${zone.label} arrives at ${formatPoint(end)}`,
        // Twice the walk: a hit locks running for some seconds, so the rest goes slower than planned.
        2 * walkTimeoutMs(path, 0) + TIMEOUTS.walkSlack,
        () => {
          if (ownDead(joined)) return 'died';
          const own = ownPosition(joined);
          if (!own || own.moving) return undefined;
          if (distance(own, end) <= ARRIVAL_TOLERANCE_M) return 'arrived';
          return endedByFight() || webbed() ? 'stopped' : undefined;
        },
        () => `${describeOwn(joined)}, route_ended ${JSON.stringify(zone.routeEnds.slice(-3))}`,
      );
      if (result === 'died') return 'died';
      if (result === 'arrived') break;
      check(
        resumes < MAX_WALK_RESUMES,
        `${zone.label}: fights stopped the walk to ${formatPoint(end)} ${resumes + 1} times`,
      );
      await webLetsGo(joined);
    }
  }
  return 'arrived';
}

/** Sends `respawn` and waits until the own character stands alive at the spawn with full HP. */
export async function respawnInTown(joined: Joined, label: string): Promise<void> {
  joined.zone.respawn();
  await waitFor(
    `${label}: alive at the spawn ${formatPoint(M3_POINTS.spawn)} with full HP after respawn`,
    M3_TIMEOUTS.settle,
    () => {
      const own = joined.zone.player(joined.self);
      const vitals = joined.zone.vitals;
      return (
        own !== undefined &&
        !own.dead &&
        distance(own, M3_POINTS.spawn) <= SPAWN_TOLERANCE_M &&
        vitals !== undefined &&
        vitals.hp === vitals.maxHp
      );
    },
    () => describeOwn(joined),
  );
}

/** Nearest mob of `templateId` with `dead: false` in view, or undefined. */
export function nearestAlive(joined: Joined, templateId: string): MobStateView | undefined {
  const own = ownPosition(joined);
  if (!own) return undefined;
  let best: MobStateView | undefined;
  for (const mob of joined.zone.mobs()) {
    if (mob.templateId !== templateId || mob.dead) continue;
    if (!best || distance(own, mob) < distance(own, best)) best = mob;
  }
  return best;
}

/** A living wolf that already hits the character (fight that one first), or undefined. */
export function attackingWolf(joined: Joined): MobStateView | undefined {
  const events = joined.zone.combatEvents;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event?.dst !== joined.self) continue;
    const mob = joined.zone.mob(event.src);
    if (mob && !mob.dead && mob.templateId === M3_CONTENT.wolf) return mob;
  }
  return undefined;
}

/** Sends `attack` and waits for `auto_attack {target}`; a `combat_rejected` fails the step. */
export async function startAttack(joined: Joined, targetId: number): Promise<void> {
  const { zone } = joined;
  const autoBefore = zone.autoAttacks.length;
  const rejectedBefore = zone.combatRejections.length;
  zone.attack(targetId);
  const answer = await waitFor(
    `${zone.label}: auto_attack or combat_rejected for attack #${targetId}`,
    M3_TIMEOUTS.answer,
    () => {
      const rejected = zone.combatRejections
        .slice(rejectedBefore)
        .find((r) => r.action === 'attack');
      if (rejected) return { rejected };
      const started = zone.autoAttacks.slice(autoBefore).find((a) => a.target === targetId);
      return started ? { started } : undefined;
    },
  );
  if ('rejected' in answer && answer.rejected) {
    throw new E2eError(
      `${zone.label}: attack #${targetId} rejected (${answer.rejected.reason}, ${answer.rejected.i18nKey}); ${describeMobs(zone)}`,
    );
  }
}

type WolfResult = { kind: 'killed'; wolfId: number; event: CombatEventMessage } | { kind: 'died' };

/** Steps 2-3: walk to the meadow, attack the nearest wolf until it dies (or we do). */
async function huntWolf(joined: Joined, log: (line: string) => void): Promise<WolfResult> {
  const { zone } = joined;
  const deathsBefore = zone.deaths.length;
  if ((await walkRoute(joined, M3_ROUTES.spawnToMeadow)) === 'died') return { kind: 'died' };
  log(`  arrived in the meadow at ${describeOwn(joined)}`);
  const first = await waitFor(
    `${zone.label}: a living ${M3_CONTENT.wolf} in view`,
    M3_TIMEOUTS.findMob,
    () => attackingWolf(joined) ?? nearestAlive(joined, M3_CONTENT.wolf),
    () => describeMobs(zone),
  );
  const wolfId = first.id;
  log(`  attacking wolf #${wolfId} at ${formatPoint(first)}`);
  const eventsBefore = zone.combatEvents.length;
  await startAttack(joined, wolfId);

  const deadline = Date.now() + M3_TIMEOUTS.fight;
  let reattacks = 0;
  for (;;) {
    const events = zone.combatEvents.slice(eventsBefore);
    const kill = events.find((e) => e.src === joined.self && e.dst === wolfId && e.killed);
    if (kill) {
      const foughtBack = zone.combatEvents.some((e) => e.src === wolfId && e.dst === joined.self);
      check(
        foughtBack,
        `${zone.label}: wolf #${wolfId} died without a single swing at the character (it must fight back)`,
      );
      return { kind: 'killed', wolfId, event: kill };
    }
    if (ownDead(joined) || zone.deaths.length > deathsBefore) return { kind: 'died' };
    // The auto-attack ended without the kill (e.g. target_lost while chasing): attack again.
    const last = zone.autoAttacks[zone.autoAttacks.length - 1];
    if (last && last.target === null && last.reason !== 'target_died' && zone.mob(wolfId)) {
      check(
        reattacks < 3,
        `${zone.label}: auto-attack on #${wolfId} keeps stopping (${last.reason})`,
      );
      reattacks++;
      log(`  auto-attack stopped (${last.reason}), attacking #${wolfId} again`);
      await startAttack(joined, wolfId);
    }
    if (Date.now() >= deadline) {
      throw new E2eError(
        `timeout after ${M3_TIMEOUTS.fight} ms: ${zone.label} kills wolf #${wolfId} ` +
          `(last seen: ${describeOwn(joined)}; ${describeMobs(zone)}; ${events.length} combat events)`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * Beyond this distance the mini-boss may have wandered past `balance.combat.max_target_distance_m`
 * (40 m) from the arrival point, so `attack` would be rejected with `out_of_range`.
 */
const BOSS_CLOSE_IN_M = 30;

/**
 * Walks part of the way towards a mob that wandered far from the arrival point (best effort: a
 * blocked or rejected step is ignored and the attack is tried from where the character stands).
 */
async function closeInOn(joined: Joined, mob: Point, log: (line: string) => void): Promise<void> {
  const here = ownPosition(joined);
  if (!here || ownDead(joined)) return;
  const gap = distance(here, mob);
  if (gap <= BOSS_CLOSE_IN_M) return;
  const share = (gap - BOSS_CLOSE_IN_M + 5) / gap;
  const step = { x: here.x + (mob.x - here.x) * share, z: here.z + (mob.z - here.z) * share };
  log(`  mini-boss ${gap.toFixed(1)} m away: closing in to ${formatPoint(step)}`);
  try {
    await walkRoute(joined, [step]);
  } catch (error) {
    log(`  closing in failed (${(error as Error).message}); attacking from here`);
  }
}

/**
 * Steps 5 / 7: walk to the rocky slope and attack the mini-boss until it kills the character.
 * Returns the killer name key of the `died` message.
 */
async function dieToBoss(
  joined: Joined,
  route: readonly Point[],
  log: (line: string) => void,
): Promise<string | undefined> {
  const { zone } = joined;
  // Already dead (e.g. wolves killed E while it waited for the wolf respawn in step 4): that
  // death counts, so the caller sees its killer and takes the retry path.
  const deathsBefore =
    ownDead(joined) && zone.deaths.length > 0 ? zone.deaths.length - 1 : zone.deaths.length;
  if ((await walkRoute(joined, route)) === 'arrived') {
    log(`  arrived on the rocky slope at ${describeOwn(joined)}`);
    const boss = await waitFor(
      `${zone.label}: the living mini-boss ${M3_CONTENT.boss} in view`,
      M3_TIMEOUTS.findMob,
      () => nearestAlive(joined, M3_CONTENT.boss),
      () => describeMobs(zone),
    );
    await closeInOn(joined, boss, log);
    log(`  attacking the mini-boss #${boss.id} at ${formatPoint(boss)}`);
    if (!ownDead(joined)) await startAttack(joined, boss.id);
  }
  const died = await waitFor(
    `${zone.label} receives died`,
    M3_TIMEOUTS.fight,
    () => zone.deaths[deathsBefore],
    () => `${describeOwn(joined)}; ${describeMobs(zone)}`,
  );
  await waitFor(
    `${zone.label}: own PlayerState.dead true and vitals.hp 0`,
    M3_TIMEOUTS.settle,
    () => ownDead(joined) && zone.vitals?.hp === 0,
    () => describeOwn(joined),
  );
  return died.killerNameKey;
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runM3(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const started = Date.now();
  let retried = false;
  const track = (joined: Joined): Joined => {
    open.push(joined.zone);
    return joined;
  };

  log(`m3: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Account, character, join, vitals ------------------------------------------------
    log('1. account E (warden), join, vitals');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const actor: Actor = await prepareActor(http, E2E_M3_PLAYERS.e, password, log);
    let e = track(await join(baseUrl, 'E', actor));
    const vitals = await waitFor(
      'E receives vitals',
      TIMEOUTS.message,
      () => e.zone.vitals,
      () => describeOwn(e),
    );
    const stats = await waitFor(
      'E receives stats',
      TIMEOUTS.message,
      () => e.zone.stats,
      () => describeOwn(e),
    );
    const maxHp = stats.maxHp;
    check(
      Number.isInteger(maxHp) && maxHp > 0 && vitals.maxHp === maxHp,
      `E: vitals.maxHp ${vitals.maxHp}, stats.maxHp ${maxHp} (level ${stats.level}); expected the same positive integer`,
    );
    if (ownDead(e)) {
      log('  E is dead (aborted earlier run): respawn');
      await respawnInTown(e, 'E');
    }
    const hurtAt = ownPosition(e);
    if (
      (e.zone.vitals?.hp ?? 0) < maxHp &&
      hurtAt &&
      distance(hurtAt, M3_POINTS.spawn) > SPAWN_TOLERANCE_M + 1
    ) {
      // An aborted run may leave E hurt in the meadow: regenerate in town, not next to wolves.
      log(`  E has ${e.zone.vitals?.hp} HP at ${formatPoint(hurtAt)}: walking to the spawn first`);
      if ((await walkRoute(e, [M3_POINTS.spawn])) === 'died') await respawnInTown(e, 'E');
    }
    if ((e.zone.vitals?.hp ?? 0) < maxHp) {
      log(`  E has ${e.zone.vitals?.hp} HP (aborted earlier run): waiting for regeneration`);
      await waitFor(
        'E regenerates to full HP',
        M3_TIMEOUTS.regen,
        () => e.zone.vitals?.hp === e.zone.vitals?.maxHp,
        () => describeOwn(e),
      );
    }
    check(
      e.zone.vitals?.hp === maxHp,
      `E: vitals ${JSON.stringify(e.zone.vitals)}, expected hp = maxHp = ${maxHp}`,
    );
    const start = ownPosition(e);
    check(start, 'E: own player missing from the state');
    if (distance(start, M3_POINTS.spawn) > SPAWN_TOLERANCE_M + 1) {
      log(`  E stands at ${formatPoint(start)}, walking to the spawn first`);
      check(
        (await walkRoute(e, [M3_POINTS.spawn])) === 'arrived',
        'E died while walking to the spawn',
      );
    }

    // 2.-3. Meadow, kill a wolf that fights back (one retry after a death) -----------------
    log('2.-3. walk to the meadow, kill a grey wolf');
    let hunt = await huntWolf(e, log);
    if (hunt.kind === 'died') {
      log('  E died before the wolf did: respawn and retry once');
      retried = true;
      await waitFor(
        'E: own dead',
        M3_TIMEOUTS.settle,
        () => ownDead(e),
        () => describeOwn(e),
      );
      await respawnInTown(e, 'E (wolf retry)');
      hunt = await huntWolf(e, log);
    }
    check(hunt.kind === 'killed', 'E died twice before killing a wolf');
    const { wolfId } = hunt;
    const killedAt = Date.now();
    const knownMaxId = Math.max(e.self, wolfId, ...e.zone.mobs().map((m) => m.id));
    log(`  wolf #${wolfId} killed (last hit ${hunt.event.dmg}${hunt.event.crit ? ' crit' : ''})`);

    // 4. Corpse, removal, respawn of a new wolf --------------------------------------------
    log('4. corpse removed, a new wolf respawns');
    const corpseSeen = e.zone.mob(wolfId)?.dead === true;
    if (!corpseSeen) {
      await waitFor(
        `E: wolf #${wolfId} shows dead: true`,
        TIMEOUTS.visibility,
        () => e.zone.mob(wolfId)?.dead === true || e.zone.mob(wolfId) === undefined,
        () => describeMobs(e.zone),
      );
    }
    await waitFor(
      `E: corpse #${wolfId} removed within ${M3_TIMEOUTS.corpse} ms of the kill`,
      Math.max(0, killedAt + M3_TIMEOUTS.corpse - Date.now()),
      () => e.zone.mob(wolfId) === undefined,
      () => describeMobs(e.zone),
    );
    log(`  corpse removed after ${((Date.now() - killedAt) / 1000).toFixed(1)} s`);
    const respawned = await waitFor(
      `E: a new ${M3_CONTENT.wolf} or ${M3_CONTENT.wolfRare} (id > ${knownMaxId}) in view within ${M3_TIMEOUTS.respawn} ms of the kill`,
      Math.max(0, killedAt + M3_TIMEOUTS.respawn - Date.now()),
      () =>
        e.zone
          .mobs()
          .find(
            (m) =>
              (m.templateId === M3_CONTENT.wolf || m.templateId === M3_CONTENT.wolfRare) &&
              m.id > knownMaxId &&
              !m.dead,
          ),
      () => describeMobs(e.zone),
    );
    log(
      `  new ${respawned.templateId} #${respawned.id} at ${formatPoint(respawned)} after ${((Date.now() - killedAt) / 1000).toFixed(1)} s`,
    );

    // 5. Rocky slope: the mini-boss kills the character -----------------------------------
    log('5. walk to the rocky slope, die to the mini-boss');
    let killer = await dieToBoss(e, M3_ROUTES.meadowToSlope, log);
    if (killer !== M3_CONTENT.bossNameKey) {
      log(`  killed by ${killer ?? 'unknown'} on the way: respawn and retry once`);
      retried = true;
      await respawnInTown(e, 'E (boss retry)');
      killer = await dieToBoss(e, M3_ROUTES.spawnToSlope, log);
    }
    check(
      killer === M3_CONTENT.bossNameKey,
      `E: died.killerNameKey ${killer}, expected ${M3_CONTENT.bossNameKey}`,
    );
    const immobile = await requestMove(e, M3_POINTS.slopePath);
    check(
      immobile.rejected?.reason === 'immobile',
      `E: move_to while dead answered ${immobile.rejected ? `move_rejected ${immobile.rejected.reason}` : 'with a path'}, expected move_rejected immobile`,
    );
    check(
      immobile.rejected.i18nKey === MOVE_REJECT_REASONS.immobile.i18nKey,
      `E: move_rejected i18nKey ${immobile.rejected.i18nKey}, expected ${MOVE_REJECT_REASONS.immobile.i18nKey}`,
    );

    // 6. Respawn in town -------------------------------------------------------------------
    log('6. respawn in town');
    await respawnInTown(e, 'E');
    log(`  E at ${describeOwn(e)}`);

    // 7. Die again, leave dead, rejoin alive at the spawn ----------------------------------
    log('7. die again, leave while dead, rejoin alive at the spawn');
    const killer2 = await dieToBoss(e, M3_ROUTES.spawnToSlope, log);
    log(`  E died again (killer ${killer2 ?? 'unknown'})`);
    await e.zone.leave();
    e = track(await join(baseUrl, 'E (rejoin)', actor));
    await waitFor(
      'E (rejoin): alive at the spawn with full HP',
      M3_TIMEOUTS.settle,
      () => {
        const own = e.zone.player(e.self);
        const v = e.zone.vitals;
        return (
          own !== undefined &&
          !own.dead &&
          distance(own, M3_POINTS.spawn) <= SPAWN_TOLERANCE_M &&
          v !== undefined &&
          v.hp === v.maxHp &&
          // The wolf kill may have levelled E up (M4): maxHp never shrinks.
          v.maxHp >= maxHp
        );
      },
      () => describeOwn(e),
    );
    for (const zone of open) {
      check(
        zone.errors.length === 0,
        `${zone.label}: unexpected error messages ${JSON.stringify(zone.errors)}`,
      );
    }
    await e.zone.leave();

    const elapsed = Date.now() - started;
    const budget = retried ? M3_TIMEOUTS.budget * 1.5 : M3_TIMEOUTS.budget;
    log(`  m3 took ${(elapsed / 1000).toFixed(1)} s${retried ? ' (with a retry)' : ''}`);
    check(
      elapsed <= budget,
      `m3 took ${(elapsed / 1000).toFixed(1)} s, budget ${(budget / 1000).toFixed(0)} s`,
    );
  } finally {
    await Promise.all(open.map((zone) => zone.leaveQuietly()));
  }
}
