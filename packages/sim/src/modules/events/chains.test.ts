/**
 * R2.3 scenarios of a chain (docs/modules/events.md, "Řetěz"): "given the chain of `chain-fixture.ts` in the open test zone and
 * players of level 5, when somebody is there, puts fires out, fights or lets it be, and the host answers or stays silent, then
 * these steps, rewards and aftermaths follow". The manual clock drives every timer.
 */
import type { ContentBundle, Quest } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId, SimEvents } from '../../core';
import {
  contextOf,
  TEST_CHAIN_CAMPER,
  TEST_CHAIN_DRILL_ID,
  TEST_CHAIN_FIRE,
  TEST_CHAIN_ID,
  testChainPlaces,
  TEST_KEEPER_ID,
  withTestChain,
  WORLD_TEST_CLASS_ID,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { questWorld, type QuestWorld } from '../../testing/quest-world';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { questLogOf, QUESTS_COMMANDS, questUseStateOf } from '../quests';
import { Position } from '../spatial';
import { Mob } from '../spawn';
import { applyDamage, isAlive } from '../vitals';
import {
  CHAIN_SAVE_WAIT_MS,
  chainRunOf,
  chainStateOf,
  contributionOf,
  EventMob,
  eventRunOf,
  EVENTS_COMMANDS,
  isEventMob,
  type ChainRestorePayload,
} from './index';

const PLACES = testChainPlaces();
const CHAIN = TEST_CHAIN_ID;

interface Options {
  /** The host stores and answers in the next tick (default); false = nobody answers. */
  answers?: boolean;
  change?: (content: ContentBundle) => ContentBundle;
}

interface ChainWorld extends QuestWorld {
  until(predicate: () => boolean, limitS?: number): void;
  seconds(seconds: number): void;
  hero(name: string, options?: { at?: { x: number; z: number }; level?: number }): EntityId;
  bot(name: string, at: { x: number; z: number }): EntityId;
  /** Puts out one fire: goes there, kills its guards, waits for the channel. */
  douse(entity: EntityId, fire: number): void;
  killAll(by: EntityId): void;
  of<K extends keyof SimEvents>(type: K): SimEvents[K][];
}

function chainWorld({ answers = true, change }: Options = {}): ChainWorld {
  const base = questWorld({
    change: (content) => {
      const full = withTestChain(content, WORLD_TEST_ZONE_ID);
      return change?.(full) ?? full;
    },
  });
  const { sim, log } = base;
  if (answers) {
    sim.bus.on('events.chain_changed', ({ chainId, saveId, awaited }) => {
      if (!awaited) return;
      sim.enqueue({ type: EVENTS_COMMANDS.chainSaved, actor: null, payload: { chainId, saveId } });
    });
  }
  const world: ChainWorld = {
    ...base,
    until(predicate, limitS = 120) {
      for (let i = 0; i < limitS * 10 && !predicate(); i++) sim.step();
      expect(predicate()).toBe(true);
    },
    seconds(seconds) {
      for (let i = 0; i < seconds * 10; i++) sim.step();
    },
    hero: (name, { at = PLACES.waiting, level = 5 } = {}) => base.join(name, { at, level }),
    bot(name, at) {
      const payload = {
        characterId: name,
        name,
        classId: WORLD_TEST_CLASS_ID,
        zoneId: WORLD_TEST_ZONE_ID,
        position: { ...at, heading: 0 },
        progress: { level: 5, xp: 0, sp: 0 },
        bot: true,
      };
      expect(base.run(PRESENCE_COMMANDS.spawn, null, payload).ok).toBe(true);
      return findPlayerEntity(sim.world, name)!;
    },
    douse(entity, fire) {
      base.place(entity, PLACES.fires[fire]!);
      expect(base.run(QUESTS_COMMANDS.use, entity, { objectId: TEST_CHAIN_FIRE })).toEqual({
        ok: true,
      });
      world.until(() => questUseStateOf(sim.world, entity, sim.clock.nowMs).objectId === null);
    },
    killAll(by) {
      for (const mob of living(world)) applyDamage(contextOf(sim), mob, 10_000, by);
    },
    of: (type) => log.filter((event) => event.type === type).map((event) => event.payload) as never,
  };
  return world;
}

/** Living creatures of events, ascending. */
const living = ({ sim: { world } }: ChainWorld): EntityId[] =>
  world.query(EventMob).filter((entity) => isAlive(world, entity));
const stepOf = ({ sim }: ChainWorld) => chainRunOf(sim.world)?.step ?? null;
const phaseOf = ({ sim }: ChainWorld) => chainRunOf(sim.world)?.phase ?? null;
const start = (world: ChainWorld, eventId: string = CHAIN) =>
  world.run(EVENTS_COMMANDS.start, null, { eventId });
const stop = (world: ChainWorld, reason: string, eventId?: string) =>
  world.run(EVENTS_COMMANDS.stop, null, { reason, ...(eventId && { eventId }) });
const restore = (world: ChainWorld, row: Partial<ChainRestorePayload>) =>
  world.run(EVENTS_COMMANDS.chainRestore, null, {
    chainId: CHAIN,
    step: null,
    aftermath: null,
    aftermathLeftMs: 0,
    nextInMs: 0,
    ageMs: 0,
    ...row,
  });

/** The step runs; the others before it were won or lost as needed. */
function running(world: ChainWorld, by: EntityId, step: 'smoke' | 'trail' | 'store'): void {
  expect(start(world).ok).toBe(true);
  world.until(() => phaseOf(world) === 'running');
  if (step === 'smoke') return;
  if (step === 'trail') for (const fire of [0, 1, 2]) world.douse(by, fire);
  world.until(() => stepOf(world) === step && phaseOf(world) === 'running');
}

describe('start by somebody being there', () => {
  it('waits for stay_s of one player of the level, then announces the first step', () => {
    const world = chainWorld();
    world.hero('ann');
    world.seconds(2);
    expect(stepOf(world)).toBeNull();
    world.until(() => stepOf(world) === 'smoke', 3);
    expect(phaseOf(world)).toBe('announced');
    expect(world.of('events.phase_changed')[0]).toMatchObject({ eventId: CHAIN, step: 'smoke' });
    expect(world.of('events.chain_changed')[0]).toMatchObject({
      awaited: false,
      state: { step: 'smoke', aftermath: null },
    });
  });

  it('nobody below the level, elsewhere or a bot starts it, and passing by is not staying', () => {
    const world = chainWorld();
    world.hero('low', { level: 2 });
    world.hero('far', { at: { x: 20, z: 20 } });
    world.bot('robot', PLACES.waiting);
    const passer = world.hero('passer', { at: { x: 20, z: 24 } });
    for (let i = 0; i < 6; i++) {
      world.place(passer, i % 2 === 0 ? PLACES.waiting : { x: 20, z: 24 });
      world.seconds(2);
    }
    expect(world.of('events.phase_changed')).toEqual([]);
  });

  it('does not start again before the pause is over', () => {
    const world = chainWorld();
    world.hero('ann');
    world.until(() => stepOf(world) === 'smoke');
    expect(stop(world, 'gm')).toEqual({ ok: true });
    world.seconds(58);
    expect(stepOf(world)).toBeNull();
    world.until(() => stepOf(world) === 'smoke', 4);
  });

  it('while held nothing starts', () => {
    const world = chainWorld();
    expect(world.run(EVENTS_COMMANDS.chainHold, null, { hold: true }).ok).toBe(true);
    world.hero('ann');
    world.seconds(6);
    expect(stepOf(world)).toBeNull();
    world.run(EVENTS_COMMANDS.chainHold, null, { hold: false });
    world.until(() => stepOf(world) === 'smoke', 5);
  });

  it('a chain without `presence` starts only by its command and leaves no step behind', () => {
    const world = chainWorld();
    const ann = world.hero('ann', { at: { x: 20, z: 20 } });
    world.seconds(10);
    expect(stepOf(world)).toBeNull();
    expect(start(world, TEST_CHAIN_DRILL_ID).ok).toBe(true);
    world.until(() => phaseOf(world) === 'running');
    world.place(ann, PLACES.fires[0]!);
    expect(world.run(QUESTS_COMMANDS.use, ann, { objectId: 'test_spark' }).ok).toBe(true);
    world.until(() => stepOf(world) === null);
    expect(world.of('events.reward_delivered')).toHaveLength(1);
    expect(stop(world, 'maintenance')).toEqual({ ok: false, reason: 'no_event' });
  });
});

describe('putting out fires', () => {
  it('one player alone: a guard at each fire, relief at the last one, a full part from one fire', () => {
    const world = chainWorld();
    const ann = world.hero('ann');
    running(world, ann, 'smoke');
    expect(living(world)).toHaveLength(3);
    expect(chainRunOf(world.sim.world)).toMatchObject({ need: 3, done: 0, out: [], kind: 'douse' });

    world.douse(ann, 1);
    expect(chainRunOf(world.sim.world)).toMatchObject({ done: 1, out: [1] });
    expect(contributionOf(world.sim.world, 'ann')).toBeNull();
    expect(contributionOf(world.sim.world, 'ann', 'chain')).toMatchObject({
      points: 20,
      eligible: true,
    });
    world.douse(ann, 0);
    expect(world.of('events.mob_spawned')).toHaveLength(3);
    world.sim.step();
    expect(world.of('events.mob_spawned')).toHaveLength(4);
    const relief = world.of('events.mob_spawned').at(-1)!.entity;
    const at = world.sim.world.require(relief, Position);
    expect(Math.hypot(at.x - PLACES.fires[2]!.x, at.z - PLACES.fires[2]!.z)).toBeLessThan(2);

    world.douse(ann, 2);
    world.until(() => phaseOf(world) === 'success', 1);
    expect(living(world)).toEqual([]);
    expect(world.of('events.object_used').map(({ point, left }) => [point, left])).toEqual([
      [1, 2],
      [0, 1],
      [2, 0],
    ]);
  });

  it('a fire that is out is of no use, one out of reach neither, and only while the step runs', () => {
    const world = chainWorld();
    const ann = world.hero('ann', { at: PLACES.fires[0]! });
    const use = () => world.run(QUESTS_COMMANDS.use, ann, { objectId: TEST_CHAIN_FIRE });
    expect(use()).toEqual({ ok: false, reason: 'not_needed' });
    start(world);
    expect(use()).toEqual({ ok: false, reason: 'not_needed' });
    world.until(() => phaseOf(world) === 'running');
    world.douse(ann, 0);
    expect(use()).toEqual({ ok: false, reason: 'too_far' });
    world.place(ann, PLACES.waiting);
    expect(use()).toEqual({ ok: false, reason: 'too_far' });
  });

  it('asks for no open quest log, but for the level, and never helps a bot', () => {
    const world = chainWorld();
    const [near] = PLACES.fires;
    const low = world.hero('low', { at: near!, level: 2 });
    const robot = world.bot('robot', near!);
    const fresh = world.spawn('fresh', near!, { level: 5 });
    expect(questLogOf(world.sim.world, fresh)?.unknown).toBe(true);
    start(world);
    world.until(() => phaseOf(world) === 'running');
    const use = (entity: EntityId) =>
      world.run(QUESTS_COMMANDS.use, entity, { objectId: TEST_CHAIN_FIRE });
    expect(use(low)).toEqual({ ok: false, reason: 'level_too_low' });
    expect(use(robot)).toEqual({ ok: false, reason: 'not_needed' });
    expect(use(fresh)).toEqual({ ok: true });
  });

  it('a hit breaks it; two at one fire have the same part', () => {
    const world = chainWorld();
    const [ann, ben, eve] = ['ann', 'ben', 'eve'].map((name) =>
      world.hero(name, { at: PLACES.fires[0]! }),
    ) as [EntityId, EntityId, EntityId];
    running(world, ann, 'smoke');
    for (const entity of [ann, ben, eve]) {
      world.run(QUESTS_COMMANDS.use, entity, { objectId: TEST_CHAIN_FIRE });
    }
    applyDamage(contextOf(world.sim), eve, 1, living(world)[0]!);
    world.until(() => world.of('quests.use_ended').length === 3, 3);
    expect(world.of('quests.use_ended').map(({ entity, reason }) => [entity, reason])).toEqual([
      [eve, 'attacked'],
      [ann, 'done'],
      [ben, 'done'],
    ]);
    const points = (name: string) => contributionOf(world.sim.world, name, 'chain')?.points ?? 0;
    expect([points('ann'), points('ben'), points('eve')]).toEqual([20, 20, 0]);
  });

  it('the end of the step ends a channel: cancelled', () => {
    const world = chainWorld();
    const ann = world.hero('ann', { at: PLACES.fires[0]! });
    running(world, ann, 'smoke');
    world.run(QUESTS_COMMANDS.use, ann, { objectId: TEST_CHAIN_FIRE });
    stop(world, 'gm');
    expect(world.of('quests.use_ended').at(-1)?.reason).toBe('cancelled');
  });
});

describe('the size follows who is there', () => {
  it('counts players of the level around the place when the step begins, at most max_fighters', () => {
    const counts = [1, 2, 3, 5].map((players) => {
      const world = chainWorld({ change: withAlive(12) });
      for (let i = 0; i < players; i++) world.hero(`hero${i}`);
      world.hero('low', { level: 1 });
      world.hero('far', { at: { x: 20, z: 20 } });
      world.bot('robot', PLACES.waiting);
      running(world, 0, 'smoke');
      return living(world).length;
    });
    // ceil(1 × 1.7) = 2 and ceil(1 × 2.4) = 3 for each of three fires.
    expect(counts).toEqual([3, 6, 9, 9]);
  });

  it('never more than max_alive at once, and every fire has its guard before one has two', () => {
    const world = chainWorld({ change: withAlive(4) });
    for (const name of ['ann', 'ben', 'eve']) world.hero(name);
    running(world, 0, 'smoke');
    const mobs = living(world);
    expect(mobs).toHaveLength(4);
    const near = PLACES.fires.map(
      (fire) =>
        mobs.filter((mob) => {
          const at = world.sim.world.require(mob, Position);
          return Math.hypot(at.x - fire.x, at.z - fire.z) < 3;
        }).length,
    );
    expect(near).toEqual([2, 1, 1]);
  });
});

function withAlive(max: number) {
  return (content: ContentBundle): ContentBundle => ({
    ...content,
    events: {
      ...content.events!,
      chains: content.events!.chains!.map((chain) => ({ ...chain, max_alive: max })),
    },
  });
}

describe('the whole way', () => {
  it('fires out → the target falls → quiet: paid twice in full, exactly once each', () => {
    const world = chainWorld();
    const ann = world.hero('ann');
    world.hero('idle');
    running(world, ann, 'trail');
    expect(chainRunOf(world.sim.world)).toMatchObject({ kind: 'hunt', need: 1, done: 0 });
    // The target and two companions; it alone decides.
    expect(living(world)).toHaveLength(5);
    const target = living(world).find(
      (mob) => world.sim.world.get(mob, Mob)?.templateId === 'mob.test_ash_master',
    )!;
    applyDamage(contextOf(world.sim), target, 10_000, ann);
    world.until(() => phaseOf(world) === 'success', 1);
    expect(living(world)).toEqual([]);
    world.until(() => stepOf(world) === null);
    expect(chainStateOf(world.sim.world, CHAIN)?.aftermath?.id).toBe('quiet');
    world.seconds(1);
    expect(
      world.of('events.reward_delivered').map((r) => [r.characterId, r.xp, r.currency, r.partial]),
    ).toEqual([
      ['ann', 100, 50, undefined],
      ['ann', 100, 50, undefined],
    ]);
    expect(world.of('events.ended').map((e) => [e.step, e.outcome, e.eligible])).toEqual([
      ['smoke', 'success', 1],
      ['trail', 'success', 1],
    ]);
  });

  it('time runs out: a part of the reward for whoever helped, and the store is next', () => {
    const world = chainWorld();
    const ann = world.hero('ann');
    running(world, ann, 'smoke');
    world.douse(ann, 0);
    world.until(() => phaseOf(world) === 'failure', 45);
    world.until(() => stepOf(world) === 'store');
    expect(world.of('events.rewards_planned')).toMatchObject([
      { step: 'smoke', outcome: 'failure', rewards: [{ characterId: 'ann', partial: true }] },
    ]);
    expect(world.of('events.reward_delivered')[0]).toMatchObject({
      xp: 40,
      sp: 4,
      currency: 20,
      partial: true,
    });
  });

  it('the store: waves march, all of them fall → the trail', () => {
    const world = chainWorld();
    const ann = world.hero('ann', { at: PLACES.store });
    running(world, ann, 'store');
    expect(chainRunOf(world.sim.world)).toMatchObject({ kind: 'defend', need: 2, done: 0 });
    world.killAll(ann);
    world.until(() => chainRunOf(world.sim.world)?.wave === 2, 5);
    expect(chainRunOf(world.sim.world)).toMatchObject({ need: 2, done: 1 });
    world.killAll(ann);
    world.until(() => stepOf(world) === 'trail', 10);
  });

  it('the store: enough of them stand there long enough → smother with its patrol, which leaves again', () => {
    const world = chainWorld();
    const ann = world.hero('ann');
    running(world, ann, 'store');
    world.until(() => chainRunOf(world.sim.world)?.threat !== null, 20);
    expect(chainRunOf(world.sim.world)?.threat).toEqual({ count: 1, need: 2, lostAtMs: null });
    world.until(() => chainRunOf(world.sim.world)?.threat?.lostAtMs != null, 40);
    world.seconds(2);
    expect(phaseOf(world)).toBe('running');
    world.until(() => phaseOf(world) === 'failure', 2);
    world.until(() => stepOf(world) === null);
    expect(world.of('events.aftermath_changed')).toMatchObject([{ aftermath: 'smother' }]);
    const patrol = living(world);
    expect(patrol).toHaveLength(2);
    expect(patrol.every((mob) => isEventMob(world.sim.world, mob))).toBe(true);
    applyDamage(contextOf(world.sim), patrol[0]!, 10_000, ann);
    world.until(() => world.of('events.aftermath_changed').length === 2, 35);
    expect(living(world)).toEqual([]);
    expect(world.of('events.reward_delivered')).toEqual([]);
  });

  it('nobody at all: nothing is paid and it comes to its rest by itself', () => {
    const world = chainWorld();
    start(world);
    world.until(() => stepOf(world) === null, 200);
    expect(world.of('events.rewards_planned').every(({ rewards }) => rewards.length === 0)).toBe(
      true,
    );
  });

  it('below the level and for bots a fight earns nothing', () => {
    const world = chainWorld();
    const low = world.hero('low', { level: 2 });
    const robot = world.bot('robot', PLACES.waiting);
    running(world, low, 'smoke');
    const [first, second] = living(world);
    applyDamage(contextOf(world.sim), first!, 10_000, low);
    applyDamage(contextOf(world.sim), second!, 10_000, robot);
    expect(contributionOf(world.sim.world, 'low', 'chain')).toBeNull();
    expect(contributionOf(world.sim.world, 'robot', 'chain')).toBeNull();
  });
});

describe('the handshake with the database', () => {
  it('nobody is paid and nothing goes on before the answer', () => {
    const world = chainWorld({ answers: false });
    const ann = world.hero('ann');
    running(world, ann, 'smoke');
    for (const fire of [0, 1, 2]) world.douse(ann, fire);
    world.until(() => phaseOf(world) === 'success', 1);
    world.seconds(5);
    expect(phaseOf(world)).toBe('success');
    expect(world.of('events.rewards_planned')).toEqual([]);
    const { saveId, state, awaited } = world.of('events.chain_changed').at(-1)!;
    expect([awaited, state.step]).toEqual([true, 'trail']);

    // An old number is no answer, a stranger neither.
    const saved = (id: number, actor: EntityId | null = null) =>
      world.run(EVENTS_COMMANDS.chainSaved, actor, { chainId: CHAIN, saveId: id });
    expect(saved(saveId + 7).ok).toBe(true);
    expect(saved(saveId, ann)).toEqual({ ok: false, reason: 'forbidden' });
    expect(world.of('events.rewards_planned')).toEqual([]);
    expect(saved(saveId).ok).toBe(true);
    expect(world.of('events.rewards_planned')).toHaveLength(1);
    world.sim.step();
    expect(stepOf(world)).toBe('trail');
    // The same answer again pays nothing.
    expect(saved(saveId).ok).toBe(true);
    world.seconds(1);
    expect(world.of('events.rewards_planned')).toHaveLength(1);
    expect(world.of('events.reward_delivered')).toHaveLength(1);
  });

  it('without an answer it goes on in memory after ten seconds and says so', () => {
    const world = chainWorld({ answers: false });
    const ann = world.hero('ann');
    running(world, ann, 'smoke');
    for (const fire of [0, 1, 2]) world.douse(ann, fire);
    world.until(() => phaseOf(world) === 'success', 1);
    const from = world.sim.clock.nowMs;
    world.until(() => world.of('events.chain_unsaved').length === 1, 12);
    expect(world.sim.clock.nowMs - from).toBeGreaterThanOrEqual(CHAIN_SAVE_WAIT_MS - 100);
    expect(world.of('events.rewards_planned')).toHaveLength(1);
    expect(stepOf(world)).toBe('trail');
  });
});

describe('restart', () => {
  it('the step begins again when somebody is there, with its own announcement and nothing of before', () => {
    const world = chainWorld();
    expect(restore(world, { step: 'trail', ageMs: 5000 }).ok).toBe(true);
    world.seconds(5);
    expect(stepOf(world)).toBeNull();
    expect(chainStateOf(world.sim.world, CHAIN)?.step).toBe('trail');
    world.hero('ann');
    world.until(() => stepOf(world) === 'trail', 2);
    const { phase, deadlineMs, outcome } = chainRunOf(world.sim.world)!;
    expect([phase, outcome]).toEqual(['announced', null]);
    // `resume.announce_s` (4), not the 2 s of the step.
    expect(deadlineMs - world.sim.clock.nowMs).toBeGreaterThan(3000);
    expect(contributionOf(world.sim.world, 'ann', 'chain')).toBeNull();
  });

  it('also when somebody of the level stands in the place of the step, outside the area of the chain', () => {
    const world = chainWorld({
      // The area lies somewhere else; the step is where it was.
      change: (content) => {
        const zone = content.zones[WORLD_TEST_ZONE_ID]!;
        const areas = zone.areas.map((area) =>
          area.id === 'test_waste' ? { ...area, rect: { x: 0, z: 0, width: 2, depth: 2 } } : area,
        );
        return { ...content, zones: { ...content.zones, [zone.id]: { ...zone, areas } } };
      },
    });
    restore(world, { step: 'trail', ageMs: 5000 });
    // Too weak at the place, strong enough beside it: neither is somebody of the step.
    world.hero('eve', { at: PLACES.camp, level: 2 });
    const ann = world.hero('ann', { at: { x: PLACES.camp.x + 10.5, z: PLACES.camp.z } });
    world.seconds(5);
    expect(stepOf(world)).toBeNull();
    world.place(ann, { x: PLACES.camp.x + 9.5, z: PLACES.camp.z });
    world.until(() => stepOf(world) === 'trail', 2);
    // It is no way to start a chain: that is what the area is for.
    stop(world, 'gm');
    world.place(ann, PLACES.fires[1]!);
    world.seconds(70);
    expect(stepOf(world)).toBeNull();
  });

  it('the row gets a new age when it begins again, so a second crash does not end the chain', () => {
    const world = chainWorld();
    restore(world, { step: 'trail', ageMs: 80_000 });
    world.hero('ann');
    world.until(() => stepOf(world) === 'trail', 2);
    expect(world.of('events.chain_changed')).toMatchObject([
      { awaited: false, state: { step: 'trail' } },
    ]);
  });

  it('nobody comes back to it: it rests, and the row says so', () => {
    const world = chainWorld();
    restore(world, { step: 'trail', ageMs: 90_000 });
    world.seconds(12);
    expect(chainStateOf(world.sim.world, CHAIN)).toMatchObject({ step: null, aftermath: null });
    expect(world.of('events.chain_changed').at(-1)).toMatchObject({
      awaited: false,
      state: { step: null },
    });
  });

  it('brings the aftermath back with the time that is left, its patrol included, and the pause', () => {
    const world = chainWorld();
    restore(world, { aftermath: 'smother', aftermathLeftMs: 8000, nextInMs: 20_000 });
    expect(living(world)).toHaveLength(2);
    const untilMs = world.of('events.aftermath_changed')[0]?.untilMs ?? 0;
    expect(untilMs - world.sim.clock.nowMs).toBeGreaterThan(7000);
    world.hero('ann');
    world.seconds(18);
    expect(stepOf(world)).toBeNull();
    world.until(() => stepOf(world) === 'smoke', 4);
  });

  it('is refused while the chain runs, for an unknown chain, from a player and with nonsense', () => {
    const world = chainWorld();
    const ann = world.hero('ann');
    start(world);
    expect(restore(world, {})).toEqual({ ok: false, reason: 'event_running' });
    expect(restore(world, { chainId: 'event.nothing' })).toEqual({
      ok: false,
      reason: 'unknown_event',
    });
    expect(restore(world, { ageMs: -1 })).toEqual({ ok: false, reason: 'invalid_payload' });
    for (const type of [
      EVENTS_COMMANDS.chainHold,
      EVENTS_COMMANDS.chainRestore,
      EVENTS_COMMANDS.chainSaved,
    ]) {
      expect(world.run(type, ann, {})).toEqual({ ok: false, reason: 'forbidden' });
    }
  });
});

describe('stop', () => {
  it.each(['gm', 'cli'])(
    '%s: no reward, no next step, no aftermath, the pause begins',
    (reason) => {
      const world = chainWorld();
      const ann = world.hero('ann');
      running(world, ann, 'smoke');
      world.douse(ann, 0);
      expect(stop(world, reason)).toEqual({ ok: true });
      expect(living(world)).toEqual([]);
      expect(world.of('events.ended')).toMatchObject([{ outcome: 'stopped', eligible: 0 }]);
      expect(world.of('events.phase_changed').at(-1)?.phase).toBe('ended');
      expect(chainStateOf(world.sim.world, CHAIN)).toMatchObject({ step: null, aftermath: null });
      world.seconds(5);
      expect(world.of('events.rewards_planned')).toEqual([]);
    },
  );

  it('while the result is shown: the reward still comes, the chain ends', () => {
    const world = chainWorld({ answers: false });
    const ann = world.hero('ann');
    running(world, ann, 'smoke');
    for (const fire of [0, 1, 2]) world.douse(ann, fire);
    world.until(() => phaseOf(world) === 'success', 1);
    const { saveId } = world.of('events.chain_changed').at(-1)!;
    expect(stop(world, 'gm').ok).toBe(true);
    world.run(EVENTS_COMMANDS.chainSaved, null, { chainId: CHAIN, saveId });
    world.seconds(1);
    expect(world.of('events.reward_delivered')).toHaveLength(1);
    expect(stepOf(world)).toBeNull();
    expect(world.of('events.chain_changed').at(-1)!.state.step).toBeNull();
  });

  it('a closing zone aborts the run and keeps the step; held it waits, then it goes on', () => {
    const world = chainWorld();
    const ann = world.hero('ann');
    running(world, ann, 'trail');
    const rewards = world.of('events.rewards_planned').length;
    world.run(EVENTS_COMMANDS.chainHold, null, { hold: true });
    expect(stop(world, 'maintenance')).toEqual({ ok: true });
    expect(world.of('events.ended').at(-1)).toMatchObject({ step: 'trail', outcome: 'aborted' });
    expect(world.of('events.chain_changed').at(-1)!.state.step).toBe('trail');
    world.seconds(5);
    expect(stepOf(world)).toBeNull();
    expect(world.of('events.rewards_planned')).toHaveLength(rewards);
    world.run(EVENTS_COMMANDS.chainHold, null, { hold: false });
    world.until(() => stepOf(world) === 'trail', 2);
  });

  it('by its id it also ends an aftermath; without one there is nothing to stop', () => {
    const world = chainWorld();
    restore(world, { aftermath: 'smother', aftermathLeftMs: 8000, nextInMs: 20_000 });
    expect(stop(world, 'gm')).toEqual({ ok: false, reason: 'no_event' });
    expect(stop(world, 'gm', CHAIN)).toEqual({ ok: true });
    expect(living(world)).toEqual([]);
    expect(stop(world, 'gm', CHAIN)).toEqual({ ok: false, reason: 'no_event' });
  });
});

describe('aftermaths and the camps', () => {
  /** Kills every camper and returns how many stand there after `seconds`. */
  const campers = (world: ChainWorld): EntityId[] =>
    world.sim.world
      .query(Mob)
      .filter(
        (mob) =>
          world.sim.world.get(mob, Mob)?.templateId === TEST_CHAIN_CAMPER.id &&
          isAlive(world.sim.world, mob),
      );
  const clear = (world: ChainWorld) => {
    for (const mob of campers(world)) applyDamage(contextOf(world.sim), mob, 10_000, null);
  };

  it('quiet: every second one comes back; when it is over, all of them', () => {
    const world = chainWorld();
    expect(campers(world)).toHaveLength(4);
    restore(world, { aftermath: 'quiet', aftermathLeftMs: 30_000, nextInMs: 90_000 });
    clear(world);
    world.seconds(20);
    expect(campers(world)).toHaveLength(2);
    world.seconds(12);
    expect(campers(world)).toHaveLength(4);
  });

  it('a new start ends the aftermath', () => {
    const world = chainWorld();
    restore(world, { aftermath: 'smother', aftermathLeftMs: 30_000, nextInMs: 90_000 });
    start(world);
    expect(living(world)).toEqual([]);
    expect(world.of('events.aftermath_changed').at(-1)).toEqual({
      chainId: CHAIN,
      aftermath: null,
      untilMs: null,
    });
  });
});

describe('a contract for the event', () => {
  const CONTRACT = 'contract.test_event';
  const withContract =
    (objective: { step?: string; outcome: 'any' | 'success' }) =>
    (content: ContentBundle): ContentBundle => ({
      ...content,
      quests: {
        ...content.quests!,
        boards: [
          {
            id: 'event_board',
            npc: TEST_KEEPER_ID,
            per_day: 1,
            max_level: 20,
            contracts: [
              {
                id: CONTRACT,
                min_level: 1,
                objective: { id: 'a', kind: 'event', event: CHAIN, ...objective },
                rewards: { xp: 20, sp: 2, currency: 10 },
              },
            ],
          },
        ],
      },
    });
  const counted = (world: ChainWorld, entity: EntityId) =>
    questLogOf(world.sim.world, entity)?.active.get(CONTRACT)?.counts.a ?? 0;

  it('counts a part in a step at its end, also of a lost one with `any`', () => {
    for (const outcome of ['any', 'success'] as const) {
      const world = chainWorld({ change: withContract({ outcome }) });
      const ann = world.join('ann', { level: 5 });
      const idle = world.join('idle', { level: 5 });
      for (const entity of [ann, idle]) {
        expect(world.accept(entity, CONTRACT)).toEqual({ ok: true });
      }
      running(world, ann, 'smoke');
      world.douse(ann, 0);
      expect(counted(world, ann)).toBe(0);
      world.until(() => stepOf(world) === 'store', 45);
      expect([counted(world, ann), counted(world, idle)]).toEqual([outcome === 'any' ? 1 : 0, 0]);
      expect(world.of('quests.ready')).toHaveLength(outcome === 'any' ? 1 : 0);
    }
  });

  it('with `step` only that one', () => {
    const world = chainWorld({ change: withContract({ step: 'trail', outcome: 'success' }) });
    const ann = world.join('ann', { level: 5 });
    world.accept(ann, CONTRACT);
    running(world, ann, 'trail');
    expect(counted(world, ann)).toBe(0);
    world.killAll(ann);
    world.until(() => counted(world, ann) === 1, 2);
  });

  it('shortens the rest of the pause, once a day for each character', () => {
    const world = chainWorld({ change: withContract({ outcome: 'any' }) });
    const nextIn = () =>
      (chainStateOf(world.sim.world, CHAIN)?.nextAtMs ?? 0) - world.sim.clock.nowMs;
    const ann = world.join('ann', { level: 5 });
    start(world);
    stop(world, 'gm');
    expect(nextIn()).toBeGreaterThan(50_000);
    world.accept(ann, CONTRACT);
    expect(nextIn()).toBeLessThanOrEqual(10_000);
    // Given back and taken again: the chain does not come a second time for it.
    start(world);
    stop(world, 'gm');
    world.run(QUESTS_COMMANDS.abandon, ann, { questId: CONTRACT });
    world.accept(ann, CONTRACT);
    expect(nextIn()).toBeGreaterThan(50_000);
  });

  it('a side quest and a contract in turns call the chain only once a day, too', () => {
    const SIDE = 'quest.test_event';
    const world = chainWorld({
      change: (content) => {
        const full = withContract({ outcome: 'any' })(content);
        const side: Quest = {
          id: SIDE,
          category: 'side',
          min_level: 1,
          giver: TEST_KEEPER_ID,
          rewards: { xp: 20, sp: 2, currency: 10 },
          stages: [
            {
              objectives: [{ id: 'a', kind: 'event', event: CHAIN, outcome: 'any' }],
            },
          ],
        };
        return { ...full, quests: { ...full.quests!, quests: [...full.quests!.quests, side] } };
      },
    });
    const ann = world.join('ann', { level: 5 });
    const nextIn = () =>
      (chainStateOf(world.sim.world, CHAIN)?.nextAtMs ?? 0) - world.sim.clock.nowMs;
    const short = [CONTRACT, SIDE, CONTRACT, SIDE].map((questId) => {
      start(world);
      stop(world, 'gm');
      expect(world.accept(ann, questId)).toEqual({ ok: true });
      expect(world.run(QUESTS_COMMANDS.abandon, ann, { questId }).ok).toBe(true);
      return nextIn() <= 10_000;
    });
    expect(short).toEqual([true, false, false, false]);
  });

  it('taken while the chain runs and brings nothing any more: the next pause is short', () => {
    for (const helps of [true, false]) {
      const world = chainWorld({ change: withContract({ outcome: 'any' }) });
      const ann = world.join('ann', { level: 5 });
      const eve = world.join('eve', { level: 5 });
      running(world, ann, 'smoke');
      expect(world.accept(eve, CONTRACT)).toEqual({ ok: true });
      if (helps) world.douse(eve, 0);
      world.until(() => stepOf(world) === null, 200);
      const { nextAtMs } = chainStateOf(world.sim.world, CHAIN)!;
      const isShort = nextAtMs - world.sim.clock.nowMs <= 10_000;
      expect(isShort).toBe(!helps);
    }
  });
});

describe('beside an invasion', () => {
  it('both run, each with its own points; `stop` without an id ends the invasion first', () => {
    const world = chainWorld({ change: withRaid });
    const ann = world.hero('ann');
    running(world, ann, 'smoke');
    expect(start(world)).toEqual({ ok: false, reason: 'event_running' });
    expect(start(world, 'event.test_raid').ok).toBe(true);
    world.until(() => eventRunOf(world.sim.world)?.phase === 'running');
    const raider = world.of('events.mob_spawned').at(-1)!.entity;
    applyDamage(contextOf(world.sim), raider, 12, ann);
    expect(contributionOf(world.sim.world, 'ann')).toMatchObject({ points: 12, share: 1 });
    expect(contributionOf(world.sim.world, 'ann', 'chain')).toBeNull();
    expect(stop(world, 'gm').ok).toBe(true);
    expect(eventRunOf(world.sim.world)).toBeNull();
    expect(stepOf(world)).toBe('smoke');
    expect(stop(world, 'gm').ok).toBe(true);
    expect(stepOf(world)).toBeNull();
  });

  it('a closing zone ends both', () => {
    const world = chainWorld({ change: withRaid });
    start(world);
    start(world, 'event.test_raid');
    expect(stop(world, 'shutdown').ok).toBe(true);
    expect(world.of('events.ended').map(({ outcome }) => outcome)).toEqual(['aborted', 'aborted']);
  });
});

function withRaid(content: ContentBundle): ContentBundle {
  const { steps } = content.events!.chains![0]!;
  return {
    ...content,
    events: {
      ...content.events!,
      invasions: [
        {
          id: 'event.test_raid',
          name_key: 'event.test_raid.name',
          zone: WORLD_TEST_ZONE_ID,
          area: 'town',
          target: { x: 20, z: 20 },
          spawn: { center: { x: 60, z: 20 }, radius: 1 },
          announce_s: 1,
          duration_s: 60,
          wave_gap_s: 1,
          wave_interval_s: 10,
          result_s: 2,
          max_alive: 4,
          waves: [{ mobs: [{ mob: 'mob.test_ash_guard', count: 1 }] }],
          contribution: { heal_weight: 1 },
          reward: steps.smoke!.reward,
        },
      ],
    },
  };
}
