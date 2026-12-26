/**
 * R2.2 (docs/milestones/R2.md §11.2): creatures that belong together: a call to a whole band, people of a camp who keep to their
 * place, and the pause between two skills of one of them.
 */
import type { Mob as MobTemplate, Skill } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMob,
  createTestSimulation,
  createTestSkill,
  createTestZone,
  eventLog,
  runTicks,
  testEffect,
} from '../../testing';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import { castingOf, SkillCooldowns } from '../skills';
import { Position } from '../spatial';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage } from '../vitals';
import { Brain } from './index';

const ZONE = 'zone.camp';
const HOME = { x: 60, z: 60 };
/** Quick, and quick again: without a pause one would follow the other. */
const SPIT = createTestSkill({ id: 'skill.spit', rangeM: 20, effects: [testEffect.damage(1)] });
const CHANT = createTestSkill({
  id: 'skill.chant',
  rangeM: 20,
  castTimeS: 1,
  interruptible: true,
  effects: [testEffect.damage(1)],
});
const SLAM = createTestSkill({
  id: 'skill.slam',
  rangeM: 20,
  effects: [{ kind: 'interrupt', on: 'target', stagger_s: 1 }],
});

interface One {
  id: string;
  dx: number;
  ai?: Partial<MobTemplate['ai']>;
  skills?: Skill[];
}

function camp(people: One[], more: { wanderM?: number; useChance?: number } = {}) {
  const cls = {
    ...createTestClass({ id: 'class.t', zoneId: ZONE, baseHp: 100_000 }),
    skills: [SLAM.id],
  };
  const mobs = Object.fromEntries(
    people.map(({ id, ai, skills = [] }) => [
      id,
      createTestMob({
        id: id as MobTemplate['id'],
        stats: { hp: 100_000, patk: 1, move_speed: 4 },
        ai: { type: 'passive', aggro_range: 0, leash_range: 60, ...ai },
        skills: skills.map((skill) => skill.id),
      }),
    ]),
  );
  const base = createTestContent();
  const sim = createTestSimulation({
    modules: GAME_MODULES,
    content: createTestContent({
      zones: {
        [ZONE]: {
          ...createTestZone({ id: ZONE, spawn: { x: 5, z: 5 }, size: { width: 128, depth: 128 } }),
          spawns: people.map(({ id, dx }) => ({
            mob: id as MobTemplate['id'],
            count: 1,
            center: { x: HOME.x + dx, z: HOME.z },
            radius: 0,
          })),
        },
      },
      classes: { [cls.id]: cls },
      mobs,
      skills: Object.fromEntries([SPIT, CHANT, SLAM].map((skill) => [skill.id, skill])),
      balance: {
        ...base.balance,
        skills: { ...base.balance.skills, gcd_s: 0, mob_use_chance: more.useChance ?? 0 },
        ai: {
          ...base.balance.ai,
          wander_radius_m: more.wanderM ?? 0,
          wander_pause_s: { min: 0.1, max: 0.2 },
        },
      },
    }),
  });
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE } });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'hero',
      name: 'hero',
      classId: cls.id,
      zoneId: ZONE,
      position: { x: HOME.x, z: HOME.z + 2, heading: 0 },
    },
  });
  runTicks(sim, 1);
  return {
    sim,
    ctx: contextOf(sim),
    mobs: sim.world.query(Mob),
    hero: findPlayerEntity(sim.world, 'hero') as EntityId,
    state: (mob: EntityId) => sim.world.require(mob, Brain).state,
  };
}

describe('a call of a band', () => {
  const band = (name?: string, radiusM = 10): Partial<MobTemplate['ai']> => ({
    pack_call: { radius_m: radiusM, ...(name === undefined ? {} : { band: name }) },
  });

  it('calls everybody of the band within the radius, whatever the template', () => {
    const { sim, ctx, mobs, hero, state } = camp([
      { id: 'mob.stoker', dx: 0, ai: band('ash') },
      { id: 'mob.smoker', dx: 6, ai: band('ash') },
      { id: 'mob.stoker', dx: 9, ai: band('ash') },
      { id: 'mob.bellringer', dx: 14, ai: band('ash') },
      { id: 'mob.beetle', dx: 2 },
      { id: 'mob.wolf', dx: 3, ai: band() },
      { id: 'mob.thief', dx: 4, ai: band('thieves') },
    ]);
    applyDamage(ctx, mobs[0]!, 5, hero);
    runTicks(sim, 1);
    expect(mobs.map(state)).toEqual([
      ...['engaged', 'engaged', 'engaged'],
      ...['idle', 'idle', 'idle', 'idle'],
    ]);
  });

  it('without a band only the own template comes, as ever', () => {
    const { sim, ctx, mobs, hero, state } = camp([
      { id: 'mob.wolf', dx: 0, ai: band() },
      { id: 'mob.wolf', dx: 4, ai: band() },
      { id: 'mob.stoker', dx: 5, ai: band('ash') },
      { id: 'mob.fox', dx: 6, ai: band() },
    ]);
    applyDamage(ctx, mobs[0]!, 5, hero);
    runTicks(sim, 1);
    expect(mobs.map(state)).toEqual(['engaged', 'engaged', 'idle', 'idle']);
  });
});

describe('ai.wander_m', () => {
  /** The farthest (m) each one gets from its home in two minutes. */
  const strolls = (people: One[]) => {
    const { sim, mobs } = camp(people, { wanderM: 6 });
    const far = mobs.map(() => 0);
    for (let i = 0; i < 1200; i++) {
      runTicks(sim, 1);
      mobs.forEach((mob, k) => {
        const { x, z } = sim.world.require(mob, Position);
        const { homeX, homeZ } = sim.world.require(mob, Brain);
        far[k] = Math.max(far[k]!, Math.hypot(x - homeX, z - homeZ));
      });
    }
    return far;
  };

  it('keeps people at their fire; 0 = stands still; without it everybody strolls as before', () => {
    const [near, still, far] = strolls([
      { id: 'mob.near', dx: 0, ai: { wander_m: 1.5 } },
      { id: 'mob.still', dx: 20, ai: { wander_m: 0 } },
      { id: 'mob.far', dx: 40 },
    ]);
    expect(near).toBeGreaterThan(1);
    expect(near).toBeLessThanOrEqual(1.5);
    expect(still).toBe(0);
    expect(far).toBeGreaterThan(4);
    expect(far).toBeLessThanOrEqual(6);
  });
});

describe('ai.skill_gap_s', () => {
  /** When (ms) the creature began each of its skills in twenty seconds of a fight. */
  const begins = (ai: Partial<MobTemplate['ai']>, skills: Skill[]) => {
    const { sim, ctx, mobs, hero } = camp([{ id: 'mob.ringer', dx: 0, ai, skills }], {
      useChance: 1,
    });
    applyDamage(ctx, mobs[0]!, 5, hero);
    const times: { ms: number; skillId: string }[] = [];
    sim.bus.on('skills.used', ({ skillId }) => {
      const castMs = skillId === CHANT.id ? 1000 : 0;
      times.push({ ms: sim.clock.nowMs - castMs, skillId });
    });
    runTicks(sim, 200);
    return times;
  };

  it('counts from the end of a skill until the next one, whichever it is', () => {
    const rush = begins({}, [SPIT]);
    const calm = begins({ skill_gap_s: 6 }, [SPIT]);
    expect(rush.length).toBeGreaterThan(20);
    expect(calm.length).toBeGreaterThanOrEqual(3);
    calm.slice(1).forEach(({ ms }, i) => expect(ms - calm[i]!.ms).toBeGreaterThanOrEqual(6000));
    const chants = begins({ skill_gap_s: 6 }, [CHANT]);
    chants.slice(1).forEach(({ ms }, i) => {
      expect(ms - chants[i]!.ms).toBeGreaterThanOrEqual(7000);
      expect(ms - chants[i]!.ms).toBeLessThan(8000);
    });
  });

  it('a broken skill counts too', () => {
    const ai = { skill_gap_s: 6 };
    const { sim, ctx, mobs, hero } = camp([{ id: 'mob.ringer', dx: 0, ai, skills: [CHANT] }], {
      useChance: 1,
    });
    const [ringer] = mobs as [EntityId];
    applyDamage(ctx, ringer, 5, hero);
    while (!castingOf(sim.world, ringer)) runTicks(sim, 1);
    sim.enqueue({
      type: 'skills.use',
      actor: hero,
      payload: { skillId: SLAM.id, targetId: ringer },
    });
    const log = eventLog(runTicks(sim, 1));
    expect(log.some(({ type }) => type === 'skills.cast_ended')).toBe(true);
    const brokenMs = sim.clock.nowMs;
    // Nothing of its own holds it back.
    sim.world.remove(ringer, SkillCooldowns);
    while (!castingOf(sim.world, ringer)) runTicks(sim, 1);
    expect(sim.clock.nowMs - brokenMs).toBeGreaterThanOrEqual(5900);
    expect(sim.clock.nowMs - brokenMs).toBeLessThan(7000);
  });
});
