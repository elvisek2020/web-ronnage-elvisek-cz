/**
 * Marks on the ground (docs/modules/marks.md) with every module of the game: one creature, which only casts when the test tells it
 * to, and players who stand where the test puts them. Who is hit, who is spared, when a creature may not lay one.
 */
import type { ContentBundle, Skill } from '@ronnage/content-schema';
import { insideMark } from '@ronnage/shared';
import { describe, expect, it, vi } from 'vitest';
import type { EmittedEvent, EntityId, Simulation } from '../../core';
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
import { startAutoAttack } from '../combat';
import { applyEffect } from '../effects';
import { burningOn, HAZARDS_COMMANDS, HazardPatch } from '../hazards';
import { runStateOf } from '../locomotion';
import { Immobile, teleport } from '../movement';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import { Position } from '../spatial';
import { cancelCast, castingOf, isSkillReady, useSkill } from '../skills';
import { Mob, removeMob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage, Dead, Health, isAlive, isInCombat } from '../vitals';
import { GroundMark, layMark } from './index';

const ZONE = 'zone.arena';
const MOB_AT = { x: 30, z: 30 };
const WARN_TICKS = 20;

const mark = (id: string, ground: NonNullable<Skill['ground']>, more = {}) =>
  createTestSkill({
    id: `skill.${id}`,
    castTimeS: 2,
    cooldownS: 8,
    rangeM: 6,
    ground,
    effects: [testEffect.damage(60)],
    ...more,
  });
const STOMP = mark('stomp', { shape: { kind: 'circle', r: 3 }, at: 'self' });
const BOULDER = mark('boulder', { shape: { kind: 'circle', r: 3 }, at: 'target' });
const SWEEP = mark('sweep', { shape: { kind: 'cone', r: 6, deg: 90 }, at: 'self' });
const SCORCH = mark('scorch', {
  shape: { kind: 'circle', r: 3 },
  at: 'self',
  leaves: { hazard: 'ember', s: 2 },
});
const TRAMPLE = mark('trample', STOMP.ground!, {
  effects: [{ ...testEffect.damage(20), on: 'target' }, testEffect.debuff([], 3, true)],
});
const SKILLS = [STOMP, BOULDER, SWEEP, SCORCH, TRAMPLE];

/** Every cell open but those of `closed` (metres from the creature); 60 × 60 m. */
const arena = (closed: (dx: number, dz: number) => string | null) =>
  createTestMap(
    'map.arena',
    Array.from({ length: 120 }, (_, row) =>
      Array.from(
        { length: 120 },
        (_, col) => closed((col + 0.5) / 2 - MOB_AT.x, (row + 0.5) / 2 - MOB_AT.z) ?? '.',
      ).join(''),
    ),
  );

interface Setup {
  map?: ReturnType<typeof createTestMap>;
  balance?: (balance: ContentBundle['balance']) => ContentBundle['balance'];
  mobs?: number;
}

function world({ map = arena(() => null), balance = (b) => b, mobs = 1 }: Setup = {}) {
  const template = createTestMob({
    id: 'mob.brute',
    stats: { hp: 5000, patk: 10 },
    ai: { type: 'passive', aggro_range: 0, leash_range: 50 },
    skills: [STOMP.id, BOULDER.id, SWEEP.id, SCORCH.id],
  });
  const cls = {
    ...createTestClass({ id: 'class.t', zoneId: ZONE, baseHp: 1000 }),
    skills: [STOMP.id, TRAMPLE.id],
  };
  const base = createTestContent();
  const content = createTestContent({
    maps: { [map.id]: map },
    zones: {
      [ZONE]: {
        ...createTestZone({ id: ZONE, spawn: { x: 5, z: 5 }, map }),
        spawns: [{ mob: template.id, count: mobs, center: MOB_AT, radius: 0 }],
      },
    },
    classes: { [cls.id]: cls },
    mobs: { [template.id]: template },
    skills: Object.fromEntries(SKILLS.map((skill) => [skill.id, skill])),
    balance: balance({
      ...base.balance,
      marks: TEST_MARK_RULES,
      hazards: { ...TEST_HAZARD_RULES },
      // It casts only when the test says so.
      skills: { ...base.balance.skills, mob_use_chance: 0 },
      ai: { ...base.balance.ai, wander_radius_m: 0 },
    }),
  });
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const events: EmittedEvent[] = [];
  sim.bus.onAny((event) => events.push(event));
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE } });
  runTicks(sim, 1);
  const ctx = contextOf(sim);
  const [mob, second] = sim.world.query(Mob) as [EntityId, EntityId];

  /** A player `dx`, `dz` from the creature who has already walked: no shelter of an arrival is left. */
  const join = (name: string, dx: number, dz: number): EntityId => {
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: name,
        name,
        classId: cls.id,
        zoneId: ZONE,
        position: { x: 5, z: 5, heading: 0 },
      },
    });
    runTicks(sim, 1);
    const entity = findPlayerEntity(sim.world, name) as EntityId;
    put(entity, dx, dz);
    runTicks(sim, 1);
    return entity;
  };
  const put = (entity: EntityId, dx: number, dz: number) =>
    sim.world.add(entity, Position, { x: MOB_AT.x + dx, z: MOB_AT.z + dz, heading: 0 });
  const cast = (skill: Skill, target: EntityId, caster = mob) =>
    useSkill(ctx, caster, skill.id, { targetId: target });
  const of = <K extends EmittedEvent['type']>(type: K) =>
    events.filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type);
  const hits = () => of('skills.hit').map(({ payload }) => payload);
  const lost = (entity: EntityId) => {
    const { hp, maxHp } = sim.world.require(entity, Health);
    return maxHp - hp;
  };
  return { sim, ctx, mob, second, join, put, cast, of, hits, lost, events };
}

const marksIn = (sim: Simulation) => sim.world.query(GroundMark);

describe('a mark', () => {
  it('lies still for the whole cast and hits once whoever stands inside at its end', () => {
    const w = world();
    const [near, far] = [w.join('near', 2, 0), w.join('far', 0, 5)];
    expect(w.cast(STOMP, near)).toEqual({ ok: true });
    const [id] = marksIn(w.sim);
    const placed = { ...w.sim.world.require(id!, Position) };
    expect(placed).toMatchObject(MOB_AT);
    // They change places: only the end counts.
    runTicks(w.sim, WARN_TICKS - 1);
    expect(w.sim.world.require(id!, Position)).toEqual(placed);
    expect(w.hits()).toEqual([]);
    w.put(near, 0, 4);
    w.put(far, 0, 2);
    runTicks(w.sim, 1);
    expect(w.hits()).toEqual([
      expect.objectContaining({ src: w.mob, dst: far, mark: true, miss: false, crit: false }),
    ]);
    expect([w.lost(near), w.lost(far)]).toEqual([0, w.hits()[0]!.dmg]);
    expect(marksIn(w.sim)).toEqual([]);
    expect(w.of('marks.ended').map(({ payload }) => payload)).toEqual([
      { mark: id, source: w.mob, skillId: STOMP.id, result: 'landed', hit: [far] },
    ]);
    expect(isSkillReady(w.sim.world, w.mob, STOMP.id, w.sim.clock.nowMs)).toBe(false);
    runTicks(w.sim, 30);
    expect(w.hits()).toHaveLength(1);
  });

  it('counts the position after the walk of the same tick', () => {
    const w = world();
    const a = w.join('a', 2.5, 0);
    w.cast(STOMP, a);
    runTicks(w.sim, WARN_TICKS - 2);
    // One step outwards takes it from 2.5 to 3.0 m: 0.3 m of grace make that outside.
    w.sim.enqueue({
      type: 'movement.move_to',
      actor: a,
      payload: { x: MOB_AT.x + 8, z: MOB_AT.z, seq: 1 },
    });
    runTicks(w.sim, 2);
    expect(w.sim.world.require(a, Position).x).toBeLessThan(MOB_AT.x + 4);
    expect(w.hits()).toEqual([]);
  });

  it('what only touches the edge does not hit', () => {
    const w = world();
    const inside = w.join('inside', 2.69, 0);
    const edge = w.join('edge', 0, 2.71);
    w.cast(STOMP, inside);
    runTicks(w.sim, WARN_TICKS);
    expect(w.hits().map(({ dst }) => dst)).toEqual([inside]);
    expect(w.lost(edge)).toBe(0);
  });

  it('lands without its first target: run away, dead or gone, somebody else stands in it', () => {
    for (const how of ['away', 'dead', 'gone'] as const) {
      const w = world();
      const [first, other] = [w.join('first', 2, 0), w.join('other', 0, 6)];
      w.cast(BOULDER, first);
      runTicks(w.sim, 5);
      if (how === 'away') w.put(first, 25, 0);
      if (how === 'dead') applyDamage(w.ctx, first, 5000, w.mob);
      if (how === 'gone') w.sim.world.destroyEntity(first);
      w.put(other, 2, 1);
      runTicks(w.sim, WARN_TICKS - 5);
      expect(w.of('skills.cast_ended').map(({ payload }) => payload.result)).toEqual(['completed']);
      expect(w.hits().map(({ dst }) => dst)).toEqual([other]);
    }
  });

  it('a cone looks where the target stood when the cast began', () => {
    const w = world();
    const east = w.join('east', 4, 0);
    const north = w.join('north', 0, -4);
    w.cast(SWEEP, east);
    runTicks(w.sim, 3);
    w.put(east, 0, 4);
    w.put(north, 4, 1);
    runTicks(w.sim, WARN_TICKS - 3);
    expect(w.hits().map(({ dst }) => dst)).toEqual([north]);
  });

  it('is a fight: clock, run lock, a killer', () => {
    const w = world();
    const [a, b] = [w.join('a', 2, 0), w.join('b', 0, 2)];
    applyDamage(w.ctx, b, 995, null);
    runTicks(w.sim, 90);
    applyDamage(w.ctx, b, w.sim.world.require(b, Health).hp - 5, null, 'ember');
    expect(isInCombat(w.ctx, a)).toBe(false);
    w.cast(STOMP, a);
    runTicks(w.sim, WARN_TICKS);
    expect(isInCombat(w.ctx, a)).toBe(true);
    expect(runStateOf(w.sim.world, w.sim.clock.nowMs, a)?.locked).toBe(true);
    expect(w.sim.world.require(b, Dead)).toMatchObject({ killer: w.mob });
    expect(w.hits().find(({ dst }) => dst === b)?.killed).toBe(true);
  });

  it('never misses and never crits, but draws three rolls for each target in the order of their ids', () => {
    const w = world({
      balance: (b) => ({
        ...b,
        skills: { ...b.skills, miss_chance: 1 },
        combat: { ...b.combat, crit_chance: 1, damage_variance: 0.5 },
      }),
    });
    const [a, b, c] = [w.join('a', 2, 0), w.join('b', 0, 2), w.join('c', 0, 9)];
    w.cast(STOMP, b);
    runTicks(w.sim, WARN_TICKS - 1);
    const drawn = vi.spyOn(w.sim.rng, 'next');
    let atBlow: number[] = [];
    w.sim.bus.on('skills.hit', () => atBlow.push(drawn.mock.calls.length));
    runTicks(w.sim, 1);
    expect(atBlow).toEqual([3, 6]);
    atBlow = [];
    expect(w.hits().map(({ dst, miss, crit }) => [dst, miss, crit])).toEqual([
      [a, false, false],
      [b, false, false],
    ]);
    const rolls = drawn.mock.results.map(({ value }) => value as number);
    const [first, second] = w.hits().map(({ dmg }) => dmg);
    expect(first! > second!).toBe(rolls[2]! > rolls[5]!);
    expect(w.lost(c)).toBe(0);
  });

  it('is gone with its caster: cancelled, killed, taken away', () => {
    for (const how of ['cancel', 'kill', 'remove'] as const) {
      const w = world();
      const a = w.join('a', 2, 0);
      w.cast(STOMP, a);
      runTicks(w.sim, 5);
      if (how === 'cancel') cancelCast(w.ctx, w.mob, 'moved');
      if (how === 'kill') applyDamage(w.ctx, w.mob, 9999, a);
      if (how === 'remove') removeMob(w.ctx, w.mob);
      expect(marksIn(w.sim)).toEqual([]);
      expect(w.of('marks.ended').map(({ payload }) => payload.result)).toEqual(['cancelled']);
      runTicks(w.sim, WARN_TICKS);
      expect(w.hits()).toEqual([]);
    }
  });

  it('the same seed gives the same fight', () => {
    const run = () => {
      const w = world({ mobs: 2 });
      const [a, b] = [w.join('a', 2, 0), w.join('b', 0, 2)];
      w.cast(SCORCH, a);
      runTicks(w.sim, 5);
      w.put(b, 9, 9);
      runTicks(w.sim, 60);
      return JSON.stringify(w.events);
    };
    expect(run()).toBe(run());
  });
});

describe('who is spared', () => {
  const root = (w: ReturnType<typeof world>, entity: EntityId, ms: number) =>
    applyEffect(w.ctx, entity, {
      skillId: 'skill.web',
      index: 0,
      kind: 'debuff',
      source: w.second,
      durationMs: ms,
      modifiers: [],
      root: true,
      perTick: 0,
      ticks: 0,
      intervalMs: 0,
    });

  it('whoever a web holds at the end, or held at any moment while the mark was filling', () => {
    // [web from tick, for ms]: before the mark, in the middle, over the end, in the very last tick.
    for (const [from, ms] of [
      [0, 100],
      [0, 1900],
      [10, 200],
      [18, 5000],
      [19, 5000],
    ] as const) {
      const w = world({ mobs: 2 });
      const [held, free] = [w.join('held', 2, 0), w.join('free', 0, 2)];
      if (from === 0) root(w, held, ms);
      w.cast(STOMP, free);
      if (from > 0) {
        runTicks(w.sim, from);
        root(w, held, ms);
      }
      runTicks(w.sim, WARN_TICKS - from);
      expect(w.sim.world.has(held, Immobile)).toBe(ms === 5000);
      expect(w.hits().map(({ dst }) => dst)).toEqual([free]);
    }
  });

  it('a web that was over before the mark began spares nobody', () => {
    const w = world({ mobs: 2 });
    const a = w.join('a', 2, 0);
    root(w, a, 300);
    runTicks(w.sim, 4);
    expect(w.sim.world.has(a, Immobile)).toBe(false);
    w.cast(STOMP, a);
    runTicks(w.sim, WARN_TICKS);
    expect(w.hits().map(({ dst }) => dst)).toEqual([a]);
  });

  it('whoever arrives while it fills, even when he walks on inside', () => {
    const w = world();
    const [a, late] = [w.join('a', 2, 0), w.join('late', 25, 0)];
    w.cast(STOMP, a);
    runTicks(w.sim, WARN_TICKS - 3);
    teleport(w.ctx, late, MOB_AT.x, MOB_AT.z + 1, 'travel');
    runTicks(w.sim, 1);
    w.put(late, 0, 2);
    runTicks(w.sim, 2);
    expect(w.hits().map(({ dst }) => dst)).toEqual([a]);
  });

  it('whoever walked in is hit, whoever lost the connection is not', () => {
    const w = world();
    const [a, away] = [w.join('a', 9, 0), w.join('away', 0, 2)];
    w.cast(BOULDER, away);
    w.sim.enqueue({
      type: HAZARDS_COMMANDS.shelter,
      actor: null,
      payload: { entity: away, away: true },
    });
    runTicks(w.sim, WARN_TICKS - 1);
    w.put(a, 1, 2);
    runTicks(w.sim, 1);
    expect(w.hits().map(({ dst }) => dst)).toEqual([a]);
  });

  it('whoever comes back into the fight is spared until he strikes: a lost connection is no way through every mark', () => {
    const w = world();
    const [a, idle] = [w.join('a', 0, 1.5), w.join('idle', 1.5, 0)];
    expect(startAutoAttack(w.ctx, a, w.mob)).toEqual({ ok: true });
    const shelter = (away: boolean) => {
      for (const entity of [a, idle]) {
        const payload = { entity, away };
        w.sim.enqueue({ type: HAZARDS_COMMANDS.shelter, actor: null, payload });
      }
    };
    const struck = () => w.hits().map(({ dst }) => dst);
    // He goes on striking while nobody is there: that is not his doing.
    shelter(true);
    runTicks(w.sim, 20);
    w.cast(STOMP, a);
    runTicks(w.sim, 5);
    shelter(false);
    runTicks(w.sim, WARN_TICKS - 5);
    expect(struck()).toEqual([]);
    // The next one he saw from its beginning, in the middle of his own blows. Who only stands there may still be loading.
    runTicks(w.sim, 80);
    expect(w.cast(STOMP, a)).toEqual({ ok: true });
    runTicks(w.sim, WARN_TICKS);
    expect(struck()).toEqual([a]);
  });

  it('creatures have no such mercy from the mark of a player, and never hurt each other', () => {
    const w = world({ mobs: 2 });
    const [a, friend] = [w.join('a', 1, 0), w.join('friend', 0, 1)];
    root(w, w.mob, 5000);
    expect(useSkill(w.ctx, a, TRAMPLE.id, { targetId: w.mob })).toEqual({ ok: true });
    runTicks(w.sim, WARN_TICKS);
    expect(w.hits().map(({ src, dst }) => [src, dst])).toEqual([
      [a, w.mob],
      [a, w.second],
    ]);
    expect(w.sim.world.has(w.second, Immobile)).toBe(true);
    expect(w.lost(friend)).toBe(0);
    runTicks(w.sim, 40);
    const before = w.hits().length;
    expect(w.cast(STOMP, a)).toEqual({ ok: true });
    runTicks(w.sim, WARN_TICKS);
    const byMob = w.hits().slice(before);
    expect(byMob.map(({ dst }) => dst)).toEqual([a, friend]);
  });
});

describe('a mark nobody could leave', () => {
  const closedYard = arena((dx, dz) =>
    Math.max(Math.abs(dx), Math.abs(dz)) > 2 && Math.max(Math.abs(dx), Math.abs(dz)) < 3
      ? '#'
      : null,
  );
  /** The same yard with a gate towards +x. */
  const gate = arena((dx, dz) => {
    const wall = Math.max(Math.abs(dx), Math.abs(dz));
    return wall > 2 && wall < 3 && !(dx > 0 && Math.abs(dz) < 0.6) ? '#' : null;
  });
  const refused = { ok: false, reason: 'no_way_out' };

  it('is not laid: nothing is spent, nothing is said', () => {
    const w = world({ map: closedYard });
    const a = w.join('a', 1.5, 0);
    const before = w.events.length;
    expect(w.cast(STOMP, a)).toEqual(refused);
    expect(w.events).toHaveLength(before);
    expect(castingOf(w.sim.world, w.mob)).toBeNull();
    expect(isSkillReady(w.sim.world, w.mob, STOMP.id, w.sim.clock.nowMs)).toBe(true);
    // With nobody inside, or only somebody it would spare, there is nothing to be fair about.
    w.put(a, 5, 0);
    expect(w.cast(STOMP, a)).toEqual({ ok: true });
  });

  it('is laid when a gate is near enough, not when the way there is too long or the warning too short', () => {
    const tryIt = (marks: Partial<typeof TEST_MARK_RULES>) => {
      const w = world({
        map: gate,
        balance: (b) => ({ ...b, marks: { ...TEST_MARK_RULES, ...marks } }),
      });
      return w.cast(STOMP, w.join('a', -1, 0));
    };
    // Almost 4 m through the gate, 4.5 m of time.
    expect(tryIt({})).toEqual({ ok: true });
    expect(tryIt({ max_way_out_m: 3 })).toEqual(refused);
    expect(tryIt({ network_ms: 500 })).toEqual(refused);
  });

  it('is not laid over somebody whom another mark still holds', () => {
    const w = world({ mobs: 2 });
    const a = w.join('a', 2, 0);
    expect(w.cast(STOMP, a)).toEqual({ ok: true });
    runTicks(w.sim, 10);
    expect(w.cast(STOMP, a, w.second)).toEqual(refused);
    w.put(a, 4, 0);
    // Out of the first one: the second one may come, its way out leads past the first.
    expect(w.cast(BOULDER, a, w.second)).toEqual({ ok: true });
    runTicks(w.sim, 10);
    expect(w.hits()).toEqual([]);
  });

  it('is not laid when the only way out leads through another mark, which may land on whoever crosses it', () => {
    const lay = (dx: number) => {
      const w = world({ map: gate, mobs: 2 });
      const a = w.join('a', 0.7, 0);
      layMark(w.ctx, {
        source: w.second,
        skillId: BOULDER.id,
        shape: { kind: 'circle', r: 1 },
        x: MOB_AT.x + dx,
        z: MOB_AT.z,
        heading: 0,
        warnMs: 700,
        leaves: undefined,
      });
      return w.cast(STOMP, a);
    };
    expect(lay(8)).toEqual({ ok: true });
    // In the gate, and there is room to stand behind it.
    expect(lay(2.5)).toEqual(refused);
  });

  it('is not laid where the only way out ends on ground that hurts', () => {
    const w = world({ map: arena((dx, dz) => (Math.hypot(dx, dz) > 2.4 ? '~' : null)) });
    const a = w.join('a', 1, 0);
    expect(w.cast(STOMP, a)).toEqual(refused);
  });

  it('counts only players who can act', () => {
    const w = world({ map: closedYard });
    const a = w.join('a', 1.5, 0);
    w.sim.enqueue({
      type: HAZARDS_COMMANDS.shelter,
      actor: null,
      payload: { entity: a, away: true },
    });
    runTicks(w.sim, 1);
    expect(w.cast(STOMP, a)).toEqual({ ok: true });
    runTicks(w.sim, WARN_TICKS);
    expect(w.hits()).toEqual([]);
  });

  it('a player may lay one anywhere; without `balance.marks` no creature can', () => {
    const w = world({ map: closedYard });
    const a = w.join('a', 1.5, 0);
    expect(useSkill(w.ctx, a, STOMP.id, { targetId: w.mob })).toEqual({ ok: true });
    const old = world({
      balance: (b) => {
        const { marks: _, ...rest } = b;
        return rest;
      },
    });
    expect(old.cast(STOMP, old.join('b', 2, 0))).toEqual(refused);
  });
});

describe('the patch a mark leaves behind', () => {
  it('burns like the ground of the map: at once, every interval, no fight, and is gone in time', () => {
    // Some ground of the zone burns by itself, so the way of every tick is looked at.
    const w = world({ map: arena((dx) => (dx > 28 ? '~' : null)) });
    const [a, out] = [w.join('a', 2, 0), w.join('out', 0, 2.1)];
    w.cast(SCORCH, a);
    runTicks(w.sim, WARN_TICKS - 1);
    // One step out in the very tick it lands: neither the blow nor the patch gets it.
    w.put(out, 0, 3.1);
    runTicks(w.sim, 1);
    expect(w.hits().map(({ dst }) => dst)).toEqual([a]);
    const burned = () => w.of('hazards.burned').map(({ payload }) => payload.entity);
    expect(burned()).toEqual([a]);
    const [patch] = w.sim.world.query(HazardPatch);
    expect(
      insideMark({ ...SCORCH.ground!, ...MOB_AT, heading: 0 }, MOB_AT.x + 2, MOB_AT.z, 0),
    ).toBe(true);
    expect(w.sim.world.require(patch!, HazardPatch)).toMatchObject({
      hazard: 'ember',
      source: w.mob,
      skillId: SCORCH.id,
    });
    expect(burningOn(w.sim.world, a)).toBe('ember');
    // Another one walks in: burning is no fight.
    const c = w.join('c', 0, 9);
    w.put(c, 0, 1);
    runTicks(w.sim, 1);
    expect(burned()).toContain(c);
    expect(isInCombat(w.ctx, c)).toBe(false);
    expect(burned()).not.toContain(out);
    runTicks(w.sim, 20);
    expect(w.sim.world.query(HazardPatch)).toEqual([]);
    expect(w.of('hazards.patch_ended').map(({ payload }) => payload.patch)).toEqual([patch]);
    const total = burned().length;
    // 2 s at one burn in 500 ms.
    expect(burned().filter((entity) => entity === a)).toHaveLength(4);
    runTicks(w.sim, 20);
    expect(burned()).toHaveLength(total);
    expect(burningOn(w.sim.world, a)).toBeNull();
  });

  it('stays when its creature dies and never hurts a creature', () => {
    const w = world({ mobs: 2 });
    const a = w.join('a', 2, 0);
    w.cast(SCORCH, a);
    runTicks(w.sim, WARN_TICKS);
    const hp = w.sim.world.require(w.second, Health).hp;
    applyDamage(w.ctx, w.mob, 9999, a);
    runTicks(w.sim, 10);
    expect(w.sim.world.query(HazardPatch)).toHaveLength(1);
    expect(w.sim.world.require(w.second, Health).hp).toBe(hp);
    expect(isAlive(w.sim.world, a)).toBe(true);
  });
});
