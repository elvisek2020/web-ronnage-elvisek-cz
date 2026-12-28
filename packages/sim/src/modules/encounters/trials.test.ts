/**
 * HN, PV1 (ADR 0103, docs/milestones/HN-PV1.md): skin, hush, ropes, marks out of the walls, counted draughts and the level of the caller in the whole
 * simulation, in the invented trial of `testing/encounter-fixture.ts` (seed 42, ticks of 100 ms). Whether the two real fights are good ones, sim-runner says.
 */
import type { ContentBundle, Encounter } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EmittedEvent, EntityId, SimEvents } from '../../core';
import {
  contextOf,
  TEST_HAZARD_RULES,
  TEST_MARK_RULES,
  TEST_ROPES,
  TEST_TRIAL_HP,
  TEST_TRIAL_ID,
  TEST_TRIAL_SKILLS,
  withTestTrial,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { questWorld } from '../../testing/quest-world';
import { TRADE_SKILLS } from '../../testing/trade-fixture';
import { AutoAttack, autoAttackTargetOf, COMBAT_COMMANDS } from '../combat';
import { isStaggered } from '../effects';
import { HazardShelter } from '../hazards';
import { INVENTORY_COMMANDS } from '../inventory';
import { GroundMark } from '../marks';
import { isMoving, MOVEMENT_COMMANDS } from '../movement';
import { QUESTS_COMMANDS, questUseStateOf } from '../quests';
import { castingOf, SKILLS_COMMANDS } from '../skills';
import { Position } from '../spatial';
import { mobLevelOf } from '../spawn';
import { applyDamage, Dead, Health, Shield, takenDamage } from '../vitals';
import { EncounterRun, ENCOUNTERS_COMMANDS, encounterStateOf } from './index';

const FIRE = { x: 100, z: 60 };
const { stomp, walls, wave, fall } = TEST_TRIAL_SKILLS;
const EAST = { x: FIRE.x + 6, z: FIRE.z };
const ROPE = { x: EAST.x, z: EAST.z + 4 };
const DRAUGHT = 'item.test_draught';

type Change = (content: ContentBundle) => ContentBundle;
const changed =
  (change: (encounter: Encounter) => Partial<Encounter>): Change =>
  (content) => {
    const encounter = content.encounters![TEST_TRIAL_ID]!;
    const encounters = {
      ...content.encounters,
      [TEST_TRIAL_ID]: { ...encounter, ...change(encounter) },
    };
    return { ...content, encounters };
  };

function trialWorld(change: Change = (content) => content, level = 1) {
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
          inventory: { ...balance.inventory, use_cooldown_s: 1 },
          skills: { ...balance.skills, approach_max_s: 15 },
        },
      };
      return change(withTestTrial(calm, WORLD_TEST_ZONE_ID, FIRE));
    },
  });
  const { sim } = world;
  const ecs = sim.world;
  const events: EmittedEvent[] = [];
  sim.bus.onAny((event) => events.push(event));
  const of = <K extends keyof SimEvents>(type: K): SimEvents[K][] =>
    events.flatMap((e) => (e.type === type ? [e.payload as SimEvents[K]] : []));
  const hero = world.join('hero', {
    at: { x: FIRE.x + 1, z: FIRE.z },
    level,
    inventory: {
      revision: 1,
      currency: 0,
      items: [{ slot: 'bag:0', instanceId: 'draught', itemId: DRAUGHT, qty: 9 }],
    },
  });
  ecs.remove(hero, HazardShelter);
  const setHp = (entity: EntityId, hp: number) =>
    ecs.add(entity, Health, { ...ecs.require(entity, Health), hp });
  const runAs = (entity: EntityId, type: string, payload: unknown) => {
    const result = world.run(type, entity, payload);
    return result.ok ? 'ok' : result.reason;
  };
  const run = (type: string, payload: unknown) => runAs(hero, type, payload);
  const steps = (ticks: number) => {
    for (let i = 0; i < ticks; i++) sim.step();
  };
  /** Steps until it holds, with a character nothing can beat. */
  const until = (holds: () => boolean, ticks = 400): void => {
    for (let i = 0; !holds(); i++) {
      if (i === ticks) throw new Error(`still not so after ${ticks} ticks: ${holds.toString()}`);
      if (!ecs.has(hero, Dead)) setHp(hero, ecs.require(hero, Health).maxHp);
      sim.step();
    }
  };
  const state = () => encounterStateOf(sim, hero)!;
  const news = () => of('encounters.told').map((one) => one.news);
  return {
    ...world,
    ...{ ecs, of, hero, setHp, run, runAs, steps, until, state, news },
    ctx: contextOf(sim),
    now: () => sim.clock.nowMs,
    hpOf: (entity: EntityId) => ecs.require(entity, Health).hp,
    place: (entity: EntityId, at: { x: number; z: number }) =>
      ecs.add(entity, Position, { ...ecs.require(entity, Position), ...at }),
    start: () => {
      const result = world.run(ENCOUNTERS_COMMANDS.start, hero, { id: TEST_TRIAL_ID, staff: true });
      return result.ok ? 'ok' : result.reason;
    },
    begin() {
      expect(this.start()).toBe('ok');
      steps(10);
      return state().mob;
    },
    walk: (x: number, z: number, seq = 1) => run(MOVEMENT_COMMANDS.moveTo, { x, z, seq }),
    steer: (angle: number | null, seq: number) => run(MOVEMENT_COMMANDS.steer, { angle, seq }),
    attack: (seq = 1) => run(COMBAT_COMMANDS.attack, { entityId: state().mob, seq }),
    pull: (objectId: string = TEST_ROPES.east, seq?: number) =>
      run(QUESTS_COMMANDS.use, { objectId, ...(seq === undefined ? {} : { seq }) }),
    /** Until it listens: the first tick of it. */
    listens() {
      until(() => state().hush !== undefined && state().hush!.fadeMs === 0);
    },
    /** Until the silence is over; what it brought. */
    ends() {
      until(() => state().hush === undefined);
      return news().at(-1);
    },
  };
}

/** Without a hush: only marks under him, ropes and walls. */
const noHush = changed(({ phases }) => ({
  phases: phases.map(({ special, ...phase }, i) => (i === 0 ? phase : { ...phase, special })),
}));
/** The same with a mark every six seconds. */
const stomps: Change = (content) =>
  changed(({ phases }) => ({ phases: phases.map((phase) => ({ ...phase, every_s: 6 })) }))(
    noHush(content),
  );
/** The second phase from the beginning. */
const wallsOnly = changed(({ phases }) => ({ phases: [phases[1]!] }));

describe('the level of the caller', () => {
  it.each([1, 2, 3])('gives the creature the numbers of level %i', (level) => {
    const w = trialWorld(undefined, level);
    const mob = w.begin();
    expect(w.ecs.require(mob, Health).maxHp).toBe(TEST_TRIAL_HP[level - 1]);
    expect(mobLevelOf(w.ecs, w.sim.content, mob)).toBe(level);
  });

  it('stays with the last row above it, and nobody below the first one may begin', () => {
    const w = trialWorld(undefined, 5);
    expect(w.ecs.require(w.begin(), Health).maxHp).toBe(TEST_TRIAL_HP[2]);
    const from2 = changed(({ levels }) => ({ levels: levels!.slice(1) }));
    expect(trialWorld(from2, 1).start()).toBe('too_low');
    expect(trialWorld(from2, 2).start()).toBe('ok');
  });
});

describe('the skin', () => {
  it('lets a part of every blow through, everything and more while it is open, and never nothing', () => {
    const w = trialWorld(noHush);
    const mob = w.begin();
    expect(w.state().openMs).toBe(0);
    expect([takenDamage(w.ctx, mob, 100), takenDamage(w.ctx, mob, 1)]).toEqual([50, 1]);
    w.ecs.add(mob, EncounterRun, {
      ...w.ecs.require(mob, EncounterRun),
      openUntilMs: w.now() + 1000,
    });
    expect(takenDamage(w.ctx, mob, 100)).toBe(120);
    w.steps(10);
    expect(takenDamage(w.ctx, mob, 100)).toBe(50);
    // Nobody else has one.
    expect(takenDamage(w.ctx, w.hero, 100)).toBe(100);
  });
});

describe('a hush', () => {
  it('stops what an earlier click began, holds the attack, and whoever was quiet opens the skin', () => {
    const w = trialWorld();
    const mob = w.begin();
    expect(w.attack(3)).toBe('ok');
    w.until(() => w.state().hush !== undefined);
    expect(w.state().hush).toEqual({ fadeMs: 1000, endMs: 3000 });
    // He strikes on while it fades; it strikes nobody.
    expect([autoAttackTargetOf(w.ecs, w.hero), autoAttackTargetOf(w.ecs, mob)]).toEqual([
      mob,
      null,
    ]);
    w.steps(5);
    expect(w.walk(FIRE.x + 8, FIRE.z + 6)).toBe('ok');
    w.steps(1);
    expect(isMoving(w.ecs, w.hero)).toBe(true);
    w.listens();
    w.steps(1);
    expect(isMoving(w.ecs, w.hero)).toBe(false);
    const hp = w.hpOf(mob);
    // A tap on the creature or on „Útok“ is no noise, and it does nothing yet.
    w.steps(5);
    expect(w.attack(5)).toBe('ok');
    w.steps(8);
    expect([w.hpOf(mob), isMoving(w.ecs, w.hero)]).toEqual([hp, false]);
    expect(w.ends()).toBe('quiet');
    expect(isStaggered(w.ecs, mob)).toBe(true);
    expect(w.state().openMs).toBe(5000);
    expect(w.of('skills.hit').some(({ skillId }) => skillId === wave)).toBe(false);
    // The attack goes on by itself.
    w.until(() => w.hpOf(mob) < hp, 40);
    expect(w.of('combat.auto_attack_stopped').filter((e) => e.entity === w.hero)).toHaveLength(1);
  });

  it('nothing hostile lies or lands while it listens', () => {
    const w = trialWorld();
    const mob = w.begin();
    for (let i = 0; i < 450; i++) {
      w.setHp(w.hero, w.ecs.require(w.hero, Health).maxHp);
      w.sim.step();
      if (!w.state().hush) continue;
      expect(w.ecs.query(GroundMark)).toEqual([]);
      expect(castingOf(w.ecs, mob)).toBeNull();
    }
    expect(w.news().filter((one) => one === 'fades').length).toBeGreaterThan(3);
  });

  it('forgives a click of the first moment and stops it, a later one counts and leads him away', () => {
    const w = trialWorld();
    w.begin();
    w.listens();
    w.steps(1);
    expect(w.walk(FIRE.x + 5, FIRE.z)).toBe('ok');
    expect(isMoving(w.ecs, w.hero)).toBe(false);
    w.steps(5);
    expect(w.state().hush!.loud).toBeUndefined();
    expect(w.walk(FIRE.x + 5, FIRE.z, 2)).toBe('ok');
    expect(w.state().hush!.loud).toBe('tap');
    expect(isMoving(w.ecs, w.hero)).toBe(true);
    const { maxHp } = w.ecs.require(w.hero, Health);
    expect(w.ends()).toBe('wave');
    expect(w.of('skills.hit').filter(({ skillId }) => skillId === wave)).toEqual([
      expect.objectContaining({ dst: w.hero, dmg: Math.round(maxHp * 0.25), miss: false }),
    ]);
    expect(w.state().openMs).toBe(0);
  });

  it('after a wave no move begins for a while, so that he can read why', () => {
    const w = trialWorld(
      changed(({ phases: [first, ...rest] }) => {
        const special = { ...first!.special!, hush: { ...first!.special!.hush!, rest_s: 2 } };
        return { phases: [{ ...first!, special }, ...rest] };
      }),
    );
    const mob = w.begin();
    const due = () =>
      w.ecs.add(mob, EncounterRun, { ...w.ecs.require(mob, EncounterRun), moveAtMs: w.now() });
    w.listens();
    w.steps(5);
    w.walk(FIRE.x + 5, FIRE.z);
    due();
    expect(w.ends()).toBe('wave');
    const at = w.now();
    w.until(() => castingOf(w.ecs, mob) !== null);
    expect(w.now() - at).toBeGreaterThanOrEqual(2000);
    // After a kept one he kneels, and begins as soon as he stands.
    w.until(() => castingOf(w.ecs, mob) === null);
    w.listens();
    due();
    expect(w.ends()).toBe('quiet');
    const then = w.now();
    w.until(() => castingOf(w.ecs, mob) !== null);
    expect(w.now() - then).toBeLessThan(2000);
  });

  it('hears a stick that is held, not one that is let go in the first moment', () => {
    for (const letsGo of [true, false]) {
      const w = trialWorld();
      w.begin();
      w.until(() => w.state().hush !== undefined);
      w.steps(7);
      expect(w.steer(0, 7)).toBe('ok');
      w.listens();
      // The heartbeat keeps the keys held.
      for (let i = 0; i < 3; i++) w.steer(0, 7);
      expect(w.state().hush!.loud).toBeUndefined();
      if (letsGo) w.steer(null, 8);
      else w.steer(0, 7);
      expect(w.state().hush!.loud).toBe(letsGo ? undefined : 'stick');
      expect(w.ends()).toBe(letsGo ? 'quiet' : 'wave');
    }
  });

  it('hears a new skill, not the end of a cast that began before, nor a draught', () => {
    const quiet = trialWorld();
    const mob = quiet.begin();
    const use = (w: typeof quiet, skillId: string) =>
      w.run(SKILLS_COMMANDS.use, { skillId, targetId: w.state().mob });
    quiet.until(() => quiet.state().hush !== undefined);
    quiet.steps(4);
    expect(use(quiet, TRADE_SKILLS.bolt.id)).toBe('ok');
    quiet.until(() => quiet.of('skills.used').some(({ entity }) => entity === quiet.hero));
    expect(quiet.state().hush!.fadeMs).toBe(0);
    quiet.setHp(quiet.hero, 5);
    expect(quiet.run(INVENTORY_COMMANDS.use, { instanceId: 'draught' })).toBe('ok');
    expect(quiet.ends()).toBe('quiet');
    expect(quiet.news()).toContain('drank');
    expect(quiet.ecs.exists(mob)).toBe(true);

    const loud = trialWorld();
    loud.begin();
    loud.listens();
    loud.steps(5);
    expect(use(loud, TRADE_SKILLS.jab.id)).toBe('ok');
    expect(loud.state().hush!.loud).toBe('skill');
  });

  it('a skill pressed from too far before it waits as well and comes afterwards by itself', () => {
    const w = trialWorld((content) => ({
      ...content,
      skills: { ...content.skills, [TRADE_SKILLS.jab.id]: { ...TRADE_SKILLS.jab, range_m: 2 } },
    }));
    const mob = w.begin();
    w.until(() => w.state().hush !== undefined);
    w.steps(8);
    w.place(w.hero, { x: FIRE.x + 11, z: FIRE.z });
    const isUsed = () => w.of('skills.used').some(({ entity }) => entity === w.hero);
    expect(w.run(SKILLS_COMMANDS.use, { skillId: TRADE_SKILLS.jab.id, targetId: mob })).toBe('ok');
    w.listens();
    w.steps(1);
    const at = w.ecs.require(w.hero, Position);
    w.steps(10);
    expect(w.ecs.require(w.hero, Position)).toEqual(at);
    expect(w.ends()).toBe('quiet');
    expect(isUsed()).toBe(false);
    w.until(isUsed, 60);
  });

  it('is gone with the connection, and nothing is waiting for him when he is back', () => {
    const w = trialWorld();
    const mob = w.begin();
    w.listens();
    w.sim.enqueue({
      type: ENCOUNTERS_COMMANDS.away,
      actor: null,
      payload: { entity: w.hero, away: true },
    });
    w.steps(20);
    expect(w.state().hush).toBeUndefined();
    w.sim.enqueue({
      type: ENCOUNTERS_COMMANDS.away,
      actor: null,
      payload: { entity: w.hero, away: false },
    });
    w.steps(2);
    expect(w.ecs.require(mob, EncounterRun).silence).toBeNull();
    expect(w.news().slice(w.news().indexOf('fades'))).toEqual(['fades']);
  });
});

describe('ropes', () => {
  /** At the east rope with the creature under its thing. */
  function atRope(change: Change = noHush) {
    const w = trialWorld(change);
    const mob = w.begin();
    w.place(w.hero, ROPE);
    w.place(mob, { x: EAST.x, z: EAST.z + 1.5 });
    return { w, mob };
  }

  it('he pulls by himself, plain blows do not matter, it falls and opens the skin', () => {
    const { w, mob } = atRope();
    expect(w.attack(4)).toBe('ok');
    // The number of the pull, whatever the attack had: another page counts from one again.
    expect(w.pull(TEST_ROPES.east, 2)).toBe('ok');
    expect(questUseStateOf(w.ecs, w.hero, w.now())).toMatchObject({
      ...{ objectId: TEST_ROPES.east, castMs: 800 },
    });
    // Struck in the middle of it.
    applyDamage(w.ctx, w.hero, 1, mob);
    w.steps(8);
    expect(w.news()).toEqual(['pulled']);
    expect(w.of('quests.use_ended')).toEqual([
      { entity: w.hero, objectId: TEST_ROPES.east, reason: 'done' },
    ]);
    expect(w.state().drops).toEqual([{ readyMs: 0 }, { readyMs: 10_000, fallMs: 500 }]);
    // His attack goes on without another click.
    expect(w.ecs.require(w.hero, AutoAttack)).toMatchObject({ target: mob, seq: 2 });
    w.steps(5);
    expect(w.news()).toEqual(['pulled', 'hit']);
    expect(w.state().openMs).toBe(5000);
    expect(isStaggered(w.ecs, mob)).toBe(true);
    // The blow comes with the skin open.
    expect(w.of('skills.hit')).toEqual([
      expect.objectContaining({ src: w.hero, dst: mob, skillId: fall, dmg: 60 }),
    ]);
    expect(w.state().drops).toEqual([{ readyMs: 0 }, { readyMs: 9500 }]);
    expect(w.pull()).toBe('still_down');
    w.steps(100);
    w.place(w.hero, ROPE);
    expect(w.pull()).toBe('ok');
  });

  it('misses whoever does not stand there, and says why nothing can be pulled', () => {
    const w = trialWorld(noHush);
    expect(w.pull()).toBe('not_needed');
    const mob = w.begin();
    expect([w.pull(), w.pull('no_such_rope')]).toEqual(['too_far', 'not_needed']);
    w.place(w.hero, ROPE);
    w.place(mob, { x: FIRE.x - 8, z: FIRE.z });
    expect(w.pull()).toBe('ok');
    w.steps(13);
    expect(w.news()).toEqual(['pulled', 'missed']);
    expect(w.state().openMs).toBe(0);
  });

  it('nobody walks by himself into a mark that still fills up: he strikes on once it is over', () => {
    const { w, mob } = atRope(stomps);
    w.attack(4);
    w.until(() => castingOf(w.ecs, mob)?.skillId === stomp);
    // Beside the mark, out of reach of the creature behind it.
    w.steps(4);
    const [mark] = w.ecs.query(GroundMark);
    w.place(w.hero, ROPE);
    w.ecs.add(mark!, Position, { ...w.ecs.require(mark!, Position), x: ROPE.x, z: ROPE.z - 3.5 });
    w.place(mob, { x: ROPE.x, z: ROPE.z - 7 });
    expect(w.pull(TEST_ROPES.east, 9)).toBe('ok');
    w.until(() => w.news().includes('pulled'));
    expect(w.ecs.exists(mark!)).toBe(true);
    while (w.ecs.exists(mark!)) {
      expect([isMoving(w.ecs, w.hero), autoAttackTargetOf(w.ecs, w.hero)]).toEqual([false, null]);
      w.steps(1);
    }
    expect(w.of('marks.ended').at(-1)).toMatchObject({ result: 'landed', hit: [] });
    w.steps(2);
    expect(w.ecs.require(w.hero, AutoAttack)).toMatchObject({ target: mob, seq: 9 });
  });

  it('a step breaks the pull', () => {
    const { w } = atRope();
    expect(w.pull()).toBe('ok');
    w.steps(3);
    expect(w.walk(ROPE.x + 2, ROPE.z)).toBe('ok');
    w.steps(10);
    expect(w.of('quests.use_ended').map(({ reason }) => reason)).toEqual(['moved']);
    expect(w.news()).toEqual([]);
  });

  it('a mark that hits takes the ropes out of his hands for a while and shuts the skin', () => {
    const { w, mob } = atRope(stomps);
    w.until(() => castingOf(w.ecs, mob) === null);
    w.place(w.hero, ROPE);
    w.ecs.add(mob, EncounterRun, {
      ...w.ecs.require(mob, EncounterRun),
      openUntilMs: w.now() + 60_000,
    });
    w.attack(4);
    w.until(() => castingOf(w.ecs, mob)?.skillId === stomp);
    w.steps(13);
    expect(w.pull()).toBe('ok');
    w.steps(6);
    expect(w.news()).toEqual(['shut', 'slipped']);
    expect(w.of('quests.use_ended').map(({ reason }) => reason)).toEqual(['attacked']);
    expect(autoAttackTargetOf(w.ecs, w.hero)).toBe(mob);
    expect([w.state().openMs, w.state().slippedMs! > 2500]).toEqual([0, true]);
    expect(w.pull()).toBe('slipped');
    w.steps(30);
    w.place(w.hero, ROPE);
    expect(w.pull()).toBe('ok');
  });

  it('end with the fight, in the middle of a pull', () => {
    const { w } = atRope();
    expect(w.pull()).toBe('ok');
    w.sim.enqueue({ type: ENCOUNTERS_COMMANDS.cancel, actor: null, payload: { entity: w.hero } });
    w.steps(12);
    expect(w.of('quests.use_ended').map(({ reason }) => reason)).toEqual(['cancelled']);
    expect(w.news()).toEqual([]);
  });

  it('wait for whoever has lost his connection', () => {
    const { w, mob } = atRope();
    expect(w.pull()).toBe('ok');
    w.steps(8);
    const away = (is: boolean) =>
      w.sim.enqueue({
        ...{ type: ENCOUNTERS_COMMANDS.away, actor: null },
        payload: { entity: w.hero, away: is },
      });
    away(true);
    w.steps(20);
    expect(w.news()).toEqual(['pulled']);
    expect(w.state().drops![1]!.fallMs).toBeGreaterThan(0);
    away(false);
    w.place(mob, { x: EAST.x, z: EAST.z });
    w.steps(6);
    expect(w.news()).toEqual(['pulled', 'hit']);
  });
});

describe('marks out of the walls', () => {
  it('lie there at once without a cast, the creature strikes on and begins nothing else meanwhile', () => {
    const w = trialWorld(wallsOnly);
    const mob = w.begin();
    w.place(w.hero, { x: FIRE.x, z: FIRE.z + 6 });
    const marks = () =>
      w.ecs.query(GroundMark).filter((id) => w.ecs.require(id, GroundMark).skillId === walls);
    w.until(() => marks().length > 0);
    expect(marks()).toHaveLength(2);
    expect(marks().map((id) => w.ecs.require(id, GroundMark).heading)).toEqual([
      Math.PI / 2,
      Math.PI / 2,
    ]);
    expect([castingOf(w.ecs, mob), autoAttackTargetOf(w.ecs, mob)]).toEqual([null, w.hero]);
    const { maxHp } = w.ecs.require(w.hero, Health);
    w.until(() => {
      expect(castingOf(w.ecs, mob)).toBeNull();
      return marks().length === 0;
    });
    const ended = w.of('marks.ended').filter(({ skillId }) => skillId === walls);
    expect(ended.map(({ result, hit }) => [result, hit])).toEqual([
      ['landed', []],
      ['landed', [w.hero]],
    ]);
    expect(w.of('skills.hit').filter(({ skillId }) => skillId === walls)).toEqual([
      expect.objectContaining({ src: mob, dst: w.hero, dmg: Math.round(maxHp * 0.3), mark: true }),
    ]);
  });

  it('strike once who stands in two of them, and are left out when nobody could leave them', () => {
    const across =
      (len: number, w: number): Change =>
      (content) => {
        const skill = content.skills[walls]!;
        const at = (dx: number, dz: number) => ({ x: FIRE.x + dx, z: FIRE.z + dz });
        const wide = changed(({ phases }) => ({
          phases: [
            {
              ...phases[1]!,
              special: {
                ...phases[1]!.special!,
                from: [
                  { at: at(-10, 0), face: at(0, 0) },
                  { at: at(0, -10), face: at(0, 0) },
                ],
              },
            },
          ],
        }));
        return wide({
          ...content,
          skills: {
            ...content.skills,
            [walls]: { ...skill, ground: { shape: { kind: 'line', len, w }, at: 'self' } },
          },
        });
      };
    const crossed = trialWorld(across(20, 3));
    crossed.begin();
    const hits = () => crossed.of('marks.ended').filter(({ skillId }) => skillId === walls);
    crossed.until(() => {
      crossed.place(crossed.hero, FIRE);
      return hits().length > 0;
    });
    expect(hits().map(({ hit }) => hit)).toEqual([[crossed.hero], [crossed.hero]]);
    const blows = crossed.of('skills.hit').filter(({ skillId }) => skillId === walls);
    expect(blows).toHaveLength(1);

    // Ten metres wide each: from the middle nobody gets out of both in time.
    const closed = trialWorld(across(40, 10));
    closed.begin();
    closed.steps(30);
    expect(closed.of('marks.ended').filter(({ skillId }) => skillId === walls)).toEqual([]);
    expect(closed.ecs.query(GroundMark).length).toBeLessThanOrEqual(1);
  });

  it('are gone when he is, when he falls and when the fight ends', () => {
    const lying = () => {
      const w = trialWorld(wallsOnly);
      const mob = w.begin();
      w.place(w.hero, { x: FIRE.x, z: FIRE.z + 6 });
      w.until(() => w.ecs.query(GroundMark).length === 2);
      expect(castingOf(w.ecs, mob)).toBeNull();
      return { w, mob };
    };
    const results = (w: ReturnType<typeof trialWorld>) => {
      w.steps(2);
      expect(w.ecs.query(GroundMark)).toEqual([]);
      const own = w.of('marks.ended').filter(({ skillId }) => skillId === walls);
      return own.map(({ result }) => result);
    };
    const gone = lying();
    const payload = { entity: gone.w.hero, away: true };
    gone.w.sim.enqueue({ type: ENCOUNTERS_COMMANDS.away, actor: null, payload });
    expect(results(gone.w)).toEqual(['cancelled', 'cancelled']);
    const beaten = lying();
    applyDamage(beaten.w.ctx, beaten.mob, 5000, beaten.w.hero);
    expect(results(beaten.w)).toEqual(['cancelled', 'cancelled']);
    expect(beaten.w.of('encounters.ended').map(({ result }) => result)).toEqual(['won']);
  });
});

describe('counted draughts', () => {
  it('so many go down in one fight, the next one stays in the bag, the next fight counts anew', () => {
    const w = trialWorld(noHush);
    const drink = () => {
      w.setHp(w.hero, w.ecs.require(w.hero, Health).maxHp - 1);
      const answer = w.run(INVENTORY_COMMANDS.use, { instanceId: 'draught' });
      w.steps(11);
      return answer;
    };
    expect(drink()).toBe('ok');
    w.begin();
    expect(w.state().draughtsLeft).toBe(2);
    expect([drink(), drink(), w.state().draughtsLeft]).toEqual(['ok', 'ok', 0]);
    expect(drink()).toBe('draughts_spent');
    expect(w.news().filter((one) => one === 'drank')).toHaveLength(2);
    w.sim.enqueue({ type: ENCOUNTERS_COMMANDS.cancel, actor: null, payload: { entity: w.hero } });
    w.steps(2);
    expect(drink()).toBe('ok');
  });
});

describe('a fight that counts the draughts', () => {
  /** A friend with a heal, a shield and a light for everybody around, at the shoulder of the hero. */
  const HELP = ['skill.test_mend', 'skill.test_ward', 'skill.test_song'] as const;
  const helpful: Change = (content) => {
    const skillOf = (id: string, effects: unknown[], target = 'ally') => ({
      ...TRADE_SKILLS.jab,
      ...{
        id,
        target,
        range_m: target === 'self' ? 0 : 20,
        mp_cost: 0,
        cooldown_s: 0,
        cast_time_s: 0,
        effects,
      },
    });
    const [mend, ward, song] = HELP;
    const skills = {
      [mend]: skillOf(mend, [{ kind: 'heal', on: 'target', power: 50, scaling: 0 }]),
      [ward]: skillOf(ward, [
        { kind: 'shield', on: 'target', power: 50, scaling: 0, stat: 'matk', duration_s: 10 },
      ]),
      [song]: skillOf(
        song,
        [
          {
            ...{ kind: 'hot', on: 'target', power: 5, scaling: 0, interval_s: 1, ticks: 5 },
            area: { kind: 'circle', r: 10, max_targets: 4 },
          },
        ],
        'self',
      ),
    } as unknown as ContentBundle['skills'];
    const classes = Object.fromEntries(
      Object.entries(content.classes).map(([id, one]) => [
        id,
        { ...one, skills: [...one.skills, ...HELP] },
      ]),
    );
    return { ...content, classes, skills: { ...content.skills, ...skills } };
  };
  const withFriend = (change: Change) => {
    const w = trialWorld((content) => change(helpful(content)));
    const friend = w.join('friend', { at: { x: FIRE.x + 2, z: FIRE.z }, level: 1 });
    const low = Math.round(w.ecs.require(w.hero, Health).maxHp / 2);
    w.setHp(w.hero, low);
    const help = (skillId: string) => {
      w.steps(12);
      w.setHp(w.hero, low);
      const payload = { skillId, ...(skillId === HELP[2] ? {} : { targetId: w.hero }) };
      const answer = w.runAs(friend, SKILLS_COMMANDS.use, payload);
      w.steps(3);
      return answer;
    };
    return { w, help, low };
  };

  it('is fought alone: no heal, shield or song of a friend, before and after it as ever', () => {
    const { w, help, low } = withFriend(noHush);
    expect(help(HELP[0])).toBe('ok');
    expect(w.hpOf(w.hero)).toBeGreaterThan(low);
    w.steps(100);
    w.begin();
    expect([help(HELP[0]), w.hpOf(w.hero) <= low]).toEqual(['fights_alone', true]);
    expect([help(HELP[1]), w.ecs.has(w.hero, Shield)]).toEqual(['fights_alone', false]);
    // Not aimed at him: it simply does not reach him.
    expect([help(HELP[2]), w.hpOf(w.hero) <= low]).toEqual(['ok', true]);
    w.sim.enqueue({ type: ENCOUNTERS_COMMANDS.cancel, actor: null, payload: { entity: w.hero } });
    w.steps(2);
    expect(help(HELP[1])).toBe('ok');
    expect(w.ecs.has(w.hero, Shield)).toBe(true);
  });

  it('every other private fight may be helped with as before', () => {
    const free = changed(({ draughts: _, ...rest }) => ({ ...rest, draughts: undefined }));
    const { w, help, low } = withFriend((content) => free(noHush(content)));
    w.begin();
    expect(help(HELP[0])).toBe('ok');
    expect(w.hpOf(w.hero)).toBeGreaterThan(low);
  });
});
