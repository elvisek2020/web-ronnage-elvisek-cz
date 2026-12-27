/**
 * V1 (ADR 0096, docs/milestones/V1.md §6): „Kam to udeří, tam je pak bezpečno.“ Crusts, floods and clods in the whole simulation, in the
 * invented dream of `testing/encounter-fixture.ts` (seed 42, ticks of 100 ms). The geometry alone: crusts.test.ts of @ronnage/shared; whether
 * the real dream is a good one: sim-runner dreams.test.ts.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EmittedEvent, EntityId, SimEvents } from '../../core';
import {
  contextOf,
  TEST_CRUST_RULES,
  TEST_DREAM_ID,
  TEST_DREAM_SKILLS,
  TEST_ENCOUNTER_QUEST_ID,
  TEST_GLOW,
  TEST_HARDENS,
  TEST_HAZARD_RULES,
  TEST_MARK_RULES,
  withTestDream,
  withTestEncounter,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { questWorld } from '../../testing/quest-world';
import { autoAttackTargetOf, COMBAT_COMMANDS } from '../combat';
import { HazardCrust, HazardPatch, HazardShelter } from '../hazards';
import { floodsAround, GroundMark, isFairMark, isOnIsland } from '../marks';
import { isMoving, MOVEMENT_COMMANDS } from '../movement';
import { Player, Private } from '../presence';
import { castingOf } from '../skills';
import { Position } from '../spatial';
import { applyDamage, Dead, Health } from '../vitals';
import { ENCOUNTERS_COMMANDS, encounterStateOf } from './index';

const FIRE = { x: 100, z: 60 };
const { fall, sweep, path, glow, glowLong } = TEST_DREAM_SKILLS;
const PRELUDE_TICKS = 10;
const GRACE = TEST_MARK_RULES.grace_m;

type Change = (content: ContentBundle) => ContentBundle;

function dreamWorld(change: Change = (content) => content) {
  const world = questWorld({
    change: (base) => {
      const { balance } = base;
      const calm: ContentBundle = {
        ...base,
        balance: {
          ...balance,
          marks: TEST_MARK_RULES,
          hazards: { ...TEST_HAZARD_RULES },
          combat: { ...balance.combat, miss_chance: 0, crit_chance: 0, damage_variance: 0 },
        },
      };
      const zone = WORLD_TEST_ZONE_ID;
      return change(withTestDream(withTestEncounter(calm, zone, FIRE), zone, FIRE));
    },
  });
  const { sim } = world;
  const ecs = sim.world;
  const events: EmittedEvent[] = [];
  sim.bus.onAny((event) => events.push(event));
  const of = <K extends keyof SimEvents>(type: K): SimEvents[K][] =>
    events.flatMap((e) => (e.type === type ? [e.payload as SimEvents[K]] : []));
  const enter = (name: string, at = { x: FIRE.x + 1, z: FIRE.z }) => {
    const entity = world.join(name, { at });
    ecs.remove(entity, HazardShelter);
    return entity;
  };
  const start = (actor: EntityId, staff = true) => {
    const payload = { id: TEST_DREAM_ID, ...(staff ? { staff } : {}) };
    const result = world.run(ENCOUNTERS_COMMANDS.start, actor, payload);
    return result.ok ? 'ok' : result.reason;
  };
  const setHp = (entity: EntityId, hp: number) =>
    ecs.add(entity, Health, { ...ecs.require(entity, Health), hp });
  const hero = enter('hero');
  const full = () => setHp(hero, ecs.require(hero, Health).maxHp);
  /** Steps until it holds, with a character nothing can beat. */
  const until = (holds: () => boolean, ticks = 400): void => {
    for (let i = 0; !holds(); i++) {
      if (i === ticks) throw new Error(`still not so after ${ticks} ticks: ${holds.toString()}`);
      if (!ecs.has(hero, Dead)) full();
      sim.step();
    }
  };
  const crusts = () =>
    ecs.query(HazardCrust).map((id) => {
      const { x, z } = ecs.require(id, Position);
      return { id, x, z, ...ecs.require(id, HazardCrust) };
    });
  const mobOf = () => encounterStateOf(sim, hero)!.mob;
  return {
    ...world,
    ...{ ecs, of, enter, start, setHp, full, until, crusts, hero, mobOf },
    ctx: contextOf(sim),
    /** What happened so far does not count. */
    forget: () => void events.splice(0),
    now: () => sim.clock.nowMs,
    steps: (ticks: number) => {
      for (let i = 0; i < ticks; i++) sim.step();
    },
    hpOf: (entity: EntityId) => ecs.require(entity, Health).hp,
    begin() {
      expect(start(hero)).toBe('ok');
      for (let i = 0; i < PRELUDE_TICKS; i++) sim.step();
      return mobOf();
    },
    /** Until this skill is being cast; its mark. */
    announced(skillId: string): EntityId {
      until(() => castingOf(ecs, mobOf())?.skillId !== skillId);
      until(() => castingOf(ecs, mobOf())?.skillId === skillId);
      return ecs.query(GroundMark)[0]!;
    },
    /** Until the mark that is there now has struck. */
    lands(): void {
      const before = of('marks.ended').length;
      until(() => of('marks.ended').length > before);
    },
    walk: (x: number, z: number, seq = 1) =>
      sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: hero, payload: { x, z, seq } }),
  };
}

const beside = (at: { x: number; z: number }, dx: number, dz = 0) => ({
  x: at.x + dx,
  z: at.z + dz,
});

describe('a fight that sleeps', () => {
  it('is not there for anybody but the staff, whatever the log says, and never for a bot', () => {
    const w = dreamWorld();
    w.restore(w.hero, {
      active: [{ questId: TEST_ENCOUNTER_QUEST_ID, period: '', stage: 0, counts: {}, points: {} }],
    });
    expect(w.start(w.hero, false)).toBe('unknown');
    const bot = w.enter('bot');
    w.ecs.add(bot, Player, { ...w.ecs.require(bot, Player), bot: true });
    expect([w.start(bot, false), w.start(bot)]).toEqual(['unknown', 'not_needed']);
    w.place(w.hero, beside(FIRE, 9));
    expect(w.start(w.hero)).toBe('too_far');
    w.place(w.hero, FIRE);
    expect(w.start(w.hero)).toBe('ok');
    expect(w.start(w.hero)).toBe('running');
  });
});

describe('every blow leaves one crust', () => {
  it('a circle in its middle, also when he has long left, private like its creature', () => {
    const w = dreamWorld();
    const mob = w.begin();
    w.place(w.hero, beside(FIRE, 6));
    const mark = w.announced(fall);
    const middle = w.ecs.require(mark, Position);
    expect(w.crusts()).toEqual([]);
    w.place(w.hero, beside(FIRE, -4));
    w.lands();
    expect(w.of('marks.ended').at(-1)).toMatchObject({ result: 'landed', hit: [] });
    const [crust, ...others] = w.crusts();
    expect(others).toEqual([]);
    expect(crust).toMatchObject({ x: middle.x, z: middle.z, r: TEST_HARDENS.r, source: mob });
    expect(crust).toMatchObject({ skillId: fall, untilMs: w.now() + TEST_HARDENS.s * 1000 });
    expect(w.ecs.get(crust!.id, Private)).toEqual(w.ecs.get(mob, Private));
  });

  it.each([sweep, path])(
    '%s where he stood when it began, and also the one that struck him',
    (skillId) => {
      const w = dreamWorld();
      const mob = w.begin();
      w.setHp(mob, 400);
      w.place(w.hero, beside(FIRE, 0, 3));
      w.announced(skillId);
      const feet = { ...w.ecs.require(w.hero, Position) };
      w.lands();
      expect(w.of('marks.ended').at(-1)).toMatchObject({ skillId, hit: [w.hero] });
      const crust = w.crusts().find((one) => one.skillId === skillId)!;
      expect(crust.x).toBeCloseTo(feet.x, 6);
      expect(crust.z).toBeCloseTo(feet.z, 6);
    },
  );

  it('struck again it breaks, of too many the oldest crumbles, and with its age it goes by itself', () => {
    // No floods, so nothing holds them.
    const w = dreamWorld((content) => {
      const dream = content.encounters![TEST_DREAM_ID]!;
      const phases = [{ ...dream.phases[1]!, moves: [{ skills: [fall], gap_s: 0 }] }];
      return {
        ...content,
        encounters: {
          ...content.encounters,
          [TEST_DREAM_ID]: {
            ...dream,
            phases: [{ ...phases[0]!, every_s: 2 }] as typeof dream.phases,
          },
        },
      };
    });
    w.begin();
    // The first one he did not choose.
    w.lands();
    for (const { id } of w.crusts()) w.ecs.destroyEntity(id);
    const strikeAt = (x: number, z: number) => {
      w.place(w.hero, { x, z });
      w.announced(fall);
      w.lands();
      return w.crusts().at(-1)!.id;
    };
    const first = strikeAt(FIRE.x + 8, FIRE.z);
    const again = strikeAt(FIRE.x + 8, FIRE.z + 2.4);
    expect(w.crusts().map(({ id }) => id)).toEqual([again]);
    expect(w.of('hazards.crust_ended')).toEqual([{ crust: first, result: 'cancelled' }]);
    const more = [strikeAt(FIRE.x + 8, FIRE.z - 1), strikeAt(FIRE.x - 8, FIRE.z)];
    expect(w.crusts().map(({ id }) => id)).toEqual([again, ...more]);
    const last = strikeAt(FIRE.x, FIRE.z - 8);
    expect(w.crusts().map(({ id }) => id)).toEqual([...more, last]);
    expect(w.of('hazards.crust_ended').at(-1)).toEqual({ crust: again, result: 'over' });
    w.until(() => !w.crusts().some(({ id }) => id === more[0]));
    expect(w.of('hazards.crust_ended').at(-1)).toMatchObject({ result: 'over' });
  });
});

describe('the glow', () => {
  /** A crust under his feet, then the flood is announced. */
  function withCrust(skillId: string) {
    const w = dreamWorld();
    const mob = w.begin();
    w.place(w.hero, beside(FIRE, 5));
    if (skillId === glowLong) w.setHp(mob, 400);
    w.announced(skillId === glow ? fall : path);
    w.lands();
    const crust = w.crusts().at(-1)!;
    w.announced(skillId);
    w.forget();
    return { w, mob, crust };
  }

  it('strikes and burns whoever stands on no crust, with its own number', () => {
    const { w } = withCrust(glow);
    w.place(w.hero, beside(FIRE, -7));
    w.lands();
    const { maxHp } = w.ecs.require(w.hero, Health);
    expect(w.of('marks.ended').at(-1)).toMatchObject({ skillId: glow, hit: [w.hero] });
    expect(w.of('skills.hit').at(-1)).toMatchObject({ dst: w.hero, dmg: Math.round(0.18 * maxHp) });
    w.full();
    const patch = w.ecs.query(HazardPatch)[0]!;
    expect(w.ecs.require(patch, HazardPatch)).toMatchObject({
      hazard: TEST_GLOW.hazard,
      untilMs: w.now() + TEST_GLOW.s * 1000,
    });
    w.steps(TEST_GLOW.s * 10);
    expect(w.ecs.query(HazardPatch)).toEqual([]);
    const burns = w.of('hazards.burned');
    const perBurn = Math.round(
      (TEST_GLOW.hp_pct_per_s * maxHp * TEST_HAZARD_RULES.interval_ms) / 1000,
    );
    expect(burns.length).toBe((TEST_GLOW.s * 1000) / TEST_HAZARD_RULES.interval_ms);
    for (const burn of burns) {
      expect(burn).toMatchObject({ entity: w.hero, private: true });
      expect(Math.abs(burn.amount + (burn.absorbed ?? 0) - perBurn)).toBeLessThanOrEqual(1);
    }
  });

  it('does nothing to whoever stands on one, the mercy at its edge is on his side; it melts and is gone with it', () => {
    const { w, crust } = withCrust(glow);
    // Another one would be worth nothing here.
    expect(w.crusts()).toHaveLength(1);
    w.place(w.hero, beside(crust, 0, TEST_HARDENS.r + GRACE - 0.01));
    w.lands();
    expect(w.of('marks.ended').at(-1)).toMatchObject({ skillId: glow, hit: [] });
    expect(w.crusts()[0]).toMatchObject({
      id: crust.id,
      carries: { sinceMs: w.now(), ms: TEST_GLOW.carries_s * 1000 },
      untilMs: w.now() + TEST_GLOW.carries_s * 1000,
    });
    expect(w.of('hazards.crust_changed').at(-1)).toEqual({ crust: crust.id });
    w.steps(TEST_GLOW.s * 10);
    expect(w.crusts()).toEqual([]);
    expect(w.ecs.query(HazardPatch)).toEqual([]);
    expect(w.of('hazards.crust_ended').at(-1)).toEqual({ crust: crust.id, result: 'over' });
    expect(w.of('hazards.burned')).toEqual([]);
  });

  it('holds a crust that would crumble before it is over: whoever runs there finds it', () => {
    const w = dreamWorld();
    w.begin();
    w.place(w.hero, beside(FIRE, 5));
    w.announced(fall);
    w.lands();
    const [crust] = w.crusts();
    // In the middle of the warning.
    const crumblesMs = w.now() + 6000;
    const { x: _x, z: _z, id, ...laid } = crust!;
    w.ecs.add(id, HazardCrust, { ...laid, crumblesMs, untilMs: crumblesMs });
    w.announced(glow);
    const glowEndsMs = w.now() + 3400 + TEST_GLOW.s * 1000;
    expect(w.now()).toBeLessThan(crumblesMs);
    expect(glowEndsMs).toBeGreaterThan(crumblesMs);
    expect(w.crusts()).toMatchObject([{ id, crumblesMs, untilMs: glowEndsMs }]);
    expect(w.of('hazards.crust_changed').at(-1)).toEqual({ crust: id });
    w.place(w.hero, beside(FIRE, -7));
    w.until(() => w.crusts().length === 0);
    expect(w.now()).toBe(glowEndsMs);
  });

  it('the long one outlasts it: who hops to a second one that touches is not burned once, who stays is', () => {
    const { w, crust } = withCrust(glowLong);
    const hop = w.crusts().find(({ id }) => id !== crust.id)!;
    expect(hop).toBeDefined();
    w.place(w.hero, crust);
    w.lands();
    expect(w.of('marks.ended').at(-1)).toMatchObject({ skillId: glowLong, hit: [] });
    const first = w.crusts().find(({ carries }) => carries)!;
    w.steps(TEST_GLOW.carries_s * 10 - 1);
    expect(w.of('hazards.burned')).toEqual([]);
    const second = w.crusts().find(({ id }) => id !== first.id)!;
    expect(second.carries).toBeUndefined();
    w.place(w.hero, second);
    w.steps(TEST_GLOW.carries_s * 10 + 1);
    expect(w.of('hazards.burned')).toEqual([]);
    expect(w.ecs.query(HazardPatch)).toEqual([]);

    const stays = withCrust(glowLong);
    stays.w.place(stays.w.hero, stays.crust);
    for (const { id } of stays.w.crusts()) if (id !== stays.crust.id) stays.w.ecs.destroyEntity(id);
    stays.w.lands();
    stays.w.steps(2 * TEST_GLOW.s * 10);
    expect(stays.w.of('hazards.burned')).toHaveLength(
      (TEST_GLOW.s * 1000) / TEST_HAZARD_RULES.interval_ms,
    );
  });

  it('melts by the clock once somebody has stood on it, also without him', () => {
    const { w, crust } = withCrust(glowLong);
    w.place(w.hero, crust);
    w.lands();
    const goneMs = w.now() + TEST_GLOW.carries_s * 1000;
    w.steps(2);
    w.place(w.hero, beside(FIRE, -11));
    w.until(() => !w.crusts().some(({ id }) => id === crust.id));
    expect(w.now()).toBe(goneMs);
  });
});

describe('a blow during the long glow', () => {
  /** Two crusts side by side, the long glow has just begun and he stands on the first, a step off its middle. */
  function inLongGlow() {
    const w = dreamWorld();
    const mob = w.begin();
    w.setHp(mob, 400);
    w.place(w.hero, beside(FIRE, 5));
    w.announced(path);
    w.lands();
    w.announced(glowLong);
    const [first, second, ...others] = w.crusts();
    for (const { id } of others) w.ecs.destroyEntity(id);
    w.ecs.add(first!.id, Position, { ...beside(FIRE, 6), heading: 0 });
    w.ecs.add(second!.id, Position, { ...beside(FIRE, 0.5), heading: 0 });
    w.place(w.hero, beside(FIRE, 6, 1));
    w.lands();
    // A blow under his feet now, it strikes in 1.8 s. A crust carries 2 s here, the glow lasts 4.
    const isFair = () => {
      const { x, z } = w.ecs.require(w.hero, Position);
      return isFairMark(w.ctx, mob, { shape: { kind: 'circle', r: 3 }, x, z, heading: 0 }, 1800);
    };
    const hop = () => w.place(w.hero, beside(FIRE, 0.5, 1));
    return { w, isFair, hop };
  }

  it('is not laid when every crust he could step on is gone before it lands: he hopped too early', () => {
    const { w, isFair, hop } = inLongGlow();
    expect(isFair()).toBe(true);
    w.steps(3);
    hop();
    w.steps(11);
    // Both lie there now, neither when it strikes.
    expect(w.crusts().map(({ untilMs }) => untilMs - w.now())).toEqual([600, 1000]);
    expect(isFair()).toBe(false);
  });

  it('is laid when he hopped late: the second one still carries him when it lands', () => {
    const { w, isFair, hop } = inLongGlow();
    w.steps(13);
    hop();
    w.steps(1);
    expect(w.crusts().map(({ untilMs }) => untilMs - w.now())).toEqual([600, 2000]);
    expect(isFair()).toBe(true);
    // In the very middle the blow would cover all of it as it is drawn: he sees no way, so it does not come either.
    w.place(w.hero, beside(FIRE, 0.5));
    expect(isFair()).toBe(false);
  });
});

describe('clods', () => {
  it('none where a crust is near, one where none is, two before the long glow, and they go with it', () => {
    const w = dreamWorld();
    const mob = w.begin();
    w.place(w.hero, beside(FIRE, 5));
    w.announced(fall);
    w.lands();
    // 6 m from the edge at most.
    w.place(w.hero, beside(FIRE, 5 - TEST_HARDENS.r - TEST_CRUST_RULES.clods.near_m + 0.1));
    w.announced(glow);
    expect(w.crusts().filter(({ clod }) => clod)).toEqual([]);
    w.lands();

    w.until(() => w.crusts().length === 0);
    w.place(w.hero, beside(FIRE, -5));
    w.until(() => castingOf(w.ecs, mob)?.skillId === fall);
    w.lands();
    w.place(w.hero, beside(FIRE, 7));
    w.announced(glow);
    const [clod, ...others] = w.crusts().filter((one) => one.clod);
    expect(others).toEqual([]);
    expect(clod).toMatchObject({ skillId: glow, source: mob });
    const own = w.ecs.require(w.hero, Position);
    const edgeM = Math.hypot(clod!.x - own.x, clod!.z - own.z) - TEST_CRUST_RULES.clods.r;
    expect(edgeM).toBeLessThanOrEqual(TEST_CRUST_RULES.clods.near_m);
    w.lands();
    w.until(() => w.ecs.query(HazardPatch).length === 0);
    expect(w.crusts().filter((one) => one.clod)).toEqual([]);

    w.setHp(mob, 400);
    w.announced(path);
    w.lands();
    for (const { id } of w.crusts()) w.ecs.destroyEntity(id);
    w.announced(glowLong);
    const two = w.crusts();
    expect(two.map((one) => one.clod)).toEqual([true, true]);
    const [a, b] = [two[0]!, two[1]!];
    expect(Math.hypot(a.x - b.x, a.z - b.z) - 2 * TEST_CRUST_RULES.clods.r).toBeLessThanOrEqual(
      TEST_CRUST_RULES.clods.hop_m + 1e-6,
    );
    for (const { x, z } of two) expect(Math.hypot(x - FIRE.x, z - FIRE.z)).toBeLessThanOrEqual(11);
  });

  it('a connection lost while it creeps in takes the flood and its clods away, crusts stay', () => {
    const w = dreamWorld();
    const mob = w.begin();
    w.place(w.hero, beside(FIRE, 7));
    w.announced(fall);
    w.lands();
    w.place(w.hero, beside(FIRE, -7));
    w.announced(glow);
    const crust = w.crusts().find(({ clod }) => !clod)!;
    expect(w.crusts()).toHaveLength(2);
    w.run(ENCOUNTERS_COMMANDS.away, null, { entity: w.hero, away: true });
    expect(w.crusts()).toEqual([{ ...crust, untilMs: crust.crumblesMs }]);
    expect(castingOf(w.ecs, mob)).toBeNull();
    w.run(ENCOUNTERS_COMMANDS.away, null, { entity: w.hero, away: false });
    w.steps(2);
    expect(encounterStateOf(w.sim, w.hero)?.mob).toBe(mob);
  });
});

describe('hands', () => {
  it('an attack waits on the crust until the glow has fallen, and a step from one to another does not end it', () => {
    const w = dreamWorld();
    const mob = w.begin();
    // The creature stands far away and does not come.
    const far = beside(FIRE, -11);
    const hold = () => w.ecs.add(mob, Position, { ...far, heading: 0 });
    w.setHp(mob, 400);
    w.place(w.hero, beside(FIRE, 6));
    w.announced(path);
    w.lands();
    const crust = w.crusts().at(-1)!;
    w.announced(glowLong);
    w.place(w.hero, crust);
    hold();
    w.sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: w.hero, payload: { entityId: mob } });
    const isBusy = () => w.ecs.query(GroundMark).length + w.ecs.query(HazardPatch).length > 0;
    for (let i = 0; i < 20; i++) {
      w.steps(1);
      hold();
      expect(isOnIsland(w.ctx, w.hero)).toBe(true);
    }
    expect(autoAttackTargetOf(w.ecs, w.hero)).toBe(mob);
    expect(floodsAround(w.ctx, w.hero)).toHaveLength(1);
    // From one to the other by an own step: the attack goes on there by itself.
    const other = w.crusts().find(({ id }) => id !== crust.id)!;
    w.walk(other.x, other.z);
    w.steps(1);
    expect(autoAttackTargetOf(w.ecs, w.hero)).toBeNull();
    for (let i = 0; i < 60 && isMoving(w.ecs, w.hero); i++) {
      w.full();
      hold();
      w.steps(1);
    }
    w.until(() => autoAttackTargetOf(w.ecs, w.hero) === mob, 60);
    const at = { ...w.ecs.require(w.hero, Position) };
    w.until(() => {
      hold();
      return !isBusy() || !isOnIsland(w.ctx, w.hero);
    }, 200);
    if (isBusy()) expect(w.crusts().every(({ id }) => id !== other.id)).toBe(true);
    else expect(w.ecs.require(w.hero, Position)).toMatchObject({ x: at.x, z: at.z });
    w.steps(5);
    expect(isMoving(w.ecs, w.hero)).toBe(true);
  });
});

describe('nothing of it is left and nobody else has a part in it', () => {
  it('a neighbour in the middle of it is neither struck, burned nor carried', () => {
    const w = dreamWorld();
    const other = w.enter('other', beside(FIRE, -3));
    w.begin();
    w.place(w.hero, beside(FIRE, 5));
    w.announced(fall);
    w.lands();
    const [crust] = w.crusts();
    w.place(w.hero, crust!);
    w.announced(glow);
    w.lands();
    // He may stand on it as well: that melts nothing twice and saves him from nothing, there is nothing for him.
    w.place(other, crust!);
    w.steps(10);
    expect(floodsAround(w.ctx, other)).toEqual([]);
    expect(isOnIsland(w.ctx, other)).toBe(false);
    expect(w.of('vitals.damaged').filter(({ entity }) => entity === other)).toEqual([]);
    expect(w.of('hazards.changed').filter(({ entity }) => entity === other)).toEqual([]);
  });

  it('two dreams at once: one burns to death, the other one goes on, on his crust and off it', () => {
    const w = dreamWorld();
    const other = w.enter('other', beside(FIRE, -1));
    // He is looked at first, and what is his goes in the middle of the tick.
    expect(w.hero).toBeLessThan(other);
    expect([w.start(w.hero), w.start(other)]).toEqual(['ok', 'ok']);
    const glows = () =>
      w.ecs.query(HazardPatch).filter((id) => w.ecs.require(id, HazardPatch).glow);
    const bothFull = () => {
      for (const one of [w.hero, other]) w.setHp(one, w.ecs.require(one, Health).maxHp);
    };
    for (let i = 0; glows().length < 2; i++) {
      if (i === 400) throw new Error('no glow');
      bothFull();
      w.steps(1);
    }
    const mob = encounterStateOf(w.sim, other)!.mob;
    const own = w.crusts().find(({ source }) => source === mob)!;
    w.place(other, own);
    w.place(w.hero, beside(FIRE, 9, 5));
    w.setHp(w.hero, 1);
    w.forget();
    while (!w.ecs.has(w.hero, Dead)) w.steps(1);
    expect(w.of('encounters.ended')).toMatchObject([{ entity: w.hero, result: 'died' }]);
    expect(w.crusts().every(({ source }) => source === mob)).toBe(true);
    expect(encounterStateOf(w.sim, other)?.mob).toBe(mob);
    expect(w.of('hazards.burned').filter(({ entity }) => entity === other)).toEqual([]);
    // And his own glow still burns him.
    w.place(other, beside(FIRE, -9, -5));
    w.steps(12);
    expect(w.of('hazards.burned').some(({ entity }) => entity === other)).toBe(true);
  });

  type W = ReturnType<typeof dreamWorld>;
  it.each<[string, (w: W, mob: EntityId) => void]>([
    ['won', (w, mob) => applyDamage(w.ctx, mob, 100_000, w.hero)],
    ['died', (w) => applyDamage(w.ctx, w.hero, 100_000, null)],
    ['left', (w) => w.place(w.hero, beside(FIRE, 25))],
    ['cancelled', (w) => void w.run(ENCOUNTERS_COMMANDS.cancel, null, { entity: w.hero })],
  ])('%s in the middle of the glow: crusts, clods and glow are gone at once', (result, finish) => {
    const w = dreamWorld();
    const mob = w.begin();
    w.place(w.hero, beside(FIRE, 7));
    w.announced(fall);
    w.lands();
    w.place(w.hero, beside(FIRE, -7));
    w.announced(glow);
    w.lands();
    w.steps(3);
    expect(w.crusts()).toHaveLength(2);
    finish(w, mob);
    w.steps(1);
    expect(w.of('encounters.ended').map((end) => end.result)).toEqual([result]);
    expect([w.crusts(), w.ecs.query(HazardPatch), w.ecs.query(GroundMark)]).toEqual([[], [], []]);
    expect(
      w
        .of('hazards.crust_ended')
        .slice(-2)
        .map((end) => end.result),
    ).toEqual(['cancelled', 'cancelled']);
    // And no attack is held back any more.
    expect(isOnIsland(w.ctx, w.hero)).toBe(false);
  });
});
