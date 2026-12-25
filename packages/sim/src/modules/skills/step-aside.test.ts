/**
 * R2.1 (docs/modules/skills.md, „Uhnout a bít dál“) with every module of the game: an own walk ends the auto-attack, but whoever
 * stepped out of a mark goes on attacking by himself.
 */
import { describe, expect, it } from 'vitest';
import type { EmittedEvent, EntityId, SimEvents } from '../../core';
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
import { AutoAttack, autoAttackTargetOf, COMBAT_COMMANDS } from '../combat';
import { GroundMark } from '../marks';
import { MOVEMENT_COMMANDS, planMove } from '../movement';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import { Position } from '../spatial';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage } from '../vitals';
import { castingOf, skillApproachOf, SKILLS_COMMANDS, StepAside, useSkill } from './index';

const ZONE = 'zone.arena';
const HOME = { x: 30, z: 30 };
const WARN_TICKS = 20;
const EAST = 16_384;

const mark = (
  id: `skill.${string}`,
  shape: { kind: 'circle'; r: number } | { kind: 'cone'; r: number; deg: number },
) =>
  createTestSkill({
    id,
    castTimeS: 2,
    cooldownS: 60,
    rangeM: 6,
    ground: { shape, at: 'self' },
    effects: [testEffect.damage(20)],
  });
const STOMP = mark('skill.stomp', { kind: 'circle', r: 3 });
const SWEEP = mark('skill.sweep', { kind: 'cone', r: 6, deg: 90 });
const BOLT = createTestSkill({
  id: 'skill.bolt',
  castTimeS: 3,
  rangeM: 18,
  effects: [testEffect.damage(5)],
});
const JAB = createTestSkill({ id: 'skill.jab', rangeM: 2, effects: [testEffect.damage(5)] });

/** A player who attacks the first of two creatures from the east, 1.5 m from it. */
function fight() {
  const map = createTestMap(
    'map.arena',
    Array.from({ length: 120 }, () => '.'.repeat(120)),
  );
  const template = createTestMob({
    id: 'mob.brute',
    stats: { hp: 50_000, patk: 1 },
    ai: { type: 'passive', aggro_range: 0, leash_range: 50 },
    skills: [STOMP.id, SWEEP.id],
  });
  const cls = {
    ...createTestClass({ id: 'class.t', zoneId: ZONE, baseHp: 5000 }),
    skills: [BOLT.id, JAB.id],
  };
  const base = createTestContent();
  const content = createTestContent({
    maps: { [map.id]: map },
    zones: {
      [ZONE]: {
        ...createTestZone({ id: ZONE, spawn: { x: 5, z: 5 }, map }),
        spawns: [
          { mob: template.id, count: 1, center: HOME, radius: 0 },
          { mob: template.id, count: 1, center: { x: 30, z: 45 }, radius: 0 },
        ],
      },
    },
    classes: { [cls.id]: cls },
    mobs: { [template.id]: template },
    skills: Object.fromEntries([STOMP, SWEEP, BOLT, JAB].map((skill) => [skill.id, skill])),
    balance: {
      ...base.balance,
      marks: TEST_MARK_RULES,
      hazards: { ...TEST_HAZARD_RULES },
      skills: { ...base.balance.skills, mob_use_chance: 0, approach_max_s: 15 },
      ai: { ...base.balance.ai, wander_radius_m: 0 },
    },
  });
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const events: EmittedEvent[] = [];
  sim.bus.onAny((event) => events.push(event));
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE } });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'hero',
      name: 'Zkouška',
      classId: cls.id,
      zoneId: ZONE,
      position: { x: HOME.x + 1.5, z: HOME.z, heading: 0 },
    },
  });
  runTicks(sim, 1);
  const { world } = sim;
  const hero = findPlayerEntity(world, 'hero') as EntityId;
  const [mob, other] = world.query(Mob) as [EntityId, EntityId];
  let seq = 0;
  const does = (type: string, payload: object) => {
    sim.enqueue({ type, actor: hero, payload });
  };
  const walkTo = (dx: number, dz: number) => {
    does(MOVEMENT_COMMANDS.moveTo, { x: HOME.x + dx, z: HOME.z + dz, seq: ++seq });
  };
  /** Holds a key for some ticks and lets it go. */
  const steer = (angle: number, ticks: number, letGo = true) => {
    seq += 1;
    for (let i = 0; i < ticks; i++) {
      does(MOVEMENT_COMMANDS.steer, { angle, seq });
      runTicks(sim, 1);
    }
    if (letGo) does(MOVEMENT_COMMANDS.steer, { angle: null, seq: ++seq });
    if (letGo) runTicks(sim, 1);
  };
  const attack = (target: EntityId) => {
    does(COMBAT_COMMANDS.attack, { entityId: target, seq: ++seq });
  };
  attack(mob);
  runTicks(sim, 3);
  expect(autoAttackTargetOf(world, hero)).toBe(mob);
  const lay = (skill = STOMP, caster = mob) => {
    expect(useSkill(contextOf(sim), caster, skill.id, { targetId: hero })).toEqual({ ok: true });
  };
  return {
    sim,
    ctx: contextOf(sim),
    hero,
    mob,
    other,
    events,
    does,
    walkTo,
    steer,
    attack,
    lay,
    run: (ticks: number) => runTicks(sim, ticks),
    target: () => autoAttackTargetOf(world, hero),
    seq: () => seq,
    waits: () => world.has(hero, StepAside),
    away: () => {
      const { x, z } = world.require(hero, Position);
      return Math.hypot(x - HOME.x, z - HOME.z);
    },
    isMarked: () => world.query(GroundMark).length > 0,
  };
}

describe('stepping out of a mark', () => {
  it.each(['keys', 'a click'])(
    'with %s: the attack goes on when the mark is over, not before',
    (how) => {
      const f = fight();
      f.lay();
      if (how === 'keys') f.steer(EAST, 4);
      else f.walkTo(3.4, 0);
      f.run(8);
      expect(f.away()).toBeGreaterThan(3);
      expect(f.away()).toBeLessThan(4);
      // The creature is out of reach from here: nobody walks back into the shape.
      expect(f.isMarked()).toBe(true);
      expect([f.target(), f.waits()]).toEqual([null, true]);
      const before = f.events.length;
      while (f.isMarked()) f.run(1);
      expect(f.target()).toBe(f.mob);
      expect(f.waits()).toBe(false);
      const later = f.events.slice(before);
      expect(later).toContainEqual({
        type: 'combat.auto_attack_started',
        payload: { entity: f.hero, target: f.mob },
      });
      expect(later.some(({ type }) => type === 'skills.hit')).toBe(false);
      // The way back goes under the newest number of the client, or it would not follow it.
      expect(f.sim.world.get(f.hero, AutoAttack)?.seq).toBe(f.seq());
      f.run(15);
      expect(
        f.events
          .slice(before)
          .some((e) => e.type === 'combat.attack_resolved' && e.payload.src === f.hero),
      ).toBe(true);
    },
  );

  it('beside a creature still in reach the attack goes on at once', () => {
    const f = fight();
    f.lay(SWEEP);
    // Out of the cone, 1.7 m from the creature.
    f.walkTo(0.2, 1.7);
    f.run(7);
    expect(f.isMarked()).toBe(true);
    expect(f.target()).toBe(f.mob);
  });

  it('waits while the key is held, and stands inside without attacking', () => {
    const f = fight();
    f.lay();
    f.steer(EAST, WARN_TICKS + 2, false);
    expect(f.isMarked()).toBe(false);
    expect(f.target()).toBe(null);
    const g = fight();
    g.lay();
    g.walkTo(2, 0);
    g.run(5);
    expect([g.isMarked(), g.target(), g.waits()]).toEqual([true, null, true]);
    g.run(WARN_TICKS);
    expect(g.target()).toBe(g.mob);
  });

  it('several steps are one step aside while the mark is there, afterwards a new one is a new wish', () => {
    const f = fight();
    f.lay();
    f.steer(EAST, 5);
    f.steer(0, 2);
    f.steer(EAST, 1);
    expect(f.waits()).toBe(true);
    while (f.isMarked()) f.run(1);
    expect(f.target()).toBe(f.mob);
    const g = fight();
    g.lay();
    g.run(8);
    g.steer(EAST, WARN_TICKS - 7, false);
    expect([g.isMarked(), g.waits()]).toEqual([false, true]);
    g.steer(0, 1);
    // Not too far away for it, 7 m from where he began.
    expect(g.away()).toBeLessThan(1.5 + TEST_MARK_RULES.max_way_out_m);
    expect([g.target(), g.waits()]).toEqual([null, false]);
  });

  it('a second mark on the way is waited for as well', () => {
    const f = fight();
    f.sim.world.add(f.other, Position, { x: HOME.x + 6, z: HOME.z, heading: 0 });
    f.lay();
    f.steer(EAST, 4);
    f.run(5);
    f.lay(STOMP, f.other);
    f.steer(0, 1);
    f.run(WARN_TICKS - 11);
    expect(f.sim.world.query(GroundMark)).toHaveLength(1);
    f.run(2);
    expect([f.target(), f.waits()]).toEqual([null, true]);
    while (f.isMarked()) f.run(1);
    expect(f.target()).toBe(f.mob);
  });

  it('an attack that ended for another reason is not taken up again', () => {
    const f = fight();
    f.lay();
    f.steer(EAST, 1, false);
    f.sim.world.remove(f.hero, StepAside);
    f.sim.bus.emit('combat.auto_attack_stopped', {
      entity: f.hero,
      target: f.mob,
      reason: 'target_lost',
    });
    expect(f.waits()).toBe(false);
  });

  it('whoever runs away is left alone', () => {
    const f = fight();
    f.lay();
    f.walkTo(1.5 + TEST_MARK_RULES.max_way_out_m + 0.5, 0);
    f.run(40);
    expect([f.target(), f.waits()]).toEqual([null, false]);
  });

  it('a walk that did not begin in a mark ends the attack as always', () => {
    const f = fight();
    f.walkTo(2, 0);
    f.run(10);
    expect([f.target(), f.waits()]).toEqual([null, false]);
  });

  it('remembers the attack a cast would have gone back to', () => {
    const g = fight();
    g.does(SKILLS_COMMANDS.use, { skillId: BOLT.id, targetId: g.mob });
    g.run(2);
    g.walkTo(4, 0);
    g.run(1);
    // No mark, no memory.
    expect([castingOf(g.sim.world, g.hero), g.waits()]).toEqual([null, false]);
    const f = fight();
    f.does(SKILLS_COMMANDS.use, { skillId: BOLT.id, targetId: f.mob });
    f.run(2);
    expect(castingOf(f.sim.world, f.hero)).not.toBe(null);
    f.lay();
    f.steer(EAST, 4);
    expect(castingOf(f.sim.world, f.hero)).toBe(null);
    while (f.isMarked()) f.run(1);
    expect(f.target()).toBe(f.mob);
  });

  it('skills on the way do not end it, a cast is finished first', () => {
    const f = fight();
    f.lay();
    f.steer(EAST, 4);
    f.does(SKILLS_COMMANDS.use, { skillId: BOLT.id, targetId: f.mob, seq: 70 });
    f.run(WARN_TICKS);
    expect(f.isMarked()).toBe(false);
    expect(castingOf(f.sim.world, f.hero)).not.toBe(null);
    expect(f.target()).toBe(null);
    f.run(20);
    expect(f.target()).toBe(f.mob);
    expect(f.sim.world.get(f.hero, AutoAttack)?.seq).toBe(70);
  });

  it('a skill that walks to the same creature keeps it, to another one drops it', () => {
    const f = fight();
    f.lay();
    f.steer(EAST, 4);
    f.does(SKILLS_COMMANDS.use, { skillId: JAB.id, targetId: f.mob, seq: 90 });
    f.run(1);
    expect([skillApproachOf(f.sim.world, f.hero)?.target, f.waits()]).toEqual([f.mob, true]);
    f.does(SKILLS_COMMANDS.use, { skillId: JAB.id, targetId: f.other, seq: 91 });
    f.run(1);
    expect(f.waits()).toBe(false);
  });

  it('a dead creature is not attacked, and nobody is left waiting', () => {
    const f = fight();
    f.lay();
    f.steer(EAST, 4);
    applyDamage(f.ctx, f.mob, 1_000_000, null);
    f.run(3);
    expect([f.target(), f.waits()]).toEqual([null, false]);
  });

  it('keys that fall silent are no wish to go on', () => {
    const f = fight();
    f.lay();
    f.steer(EAST, 4, false);
    f.run(WARN_TICKS + 10);
    expect([f.target(), f.waits()]).toEqual([null, false]);
  });

  type Fight = ReturnType<typeof fight>;
  const emit =
    <K extends keyof SimEvents>(type: K, payload: Omit<SimEvents[K], 'entity'>) =>
    ({ sim, hero }: Fight) => {
      sim.bus.emit(type, { entity: hero, ...payload } as SimEvents[K]);
    };
  const npcId = 'npc.somebody';
  const place = { x: 33, z: 30, heading: 0 };
  it.each<[string, (f: Fight) => void]>([
    ['stop', (f) => f.does(MOVEMENT_COMMANDS.stop, {})],
    ['no target', (f) => f.does(COMBAT_COMMANDS.target, { entityId: null })],
    ['another target', (f) => f.does(COMBAT_COMMANDS.target, { entityId: f.other })],
    ['sitting down', emit('rest.sit_changed', { sitting: true, reason: 'command' })],
    ['a waystone', emit('travel.started', { from: 'a', to: 'b', castMs: 1, endsAtMs: 1 })],
    ['a quest object', emit('quests.use_started', { objectId: 'a', castMs: 1, endsAtMs: 1 })],
    ['a talk', emit('npc.dialogue', { npcId, node: 'a', first: true })],
    ['a chest', emit('npc.chest_opened', { npcId, first: true })],
    ['a jump', emit('movement.teleported', { ...place, reason: 'travel' })],
    ['a jump of the staff', emit('gm.teleported', place)],
    ['a walk to somebody', (f) => planMove(f.ctx, f.hero, { x: 36, z: 30 }, { by: 'npc' })],
    ['death', (f) => applyDamage(f.ctx, f.hero, 1_000_000, f.mob)],
  ])('every other own intent forgets it: %s', (_name, act) => {
    const f = fight();
    f.lay();
    f.steer(EAST, 4);
    expect(f.waits()).toBe(true);
    act(f);
    f.run(1);
    expect(f.waits()).toBe(false);
    f.run(WARN_TICKS);
    expect(f.target()).toBe(null);
  });

  it('attacking another creature is just that', () => {
    const f = fight();
    f.lay();
    f.steer(EAST, 4);
    f.attack(f.other);
    f.run(WARN_TICKS);
    expect([f.target(), f.waits()]).toEqual([f.other, false]);
  });
});
