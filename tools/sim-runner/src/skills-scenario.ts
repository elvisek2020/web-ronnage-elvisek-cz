/**
 * sim-runner scenario `skills` (docs/milestones/M7.md §7.4): the `combat` scenario (every 2nd
 * walker fights the nearest mob) whose fighters are of the classes that have skills, in turn
 * (class id order), and additionally use their known skills (`skills.use`) whenever the snapshot
 * says one is ready: every `decisionIntervalMs` a fighter that is alive and not casting takes the
 * first known skill (class order) that is off cooldown and GCD (`isSkillReady`), affordable
 * (`Mana.mp >= mp_cost`) and applicable - self/ally skills on itself (a skill with a taunt only
 * when the target mob is within the taunt radius, a skill that only heals only when the fighter is
 * hurt), enemy skills on its auto-attack target (or the nearest living mob) within
 * `approachFromM`: M4.16, out of range the character walks there itself. While a fighter casts or
 * walks to use a skill, its decisions wait, so the scenario does not interrupt its own skills. Pure and deterministic (tick-based time, no PRNG draws of its own beyond the
 * combat scenario's).
 *
 * The M7 skill invariants (`mp_non_negative`, `cooldown_respected`, `effects_capped`,
 * `cast_not_moving`, M4.16 `skill_approach_valid`) run in every scenario (src/invariants.ts).
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  autoAttackTargetOf,
  castingOf,
  Dead,
  findPlayerEntity,
  Health,
  InZone,
  isSkillReady,
  knownSkillsOf,
  Mana,
  Mob,
  Position,
  skillApproachOf,
  SKILLS_COMMANDS,
  targetRefusal,
  type EntityId,
  type Simulation,
  type UseSkillPayload,
} from '@ronnage/sim';
import { createCombatScenario, isCombatFighter, nearestLivingMob } from './combat-scenario';
import { ScenarioError } from './nav';
import {
  pickScenarioZone,
  WALKER_DEFAULTS,
  type Scenario,
  type SkillStats,
  type WalkersOptions,
} from './scenario';

export const SKILLS_DEFAULTS = {
  /** A fighter considers a skill every this many ms (several times per GCD). */
  decisionIntervalMs: 300,
  /** Sequence numbers of skill uses start here (separate from the combat scenario's). */
  firstSeq: 2_000_000,
  /** Farthest target (m) of an enemy skill (`combat.max_target_distance_m` is 40). */
  approachFromM: 30,
} as const;

const bump = (record: Record<string, number>, key: string): void => {
  record[key] = (record[key] ?? 0) + 1;
};

const sortedEntries = (record: Readonly<Record<string, number>>): [string, number][] =>
  Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** Class ids (sorted) whose `skills` list is not empty; the fighters take them in turn. */
export function skillClasses(content: ContentBundle): string[] {
  return Object.keys(content.classes)
    .sort()
    .filter((id) => (content.classes[id]?.skills.length ?? 0) > 0);
}

interface SkillFighter {
  readonly characterId: string;
  readonly classId: string;
  nextTick: number;
  seq: number;
}

/** Casting, or on the way into the range of a skill. */
function isUsingSkill(world: Simulation['world'], entity: EntityId): boolean {
  return castingOf(world, entity) !== null || skillApproachOf(world, entity) !== null;
}

/**
 * The skill a fighter uses now and its payload, or null: the first known skill (class order) that
 * is ready, affordable and applicable to the fighter's target (see the file comment).
 */
export function pickSkill(
  sim: Simulation,
  entity: EntityId,
  zoneId: string,
  seq: number,
): UseSkillPayload | null {
  const { world, content, clock } = sim;
  if (world.has(entity, Dead) || isUsingSkill(world, entity)) return null;
  const own = world.get(entity, Position);
  if (!own) return null;
  const mp = world.get(entity, Mana)?.mp ?? 0;
  let target: { entity: EntityId; distance: number } | null = null;
  const attacked = autoAttackTargetOf(world, entity);
  if (
    attacked !== null &&
    world.exists(attacked) &&
    !world.has(attacked, Dead) &&
    world.has(attacked, Health) &&
    world.get(attacked, InZone)?.zoneId === zoneId
  ) {
    const p = world.get(attacked, Position);
    if (p) target = { entity: attacked, distance: Math.hypot(p.x - own.x, p.z - own.z) };
  }
  target ??= nearestLivingMob(world, zoneId, own.x, own.z);
  const health = world.get(entity, Health);
  const hurt = health !== undefined && health.hp < health.maxHp;
  for (const skillId of knownSkillsOf(sim, entity)) {
    const skill = content.skills[skillId];
    if (!skill || skill.mp_cost > mp) continue;
    if (!isSkillReady(world, entity, skillId, clock.nowMs)) continue;
    if (skill.target !== 'enemy') {
      const tauntRadius = Math.max(
        0,
        ...skill.effects.map((effect) => (effect.kind === 'taunt' ? effect.radius_m : 0)),
      );
      if (tauntRadius > 0 && (target === null || target.distance > tauntRadius)) continue;
      const onlyHeals = skill.effects.every((e) => e.kind === 'heal' || e.kind === 'hot');
      if (onlyHeals && !hurt) continue;
      return { skillId, seq };
    }
    if (target === null || !world.has(target.entity, Mob)) continue;
    if (target.distance > SKILLS_DEFAULTS.approachFromM) continue;
    // R2.2: too near for a run, not weak enough yet.
    if (targetRefusal(sim, entity, skill, target.entity) !== null) continue;
    return { skillId, targetId: target.entity, seq };
  }
  return null;
}

export function createSkillsScenario(options: WalkersOptions): Scenario {
  const { content } = options;
  const classes = skillClasses(content);
  if (classes.length === 0) throw new ScenarioError('no class has skills');
  const count = options.walkers ?? WALKER_DEFAULTS.walkers;
  const zoneId = pickScenarioZone(content);
  const classOf = (ordinal: number): string => classes[ordinal % classes.length] as string;

  const fighters: SkillFighter[] = [];
  for (let i = 0, ordinal = 0; i < count; i++) {
    if (!isCombatFighter(i)) continue;
    fighters.push({
      characterId: `walker-${i}`,
      classId: classOf(ordinal++),
      nextTick: 0,
      seq: SKILLS_DEFAULTS.firstSeq,
    });
  }
  const combat = createCombatScenario(options, {
    fighterClass: classOf,
    holdDecision: (sim, entity) => isUsingSkill(sim.world, entity),
  });

  const fighterEntities = new Set<EntityId>();
  const stats: SkillStats = {
    classes: {},
    issued: 0,
    accepted: 0,
    rejected: {},
    uses: {},
    mobUses: {},
    casts: { started: 0, completed: 0, interrupted: {} },
    approaches: { started: 0, used: 0, cancelled: 0, refused: 0 },
    hits: 0,
    misses: 0,
    heals: 0,
    taunts: 0,
    effects: { applied: 0, refreshed: 0, ticks: 0, removed: {} },
    learned: 0,
  };
  for (const fighter of fighters) bump(stats.classes, fighter.classId);

  const intervalTicks = (tickMs: number): number =>
    Math.max(1, Math.round(SKILLS_DEFAULTS.decisionIntervalMs / tickMs));

  return {
    name: 'skills',
    invariants: combat.invariants,

    beforeTick(sim, tick) {
      combat.beforeTick(sim, tick);
      if (tick < 2) return;
      const interval = intervalTicks(sim.tickMs);
      fighters.forEach((fighter, i) => {
        // Staggered start (fighter i first decides in tick 2 + i % interval), then every interval.
        if (fighter.nextTick === 0) fighter.nextTick = 2 + (i % interval);
        if (tick < fighter.nextTick) return;
        fighter.nextTick = tick + interval;
        const entity = findPlayerEntity(sim.world, fighter.characterId);
        if (entity === undefined) return;
        fighterEntities.add(entity);
        const payload = pickSkill(sim, entity, zoneId, (fighter.seq + 1) >>> 0);
        if (payload === null) return;
        fighter.seq = payload.seq ?? fighter.seq;
        sim.enqueue({ type: SKILLS_COMMANDS.use, actor: entity, payload });
      });
    },

    afterTick(sim, report) {
      combat.afterTick(sim, report);
      for (const { command, result } of report.commands) {
        if (command.type !== SKILLS_COMMANDS.use || command.actor === null) continue;
        if (!fighterEntities.has(command.actor)) continue;
        stats.issued++;
        if (result.ok) stats.accepted++;
        else bump(stats.rejected, result.reason);
      }
      for (const event of report.events) {
        switch (event.type) {
          case 'skills.used':
            bump(
              sim.world.has(event.payload.entity, Mob) ? stats.mobUses : stats.uses,
              event.payload.skillId,
            );
            break;
          case 'skills.cast_started':
            stats.casts.started++;
            break;
          case 'skills.cast_ended':
            if (event.payload.result === 'completed') stats.casts.completed++;
            else bump(stats.casts.interrupted, event.payload.reason ?? 'unknown');
            break;
          case 'skills.approach_started':
            stats.approaches.started++;
            break;
          case 'skills.approach_ended':
            stats.approaches[event.payload.end]++;
            break;
          case 'skills.hit':
            stats.hits++;
            if (event.payload.miss) stats.misses++;
            break;
          case 'skills.healed':
            stats.heals++;
            break;
          case 'skills.taunted':
            stats.taunts++;
            break;
          case 'skills.learned':
            stats.learned++;
            break;
          case 'effects.applied':
            if (event.payload.refreshed) stats.effects.refreshed++;
            else stats.effects.applied++;
            break;
          case 'effects.ticked':
            stats.effects.ticks++;
            break;
          case 'effects.removed':
            bump(stats.effects.removed, event.payload.reason);
            break;
          default:
            break;
        }
      }
    },

    summary: () => ({
      ...combat.summary(),
      scenario: 'skills',
      skills: structuredClone(stats),
    }),
  };
}

export type SkillVerdict =
  | { status: 'ok' | 'fail'; accepted: number; issued: number }
  | { status: 'skipped'; reason: string };

/**
 * The `skills` run fails when the fighters issued skill uses but the simulation accepted none
 * (e.g. a broken `skills.use`); skipped when nothing was issued (too few ticks or no fighters).
 */
export function evaluateSkills(stats: SkillStats): SkillVerdict {
  if (stats.issued === 0) return { status: 'skipped', reason: 'no skill uses were issued' };
  return {
    status: stats.accepted > 0 ? 'ok' : 'fail',
    accepted: stats.accepted,
    issued: stats.issued,
  };
}

/** One line of skill statistics for the CLI. */
export function formatSkillStats(stats: SkillStats): string {
  const part = (record: Readonly<Record<string, number>>): string =>
    sortedEntries(record)
      .map(([key, n]) => `${key} ${n}`)
      .join(', ');
  const paren = (record: Readonly<Record<string, number>>): string => {
    const text = part(record);
    return text.length === 0 ? '' : ` (${text})`;
  };
  const totalUses = Object.values(stats.uses).reduce((a, b) => a + b, 0);
  const totalMobUses = Object.values(stats.mobUses).reduce((a, b) => a + b, 0);
  const interrupted = Object.values(stats.casts.interrupted).reduce((a, b) => a + b, 0);
  return (
    `classes (${part(stats.classes)}): uses ${stats.issued} (accepted ${stats.accepted}` +
    `${paren(stats.rejected)}); executed ${totalUses}${paren(stats.uses)}, by mobs ${totalMobUses}` +
    `${paren(stats.mobUses)}; casts ${stats.casts.started} (completed ${stats.casts.completed}, ` +
    `interrupted ${interrupted}${paren(stats.casts.interrupted)}); walks ` +
    `${stats.approaches.started} (used ${stats.approaches.used}, cancelled ` +
    `${stats.approaches.cancelled}, refused ${stats.approaches.refused}); hits ${stats.hits} ` +
    `(misses ${stats.misses}), heals ${stats.heals}, taunts ${stats.taunts}; effects applied ` +
    `${stats.effects.applied} (refreshed ${stats.effects.refreshed}), ticks ${stats.effects.ticks}, ` +
    `removed ${Object.values(stats.effects.removed).reduce((a, b) => a + b, 0)}` +
    `${paren(stats.effects.removed)}; learned ${stats.learned}`
  );
}
