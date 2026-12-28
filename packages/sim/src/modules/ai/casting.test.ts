/**
 * R2.1 (docs/modules/ai.md „Tvor, který sesílá“): a creature that casts a mark, with every module of the game and the real decisions.
 * A cast stops the auto-attack, which used to mean „the enemy is lost, go home“.
 */
import type { Mob as MobTemplate } from '@ronnage/content-schema';
import { describe, expect, it, vi } from 'vitest';
import type { EmittedEvent, EntityId } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMap,
  createTestMob,
  createTestSimulation,
  createTestSkill,
  createTestZone,
  runTicks,
  TEST_HAZARD_RULES,
  TEST_MARK_RULES,
  testEffect,
} from '../../testing';
import { autoAttackTargetOf } from '../combat';
import { lightLamp } from '../lamps';
import { GroundMark } from '../marks';
import { isMoving, setImmobile } from '../movement';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import { castingOf, useSkill } from '../skills';
import { Position } from '../spatial';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage, Health } from '../vitals';
import { Brain } from './index';

const ZONE = 'zone.arena';
const HOME = { x: 30, z: 30 };
const STOMP = createTestSkill({
  id: 'skill.stomp',
  castTimeS: 2,
  cooldownS: 8,
  rangeM: 6,
  ground: { shape: { kind: 'circle', r: 3 }, at: 'self' },
  effects: [testEffect.damage(20)],
});
/** R2: a cast at somebody, no mark on the ground. */
const BELL = createTestSkill({
  id: 'skill.bell',
  castTimeS: 2,
  cooldownS: 8,
  rangeM: 8,
  effects: [testEffect.damage(20)],
});
const TAUNT = createTestSkill({
  id: 'skill.shout',
  target: 'self',
  effects: [{ kind: 'taunt', on: 'target', radius_m: 10, max_targets: 3 }],
});

/** P3: two lamps that quiet the stomp for two seconds. */
const LAMPS = {
  ...{ id: 'pair', name_key: 'lamp.pair.name', use_s: 1, use_radius_m: 3, burn_s: 2 },
  points: [HOME, HOME],
  quiets: { mob: 'mob.brute' as const, skill: STOMP.id },
};

function arena(
  setup: {
    ai?: Partial<MobTemplate['ai']>;
    yard?: boolean;
    chance?: number;
    skill?: typeof STOMP;
  } = {},
) {
  const wall = (cell: number) => Math.abs((cell + 0.5) / 2 - HOME.x);
  const map = createTestMap(
    'map.arena',
    Array.from({ length: 120 }, (_, row) =>
      Array.from({ length: 120 }, (_, col) => {
        const from = Math.max(wall(col), wall(row));
        return setup.yard === true && from > 2 && from < 3 ? '#' : '.';
      }).join(''),
    ),
  );
  const template = createTestMob({
    id: 'mob.brute',
    stats: { hp: 1000, patk: 10, move_speed: 4 },
    ai: { type: 'aggressive', aggro_range: 6, leash_range: 10, ...setup.ai },
    skills: [(setup.skill ?? STOMP).id],
  });
  const cls = {
    ...createTestClass({ id: 'class.t', zoneId: ZONE, baseHp: 2000 }),
    skills: [TAUNT.id],
  };
  const base = createTestContent();
  const sim = createTestSimulation({
    modules: GAME_MODULES,
    content: createTestContent({
      maps: { [map.id]: map },
      zones: {
        [ZONE]: {
          ...createTestZone({ id: ZONE, spawn: { x: 5, z: 5 }, map }),
          spawns: [{ mob: template.id, count: 1, center: HOME, radius: 0 }],
          lamps: [LAMPS],
        },
      },
      classes: { [cls.id]: cls },
      mobs: { [template.id]: template },
      skills: { [STOMP.id]: STOMP, [BELL.id]: BELL, [TAUNT.id]: TAUNT },
      balance: {
        ...base.balance,
        marks: TEST_MARK_RULES,
        hazards: { ...TEST_HAZARD_RULES },
        skills: { ...base.balance.skills, mob_use_chance: setup.chance ?? 1 },
        ai: { ...base.balance.ai, wander_radius_m: 0 },
      },
    }),
  });
  const events: EmittedEvent[] = [];
  sim.bus.onAny((event) => events.push(event));
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE } });
  runTicks(sim, 1);
  const mob = sim.world.query(Mob)[0] as EntityId;
  const put = (entity: EntityId, dx: number, dz: number) =>
    sim.world.add(entity, Position, { x: HOME.x + dx, z: HOME.z + dz, heading: 0 });
  const join = (name: string, dx: number, dz: number): EntityId => {
    const payload = { characterId: name, name, classId: cls.id, zoneId: ZONE };
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: { ...payload, position: { x: 5, z: 5, heading: 0 } },
    });
    runTicks(sim, 1);
    const entity = findPlayerEntity(sim.world, name) as EntityId;
    put(entity, dx, dz);
    runTicks(sim, 1);
    return entity;
  };
  const of = <K extends EmittedEvent['type']>(type: K) =>
    events
      .filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type)
      .map(({ payload }) => payload as Extract<EmittedEvent, { type: K }>['payload']);
  const until = (what: () => boolean, limit = 100) => {
    for (let i = 0; i < limit && !what(); i++) runTicks(sim, 1);
    expect(what()).toBe(true);
  };
  const casts = () => castingOf(sim.world, mob) !== null;
  const brain = () => sim.world.require(mob, Brain);
  return { sim, ctx: contextOf(sim), mob, put, join, of, until, casts, brain };
}

describe('ai: a creature that casts (R2.1)', () => {
  it('leaves a skill out while the lamps that quiet it burn, and strikes on (P3)', () => {
    const w = arena();
    for (const point of [0, 1]) lightLamp(w.ctx, ZONE, LAMPS.id, point);
    w.join('a', 2, 0);
    runTicks(w.sim, 17);
    expect(w.of('skills.cast_started')).toEqual([]);
    expect(w.of('combat.attack_resolved').length).toBeGreaterThan(0);
    // They burn out one tick later, and the next decision is the stomp.
    w.until(w.casts, 10);
  });

  it('waits for the end of its cast, then strikes on and casts again after the cooldown', () => {
    const w = arena();
    const a = w.join('a', 2, 0);
    w.until(w.casts);
    const drawn = vi.spyOn(w.sim.rng, 'next');
    for (let tick = 0; tick < 19; tick++) {
      expect(w.brain().state).toBe('engaged');
      expect(isMoving(w.sim.world, w.mob)).toBe(false);
      runTicks(w.sim, 1);
    }
    // Four thoughts passed; none of them rolled for another skill.
    expect(drawn).not.toHaveBeenCalled();
    expect(w.casts()).toBe(true);
    runTicks(w.sim, 1);
    expect(w.of('skills.hit').map(({ dst }) => dst)).toEqual([a]);
    expect(autoAttackTargetOf(w.sim.world, w.mob)).toBe(a);
    const blows = w.of('combat.attack_resolved').length;
    runTicks(w.sim, 60);
    expect(w.of('combat.attack_resolved').length).toBeGreaterThanOrEqual(blows + 4);
    expect(w.of('skills.cast_started')).toHaveLength(1);
    w.until(w.casts, 40);
    expect(w.of('skills.cast_started')).toHaveLength(2);
    expect(w.brain().state).toBe('engaged');
  });

  it('strikes plainly where nobody could leave the mark', () => {
    const w = arena({ yard: true });
    const a = w.join('a', 1, 0);
    runTicks(w.sim, 60);
    expect(w.of('skills.cast_started')).toEqual([]);
    expect(
      w.of('combat.attack_resolved').filter(({ src }) => src === w.mob).length,
    ).toBeGreaterThan(4);
    expect(w.sim.world.require(a, Health).hp).toBeLessThan(2000);
  });

  it('a taunt does not break the cast, the taunter is its enemy afterwards', () => {
    const w = arena();
    const [a, b] = [w.join('a', 2, 0), w.join('b', 0, 9)];
    w.until(w.casts);
    expect(useSkill(w.ctx, b, TAUNT.id)).toEqual({ ok: true });
    expect(w.casts()).toBe(true);
    expect(w.brain().enemy).toBe(b);
    runTicks(w.sim, 20);
    expect(w.of('skills.cast_ended').map(({ result }) => result)).toEqual(['completed']);
    expect(w.of('skills.hit').map(({ dst }) => dst)).toEqual([a]);
    expect(autoAttackTargetOf(w.sim.world, w.mob)).toBe(b);
  });

  it('does not run away in the middle of a cast, but right after it', () => {
    const w = arena({ ai: { flee: { hp_pct: 0.5, distance_m: 6, speed_factor: 1.5 } } });
    const a = w.join('a', 2, 0);
    w.until(w.casts);
    applyDamage(w.ctx, w.mob, 700, a);
    expect(w.casts()).toBe(true);
    runTicks(w.sim, 19);
    expect(w.brain().state).toBe('engaged');
    w.until(() => w.brain().state === 'fleeing', 12);
    expect(w.of('skills.hit')).toHaveLength(1);
  });

  it('goes home when its first enemy dies, not before the mark has landed', () => {
    const w = arena();
    const a = w.join('a', 2, 0);
    w.until(w.casts);
    applyDamage(w.ctx, a, 5000, w.mob);
    runTicks(w.sim, 15);
    expect([w.casts(), w.brain().state]).toEqual([true, 'engaged']);
    runTicks(w.sim, 12);
    expect(w.brain().state).not.toBe('engaged');
    expect(w.of('marks.ended').map(({ result }) => result)).toEqual(['landed']);
  });

  it('turns to the next of a group when the first one dies during the cast', () => {
    const w = arena();
    const [a, b] = [w.join('a', 2, 0), w.join('b', 0, 5)];
    w.until(w.casts);
    applyDamage(w.ctx, w.mob, 5, b);
    applyDamage(w.ctx, a, 5000, w.mob);
    // Back in the same moment: he is no enemy any more.
    w.sim.enqueue({ type: 'vitals.respawn', actor: a, payload: {} });
    runTicks(w.sim, 27);
    expect(w.brain()).toMatchObject({ state: 'engaged', enemy: b });
    expect(w.sim.world.require(w.mob, Health).hp).toBe(995);
  });

  it('the leash still holds: the cast is broken and its mark is gone', () => {
    for (const [strong, rooted] of [
      [false, false],
      [true, false],
      // It cannot set out for home, but the cast is over all the same.
      [true, true],
    ] as const) {
      const w = arena({ ai: strong ? { leash_reset: true } : {} });
      const a = w.join('a', 2, 0);
      w.until(w.casts);
      applyDamage(w.ctx, w.mob, 100, a);
      // Pushed out by hand; an ordinary one follows whoever hit it in the last four seconds.
      w.put(w.mob, 11, 0);
      if (rooted) setImmobile(w.sim.world, w.mob, true, 'effects');
      w.sim.world.add(w.mob, Brain, { ...w.brain(), provokedAtMs: Number.NEGATIVE_INFINITY });
      w.until(() => w.brain().state === 'returning', 6);
      expect(w.casts()).toBe(false);
      expect(w.sim.world.query(GroundMark)).toEqual([]);
      expect(w.of('marks.ended').map(({ result }) => result)).toEqual(['cancelled']);
      expect(w.sim.world.require(w.mob, Health).hp).toBe(strong ? 1000 : 900);
    }
  });

  it('follows a target that walks out of the range of its cast instead of going home to heal', () => {
    for (const strong of [false, true]) {
      const w = arena({ skill: BELL, ai: strong ? { leash_reset: true } : {} });
      const a = w.join('a', 2, 0);
      w.until(w.casts);
      applyDamage(w.ctx, w.mob, 700, a);
      w.put(a, 12, 0);
      runTicks(w.sim, 20);
      expect(w.of('skills.cast_ended').map(({ reason }) => reason)).toEqual(['out_of_range']);
      expect(autoAttackTargetOf(w.sim.world, w.mob)).toBe(a);
      runTicks(w.sim, 6);
      expect(w.brain()).toMatchObject({ state: 'engaged', enemy: a });
      expect(w.sim.world.require(w.mob, Health).hp).toBe(300);
    }
  });

  it('strikes at the taunter at once when the target of its cast falls', () => {
    const w = arena({ skill: BELL, ai: { leash_reset: true } });
    const [a, b] = [w.join('a', 2, 0), w.join('b', 0, 5)];
    w.until(w.casts);
    applyDamage(w.ctx, w.mob, 700, a);
    useSkill(w.ctx, b, TAUNT.id);
    applyDamage(w.ctx, a, 5000, w.mob);
    expect(w.of('skills.cast_ended').map(({ reason }) => reason)).toEqual(['target_lost']);
    runTicks(w.sim, 6);
    expect(w.brain()).toMatchObject({ state: 'engaged', enemy: b });
    expect(autoAttackTargetOf(w.sim.world, w.mob)).toBe(b);
    expect(w.sim.world.require(w.mob, Health).hp).toBe(300);
  });
});
