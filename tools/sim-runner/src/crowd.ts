/**
 * G1 (docs/modules/guests.md „Místo pro začátečníky“): how long somebody on the first levels looks for his next creature when many begin around
 * the spawn point at once. The people hunt like the ones of a first evening: the nearest creature of about their level that nobody fights
 * already, sword or spell, a rest when they are hurt. The bots of the server hunt by their rules (`content/bots.yaml`): never what stands near a
 * person, with a pause after every kill.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  AutoAttack,
  castingOf,
  COMBAT_COMMANDS,
  createRng,
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  Health,
  isInCombat,
  isMoving,
  isSitting,
  isSkillReady,
  isStrongMob,
  knownSkillsOf,
  Level,
  LOCOMOTION_COMMANDS,
  Mana,
  Mob,
  MOVEMENT_COMMANDS,
  Position,
  PRESENCE_COMMANDS,
  REST_COMMANDS,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  VITALS_COMMANDS,
  type EntityId,
  type Simulation,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import { starterInventory } from './loot-scenario';
import { pickScenarioZone } from './scenario';

export interface CrowdOptions {
  readonly content: ContentBundle;
  readonly people: number;
  readonly bots: number;
  readonly minutes: number;
  readonly seed: number;
  /** What somebody does after a kill (looks around, reads, picks up), seconds, no part of the wait. Default: nothing, he hunts like a machine. */
  readonly breath?: { readonly min: number; readonly max: number };
  /** The people come one after another in this time; 0 = all at once. */
  readonly arriveS?: number;
}

export interface CrowdReport {
  /** From an own kill (or from the entry) to the first own hit of the next creature he kills himself, without rests; people up to `level`, seconds. */
  readonly waits: number[];
  /** Kills of the people on those levels, and the minutes they spent there. */
  readonly kills: number;
  readonly minutes: number;
  /** Creatures somebody else finished under his hands. */
  readonly stolen: number;
  readonly deaths: number;
}

/** What counts as a beginner here: the land of the first two levels (`life.beginners.level`). */
const BEGINNER_LEVEL = 2;
const DECISION_TICKS = 5;
/** One sees creatures and who fights them about so far; farther it is a walk. */
const PULL_M = 25;
const REST_BELOW = 0.5;
const REST_UNTIL = 0.9;

interface Hunter {
  readonly id: string;
  readonly bot: boolean;
  readonly startTick: number;
  seq: number;
  target: EntityId | null;
  /** The first own hit of the target. */
  hitAtMs: number | null;
  freeAtMs: number;
  restedMs: number;
  /** Bots: not before. */
  pauseUntilMs: number;
}

const gap = (a: { x: number; z: number }, b: { x: number; z: number }): number =>
  Math.hypot(a.x - b.x, a.z - b.z);

export const median = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? NaN;
export const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

export function runCrowd(options: CrowdOptions): CrowdReport {
  const { content, people, bots, minutes, seed, arriveS = 0 } = options;
  const breath = options.breath ?? { min: 0, max: 0 };
  const zoneId = pickScenarioZone(content);
  const life = content.bots!.life;
  const rng = createRng(seed ^ 0x6057);
  const sim: Simulation = createTestSimulation({ modules: GAME_MODULES, seed, content });
  const { world, clock } = sim;
  const classIds = Object.keys(content.classes).sort();
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId } });
  sim.step();

  const hunters: Hunter[] = Array.from({ length: people + bots }, (_, i) => ({
    id: `hunter-${i}`,
    bot: i >= people,
    startTick: i >= people ? 0 : Math.floor(((i / people) * arriveS * 1000) / sim.tickMs),
    seq: 0,
    target: null,
    hitAtMs: null,
    freeAtMs: 0,
    restedMs: 0,
    pauseUntilMs: 0,
  }));
  const byEntity = new Map<EntityId, Hunter>();
  const report = { waits: [] as number[], kills: 0, minutes: 0, stolen: 0, deaths: 0 };
  const levelOf = (entity: EntityId): number => world.get(entity, Level)?.level ?? 1;
  const templateOf = (mob: EntityId) => content.mobs[world.require(mob, Mob).templateId]!;
  const isBeginner = (entity: EntityId): boolean => levelOf(entity) <= BEGINNER_LEVEL;

  const begin = (hunter: Hunter, index: number): void => {
    const classId = classIds[index % classIds.length]!;
    const inventory = starterInventory(content, classId, index);
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: hunter.id,
        name: `Lovec${index}`,
        classId,
        zoneId,
        position: null,
        ...(inventory && { inventory }),
        ...(hunter.bot && { bot: true }),
      },
    });
    hunter.freeAtMs = clock.nowMs;
  };

  /** Living ordinary creatures of about his level that nobody else fights. */
  const preyOf = (hunter: Hunter, entity: EntityId, mobs: readonly EntityId[]): EntityId | null => {
    const own = world.require(entity, Position);
    const level = levelOf(entity);
    const taken = new Set<EntityId>();
    for (const [other, { target }] of byEntity) {
      // He sees who is at it already, not who is only on the way.
      if (other === entity || target === null || !world.exists(target)) continue;
      const at = world.get(target, Position);
      const there = world.get(other, Position);
      if (at && there && gap(at, there) < 5) taken.add(target);
    }
    let best: EntityId | null = null;
    let nearest = Infinity;
    for (const mob of mobs) {
      const template = templateOf(mob);
      if (template.level > level + 1 || template.level < level - 3 || taken.has(mob)) continue;
      if (world.require(mob, Health).hp < world.require(mob, Health).maxHp) continue;
      const at = world.require(mob, Position);
      if (
        hunter.bot &&
        [...byEntity].some(
          ([person, { bot }]) =>
            !bot && gap(world.get(person, Position) ?? at, at) < life.yield.creature_m,
        )
      ) {
        continue;
      }
      const distance = gap(own, at);
      if (distance < nearest) [best, nearest] = [mob, distance];
    }
    return best;
  };

  const decide = (hunter: Hunter, entity: EntityId, mobs: readonly EntityId[]): void => {
    const send = (type: string, payload: unknown): void =>
      sim.enqueue({ type, actor: entity, payload });
    if (world.has(entity, Dead)) return send(VITALS_COMMANDS.respawn, {});
    if (castingOf(world, entity) || clock.nowMs < hunter.pauseUntilMs) return;
    const { hp, maxHp } = world.require(entity, Health);
    const fighting = world.get(entity, AutoAttack)?.target;
    if (fighting !== undefined && hunter.hitAtMs !== null) {
      const mp = world.get(entity, Mana)?.mp ?? 0;
      const skillId = knownSkillsOf(sim, entity).find((id) => {
        const skill = content.skills[id];
        return (
          skill?.target === 'enemy' &&
          skill.mp_cost <= mp &&
          skill.effects.some(({ kind }) => kind === 'damage') &&
          isSkillReady(world, entity, id, clock.nowMs)
        );
      });
      if (skillId) send(SKILLS_COMMANDS.use, { skillId, targetId: fighting, seq: ++hunter.seq });
      return;
    }
    // It took fright, or a step broke the attack.
    if (hunter.target !== null && hunter.hitAtMs !== null) {
      return send(COMBAT_COMMANDS.attack, { entityId: hunter.target, seq: ++hunter.seq });
    }
    if (isSitting(world, entity)) {
      hunter.restedMs += DECISION_TICKS * sim.tickMs;
      if (hp / maxHp >= REST_UNTIL) send(REST_COMMANDS.sit, { sit: false });
      return;
    }
    if (hp / maxHp < REST_BELOW && !isInCombat(sim, entity)) {
      return send(REST_COMMANDS.sit, { sit: true });
    }
    const next = preyOf(hunter, entity, mobs);
    if (next === null) return;
    const isSame = next === hunter.target;
    hunter.target = next;
    const at = world.require(next, Position);
    if (gap(world.require(entity, Position), at) > PULL_M) {
      if (!isSame || !isMoving(world, entity)) {
        send(MOVEMENT_COMMANDS.moveTo, { x: at.x, z: at.z, seq: ++hunter.seq });
      }
    } else if (!isSame || fighting !== next) {
      send(COMBAT_COMMANDS.attack, { entityId: next, seq: ++hunter.seq });
    }
  };

  sim.bus.on('vitals.damaged', ({ source, entity }) => {
    const hunter = source === null ? undefined : byEntity.get(source);
    if (hunter && hunter.target === entity) hunter.hitAtMs ??= clock.nowMs;
  });
  sim.bus.on('spawn.mob_killed', ({ entity: mob, killer }) => {
    for (const [entity, hunter] of byEntity) {
      if (hunter.target !== mob) continue;
      const counts = !hunter.bot && isBeginner(entity);
      if (entity === killer) {
        if (counts) {
          report.kills++;
          const from = hunter.freeAtMs + hunter.restedMs;
          report.waits.push(Math.max(0, (hunter.hitAtMs ?? clock.nowMs) - from) / 1000);
        }
        hunter.freeAtMs = clock.nowMs;
        hunter.restedMs = 0;
        const { min, max } = hunter.bot ? life.kill_pause_s : breath;
        const pauseMs = max > 0 ? (min + rng.next() * (max - min)) * 1000 : 0;
        hunter.pauseUntilMs = clock.nowMs + pauseMs;
        if (!hunter.bot) hunter.restedMs = pauseMs;
      } else if (counts && hunter.hitAtMs !== null) report.stolen++;
      hunter.target = null;
      hunter.hitAtMs = null;
    }
  });
  sim.bus.on('vitals.died', ({ entity }) => {
    if (byEntity.get(entity)?.bot === false) report.deaths++;
  });

  const ticks = Math.round((minutes * 60_000) / sim.tickMs);
  for (let tick = 0; tick < ticks; tick++) {
    hunters.forEach((hunter, i) => {
      if (hunter.startTick === tick) begin(hunter, i);
    });
    const isTime = tick % DECISION_TICKS === 0;
    const mobs = isTime
      ? world
          .query(Mob, Position, Health)
          .filter((mob) => !world.has(mob, Dead) && !isStrongMob(templateOf(mob)))
      : [];
    hunters.forEach((hunter) => {
      const entity = findPlayerEntity(world, hunter.id);
      if (entity === undefined) return;
      if (!byEntity.has(entity)) {
        byEntity.set(entity, hunter);
        sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: entity, payload: { run: true } });
      }
      if (!hunter.bot && isBeginner(entity)) report.minutes += sim.tickMs / 60_000;
      if (isTime) decide(hunter, entity, mobs);
    });
    sim.step();
  }
  return report;
}
