/**
 * M7 × M5 (docs/modules/loot.md "Odběry"): skills during a loot walk. Starting a cast
 * (`cast_time_s > 0`) halts the walk with a plain `movement.stopped`, so the approach must end
 * silently (no `loot.pickup_failed out_of_range` on the next tick); an instant skill keeps the walk
 * and the drop is picked up on arrival. "Given seed 42, the M5 test zone with a rabbit (rich drop
 * table) at (60, 50) and a test fighter at (45, 50) knowing one cast and one instant self skill,
 * when the fighter walks to a drop and uses a skill, then ...". Never the real game content.
 */
import { describe, expect, it } from 'vitest';
import type { Command, CommandResult, EmittedEvent, EntityId } from '../../core';
import {
  contextOf,
  createTestSimulation,
  createTestSkill,
  runTicks,
  testEffect,
} from '../../testing';
import { autoCommitInventory } from '../../testing/inventory';
import {
  eventsOf,
  FIGHTER,
  M5_MODULES,
  M5_ZONE_ID,
  m5Content,
  m5Mob,
  RICH_TABLE,
  spawnPlayer,
  type M5World,
} from '../../testing/inventory-fixture';
import { branchesModule } from '../branches';
import { effectsModule } from '../effects';
import { isMoving } from '../movement';
import { gmModule } from '../gm';
import { hazardsModule } from '../hazards';
import { marksModule } from '../marks';
import { castingOf, SKILLS_COMMANDS, skillsModule } from '../skills';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage } from '../vitals';
import { Loot, LOOT_COMMANDS, LootApproach } from './index';

const RABBIT = m5Mob('mob.test_rabbit', RICH_TABLE.id);
const RUNE = createTestSkill({
  id: 'skill.test_rune',
  target: 'self',
  castTimeS: 1,
  effects: [testEffect.heal(5)],
});
const SHOUT = createTestSkill({
  id: 'skill.test_shout',
  target: 'self',
  effects: [testEffect.buff([{ stat: 'patk', factor: 1.1 }], 5)],
});

/** The M5 world plus `effects` + `skills`; the fighter knows RUNE (cast) and SHOUT (instant). */
function skillLootWorld(): M5World {
  const base = m5Content({
    mobs: [RABBIT],
    spawns: [{ mob: RABBIT.id, count: 1, center: { x: 60, z: 50 }, radius: 0 }],
  });
  const fighter = base.classes[FIGHTER];
  if (!fighter) throw new Error('no fighter');
  const sim = createTestSimulation({
    modules: [
      ...M5_MODULES,
      effectsModule,
      gmModule,
      hazardsModule,
      marksModule,
      branchesModule,
      skillsModule,
    ],
    seed: 42,
    content: {
      ...base,
      skills: { [RUNE.id]: RUNE, [SHOUT.id]: SHOUT },
      classes: { ...base.classes, [FIGHTER]: { ...fighter, skills: [RUNE.id, SHOUT.id] } },
    },
  });
  const db = autoCommitInventory(sim);
  const log: EmittedEvent[] = [];
  sim.bus.onAny((event) => log.push(event));
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: M5_ZONE_ID } });
  sim.step();
  return { sim, db, log };
}

function run(world: M5World, command: Command): CommandResult {
  world.sim.enqueue(command);
  const outcome = world.sim.step().commands.find((c) => c.command === command);
  if (!outcome) throw new Error('not dispatched');
  return outcome.result;
}

const cmd = (type: string, actor: EntityId, payload: unknown): Command => ({
  type,
  actor,
  payload,
});

/** Kills the rabbit without a killer (no owner, anybody may pick up) and returns its drops. */
function dropRabbit(world: M5World): readonly EntityId[] {
  const rabbit = world.sim.world.query(Mob)[0];
  if (rabbit === undefined) throw new Error('no rabbit');
  applyDamage(contextOf(world.sim), rabbit, 10_000, null);
  return world.sim.world.query(Loot);
}

describe('skills during a loot walk (M7 × M5)', () => {
  it('starting a cast ends the walk silently (no out_of_range)', () => {
    const world = skillLootWorld();
    const a = spawnPlayer(world, 'char-a', { x: 45, z: 50, autoLoot: false });
    const [drop] = dropRabbit(world) as [EntityId];
    expect(run(world, cmd(LOOT_COMMANDS.pickup, a, { lootId: drop }))).toEqual({ ok: true });
    world.sim.step();
    expect(world.sim.world.has(a, LootApproach)).toBe(true);
    expect(run(world, cmd(SKILLS_COMMANDS.use, a, { skillId: RUNE.id }))).toEqual({ ok: true });
    expect(castingOf(world.sim.world, a)).toBeDefined();
    expect(world.sim.world.has(a, LootApproach)).toBe(false);
    expect(isMoving(world.sim.world, a)).toBe(false);
    runTicks(world.sim, 30);
    expect(eventsOf(world.log, 'skills.cast_ended').at(-1)).toMatchObject({
      entity: a,
      result: 'completed',
    });
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([]);
    expect(eventsOf(world.log, 'loot.claimed')).toEqual([]);
    expect(world.sim.world.exists(drop)).toBe(true);
  });

  it('an instant skill keeps the walk and the drop is picked up on arrival', () => {
    const world = skillLootWorld();
    const a = spawnPlayer(world, 'char-a', { x: 45, z: 50, autoLoot: false });
    const [drop] = dropRabbit(world) as [EntityId];
    expect(run(world, cmd(LOOT_COMMANDS.pickup, a, { lootId: drop }))).toEqual({ ok: true });
    world.sim.step();
    expect(run(world, cmd(SKILLS_COMMANDS.use, a, { skillId: SHOUT.id }))).toEqual({ ok: true });
    expect(world.sim.world.has(a, LootApproach)).toBe(true);
    runTicks(world.sim, 40);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([]);
    expect(eventsOf(world.log, 'loot.picked_up')).toMatchObject([{ entity: drop, by: a }]);
    expect(world.sim.world.exists(drop)).toBe(false);
  });
});
