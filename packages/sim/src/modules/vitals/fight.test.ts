/**
 * When a fight is over (docs/modules/vitals.md, „Konec boje“) with the real modules: "given a player and creatures on an open
 * meadow, when the last blow fell and this or that still goes on, then the character may (not) rest and run". `calmAfterS`
 * measures from the last blow to the first moment out of combat; the run lock must end with it (or after its own 4 s).
 */
import type { Mob as MobTemplate, Zone } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId, Simulation } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMob,
  createTestSimulation,
  createTestSkill,
  createTestZone,
  runTicks,
  testEffect,
} from '../../testing';
import { aiModule, Brain } from '../ai';
import { lampsModule } from '../lamps';
import { branchesModule } from '../branches';
import { combatModule, startAutoAttack, stopAutoAttack } from '../combat';
import { applyEffect, effectsModule } from '../effects';
import { LOCOMOTION_COMMANDS, locomotionModule, runStateOf } from '../locomotion';
import { movementModule } from '../movement';
import { partyModule } from '../party';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { progressionModule } from '../progression';
import { REST_COMMANDS, restModule } from '../rest';
import { gmModule } from '../gm';
import { hazardsModule } from '../hazards';
import { marksModule } from '../marks';
import { skillsModule, useSkill } from '../skills';
import { Position, spatialModule } from '../spatial';
import { spawnMobAt, spawnModule } from '../spawn';
import { applyDamage, Dead, Health, isFightOver, isInCombat, vitalsModule } from './index';

const MODULES = [
  spatialModule,
  presenceModule,
  movementModule,
  vitalsModule,
  combatModule,
  effectsModule,
  spawnModule,
  progressionModule,
  partyModule, // D1: progression asks it
  branchesModule,
  skillsModule,
  gmModule,
  hazardsModule,
  marksModule,
  lampsModule,
  aiModule,
  locomotionModule,
  restModule,
];
const ZONE_ID = 'zone.test_meadow';
const AT = { x: 100, z: 100 };
const MEND = createTestSkill({
  id: 'skill.test_mend',
  target: 'ally',
  rangeM: 10,
  effects: [testEffect.heal(10)],
});
const BOLT = createTestSkill({
  id: 'skill.test_bolt',
  castTimeS: 3,
  rangeM: 30,
  effects: [testEffect.damage(5)],
});
const DOE = createTestMob({
  id: 'mob.test_doe',
  stats: { hp: 1000, patk: 1 },
  ai: { type: 'passive', aggro_range: 0, leash_range: 12 },
});
const WOLF = createTestMob({
  id: 'mob.test_wolf',
  stats: { hp: 1000, patk: 1 },
  ai: { pack_call: { radius_m: 15 } },
});
const FOX = createTestMob({
  id: 'mob.test_fox',
  stats: { hp: 100, patk: 1 },
  ai: { type: 'passive', flee: { hp_pct: 0.5, distance_m: 12, speed_factor: 1 } },
});
const ELDER = createTestMob({ id: 'mob.test_elder', rank: 'rare', stats: { hp: 1000, patk: 1 } });
const MOBS: MobTemplate[] = [DOE, WOLF, FOX, ELDER];

function meadow(options: { fightOverS?: number | null } = {}) {
  const zone: Zone = createTestZone({ id: ZONE_ID, spawn: AT, size: { width: 200, depth: 200 } });
  const cls = createTestClass({
    id: 'class.test_fighter',
    zoneId: ZONE_ID,
    baseHp: 10_000,
    skills: [MEND.id, BOLT.id],
  });
  const base = createTestContent();
  const { fightOverS = 1.5 } = options;
  const sim = createTestSimulation({
    modules: MODULES,
    seed: 42,
    content: createTestContent({
      zones: { [ZONE_ID]: zone },
      classes: { [cls.id]: cls },
      mobs: Object.fromEntries(MOBS.map((mob) => [mob.id, mob])),
      skills: { [MEND.id]: MEND, [BOLT.id]: BOLT },
      balance: {
        ...base.balance,
        ai: { ...base.balance.ai, wander_radius_m: 0 },
        regen: {
          ...base.balance.regen,
          ...(fightOverS === null ? {} : { fight_over_s: fightOverS }),
        },
      },
    }),
  });
  const ctx = contextOf(sim);
  const player = (characterId = 'char-hero', dx = 0): EntityId => {
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId,
        name: 'Hrdina',
        classId: cls.id,
        zoneId: ZONE_ID,
        position: { x: AT.x + dx, z: AT.z, heading: 0 },
      },
    });
    sim.step();
    const entity = findPlayerEntity(sim.world, characterId) as EntityId;
    sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: entity, payload: { run: true } });
    sim.step();
    return entity;
  };
  const mob = ({ id }: MobTemplate, dx: number): EntityId =>
    spawnMobAt(ctx, { templateId: id, zoneId: ZONE_ID, x: AT.x + dx, z: AT.z }) as EntityId;
  const kill = (target: EntityId, by: EntityId) => applyDamage(ctx, target, 1_000_000, by);
  return { sim, ctx, player, mob, kill, hero: player() };
}

/** Seconds from now until `entity` is out of combat, and until its running lock ends (at most 12 s). */
function calmAfterS(sim: Simulation, entity: EntityId): { calm: number; run: number } {
  const from = sim.clock.nowMs;
  const found = { calm: Number.POSITIVE_INFINITY, run: Number.POSITIVE_INFINITY };
  for (let i = 0; i <= 120; i++) {
    const s = (sim.clock.nowMs - from) / 1000;
    if (!isInCombat(contextOf(sim), entity)) found.calm = Math.min(found.calm, s);
    const run = runStateOf(sim.world, sim.clock.nowMs, entity);
    if (run?.locked === false) found.run = Math.min(found.run, s);
    sim.step();
  }
  return found;
}

const EARLY = { calm: 1.5, run: 1.5 };
const FULL = { calm: 8, run: 4 };

describe('the end of a fight (fight_over_s)', () => {
  it('comes 1.5 s after the kill: rest, regeneration and running', () => {
    const { sim, ctx, mob, kill, hero } = meadow();
    applyDamage(ctx, hero, 500, null);
    kill(mob(DOE, 2), hero);
    runTicks(sim, 14);
    const hurt = sim.world.require(hero, Health).hp;
    sim.enqueue({ type: REST_COMMANDS.sit, actor: hero, payload: { sit: true } });
    expect(sim.step().commands[0]?.result).toEqual({ ok: true });
    expect(runStateOf(sim.world, sim.clock.nowMs, hero)).toMatchObject({
      locked: false,
      active: true,
    });
    sim.step();
    expect(sim.world.require(hero, Health).hp).toBeGreaterThan(hurt);
  });

  it('comes after a miss, too, and never sooner than the last blow allows', () => {
    const { sim, mob, kill, hero } = meadow();
    kill(mob(DOE, 2), hero);
    runTicks(sim, 10);
    kill(mob(DOE, 3), hero);
    expect(calmAfterS(sim, hero)).toEqual(EARLY);
  });

  it('keeps the full times without the field, and always for creatures', () => {
    const old = meadow({ fightOverS: null });
    old.kill(old.mob(DOE, 2), old.hero);
    expect(calmAfterS(old.sim, old.hero)).toEqual(FULL);

    const { sim, ctx, mob, hero } = meadow();
    const doe = mob(DOE, 60);
    applyDamage(ctx, doe, 5, hero);
    applyDamage(ctx, hero, 1_000_000, null);
    runTicks(sim, 79);
    expect(isInCombat(ctx, doe)).toBe(true);
    expect(isFightOver(ctx, doe)).toBe(false);
    expect(sim.world.require(doe, Health).hp).toBe(995);
    runTicks(sim, 1);
    expect(isInCombat(ctx, doe)).toBe(false);
  });

  it('two creatures: the death of one changes nothing, the death of the other ends it', () => {
    const { sim, ctx, mob, kill, hero } = meadow();
    const [first, second] = [mob(DOE, 2), mob(DOE, -2)];
    applyDamage(ctx, second, 5, hero);
    kill(first, hero);
    for (let i = 0; i < 60; i++) {
      sim.step();
      expect(isInCombat(ctx, hero)).toBe(true);
    }
    kill(second, hero);
    expect(calmAfterS(sim, hero)).toEqual(EARLY);
  });

  it('a mate called from afar is on its way: the fight goes on although it never struck', () => {
    const { sim, ctx, mob, kill, hero } = meadow();
    const mate = mob(WOLF, 14);
    kill(mob(WOLF, 2), hero);
    // Held back on its way, so that no blow of its own renews the fight.
    for (let i = 0; i < 30; i++) {
      sim.step();
      sim.world.add(mate, Position, { x: AT.x + 14, z: AT.z, heading: 0 });
    }
    expect(sim.world.require(mate, Brain)).toMatchObject({ state: 'engaged', enemy: hero });
    expect(isInCombat(ctx, hero)).toBe(true);
    expect(runStateOf(sim.world, sim.clock.nowMs, hero)?.locked).toBe(true);
  });

  it('a scared creature comes back: no rest while it runs', () => {
    const { sim, ctx, mob, hero } = meadow();
    const fox = mob(FOX, 2);
    applyDamage(ctx, fox, 60, hero);
    expect(sim.world.require(fox, Brain).state).toBe('fleeing');
    let fled = 0;
    while (sim.world.require(fox, Brain).state === 'fleeing' && fled++ < 100) {
      sim.step();
      expect(isInCombat(ctx, hero)).toBe(true);
    }
    expect(fled).toBeGreaterThan(20);
    expect(sim.world.require(fox, Brain)).toMatchObject({ state: 'engaged', enemy: hero });
  });

  it('kiting: a wounded creature on its way home keeps the full times, a healed or unhurt one does not', () => {
    const giveUp = (template: MobTemplate, damage: number) => {
      const { sim, ctx, mob, hero } = meadow();
      const it = mob(template, 2);
      startAutoAttack(ctx, it, hero);
      if (damage > 0) applyDamage(ctx, it, damage, hero);
      else applyDamage(ctx, hero, 1, it);
      stopAutoAttack(ctx, it, 'leash');
      // As `ai` leaves it after the leash: a strong one has healed at once.
      if (template.rank === 'rare') sim.world.add(it, Health, { hp: 1000, maxHp: 1000 });
      sim.world.add(it, Brain, {
        ...sim.world.require(it, Brain),
        state: 'returning',
        enemy: null,
        nextThinkMs: Number.POSITIVE_INFINITY,
      });
      return calmAfterS(sim, hero);
    };
    expect(giveUp(DOE, 5)).toEqual(FULL);
    expect(giveUp(DOE, 0)).toEqual(EARLY);
    expect(giveUp(ELDER, 5)).toEqual(EARLY);
  });

  it('standing apart from a wounded creature that fights a friend is no rest', () => {
    const { sim, ctx, player, mob, hero } = meadow();
    const friend = player('char-friend', 4);
    const doe = mob(DOE, 2);
    startAutoAttack(ctx, doe, friend);
    applyDamage(ctx, doe, 5, hero);
    startAutoAttack(ctx, doe, friend);
    expect(calmAfterS(sim, hero)).toEqual(FULL);
  });

  it('an own attack or cast on something alive goes on as a fight', () => {
    const { sim, ctx, mob, kill, hero } = meadow();
    const far = mob(DOE, 30);
    kill(mob(DOE, 2), hero);
    runTicks(sim, 14);
    expect(startAutoAttack(ctx, hero, far).ok).toBe(true);
    runTicks(sim, 3);
    expect(isInCombat(ctx, hero)).toBe(true);
    stopAutoAttack(ctx, hero, 'command');
    expect(isInCombat(ctx, hero)).toBe(false);
    expect(useSkill(ctx, hero, BOLT.id, { targetId: far })).toEqual({ ok: true });
    expect(isInCombat(ctx, hero)).toBe(true);
  });

  it('healing a friend is no fight and does not prolong one', () => {
    const { sim, ctx, player, mob, kill, hero } = meadow();
    const friend = player('char-friend', 3);
    applyDamage(ctx, friend, 100, null);
    expect(useSkill(ctx, hero, MEND.id, { targetId: friend })).toEqual({ ok: true });
    expect(isInCombat(ctx, hero)).toBe(false);
    kill(mob(DOE, 2), hero);
    runTicks(sim, 14);
    expect(useSkill(ctx, hero, MEND.id, { targetId: friend })).toEqual({ ok: true });
    sim.step();
    expect(isInCombat(ctx, hero)).toBe(false);
  });

  it('poison of a dead creature keeps the fight until the last tick, burning ground never does', () => {
    const { sim, ctx, mob, kill, hero } = meadow();
    const snake = mob(DOE, 2);
    applyEffect(ctx, hero, {
      skillId: 'skill.test_venom',
      index: 0,
      kind: 'dot',
      source: snake,
      durationMs: 6000,
      modifiers: [],
      root: false,
      perTick: 3,
      ticks: 3,
      intervalMs: 2000,
    });
    kill(snake, hero);
    const calm = calmAfterS(sim, hero).calm;
    expect(calm).toBeCloseTo(6 + 1.5, 1);

    kill(mob(DOE, 2), hero);
    runTicks(sim, 14);
    applyDamage(ctx, hero, 5, null, 'ember');
    sim.step();
    expect(isInCombat(ctx, hero)).toBe(false);
  });

  it('a wave that marches past an untouched character does not hold it', () => {
    const { sim, ctx, player, mob, kill, hero } = meadow();
    const friend = player('char-friend', 40);
    const raider = mob(DOE, 45);
    startAutoAttack(ctx, raider, friend);
    kill(mob(DOE, 2), hero);
    expect(calmAfterS(sim, hero)).toEqual(EARLY);
    expect(isInCombat(ctx, friend)).toBe(true);
    expect(sim.world.has(friend, Dead)).toBe(false);
  });
});
