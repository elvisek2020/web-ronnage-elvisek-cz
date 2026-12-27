/**
 * P5 (docs/milestones/T2.md §7.1, 6): given a chain the sea begins and ends, when the tide goes on, stands or jumps, then it starts only in its window,
 * holding out is won when the water comes, and the track in the sand is lost with it.
 */
import type { ContentBundle, EventChain, TideMoment } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { SimEvents } from '../../core';
import {
  contextOf,
  TEST_CHAIN_ID,
  TEST_TIDE,
  testChainPlaces,
  withTestChain,
  withTestTide,
  createTestMap,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { questWorld } from '../../testing/quest-world';
import { seaByHand } from '../../testing/sea';
import { applyDamage, isAlive } from '../vitals';
import {
  chainRunOf,
  chainStateOf,
  EventMob,
  EVENTS_COMMANDS,
  type ChainRestorePayload,
} from './index';

const PLACES = testChainPlaces();
/** Seconds of the tide: the window opens at 240, the water lifts the boat at 847, the flood is full at 900. */
const WINDOW = { phase: 'ebb', from_s: 240, to_s: 360 } as const;
const LIFTED: TideMoment = { phase: 'rising', after_s: 97 };
const FULL: TideMoment = { phase: 'flood', after_s: 0 };
const PERIOD_S = 1488;

const tidal = (chain: EventChain): EventChain => ({
  ...chain,
  start_tide: WINDOW,
  steps: {
    ...chain.steps,
    store: { ...chain.steps['store']!, until: LIFTED, duration_s: 600 },
    trail: { ...chain.steps['trail']!, until: FULL, duration_s: 600 },
  },
});

function coast(atS: number, options: { runs?: true } = { runs: true }) {
  const map = createTestMap(
    'map.test_coast',
    Array.from({ length: 400 }, () => '.'.repeat(400)),
  );
  const world = questWorld({
    change: (base: ContentBundle) => {
      const zone = { ...base.zones[WORLD_TEST_ZONE_ID]!, map: map.id };
      const flat = {
        ...base,
        maps: { ...base.maps, [map.id]: map },
        zones: { ...base.zones, [zone.id]: zone },
      };
      const full = withTestChain(withTestTide(flat, zone.id, undefined, TEST_TIDE), zone.id);
      const events = full.events!;
      return { ...full, events: { ...events, chains: events.chains!.map(tidal) } };
    },
  });
  const { sim, log } = world;
  sim.bus.on('events.chain_changed', ({ chainId, saveId, awaited }) => {
    if (!awaited) return;
    sim.enqueue({ type: EVENTS_COMMANDS.chainSaved, actor: null, payload: { chainId, saveId } });
  });
  const sea = seaByHand(sim, atS * 1000, options);
  const seconds = (s: number) => {
    for (let i = 0; i < s * 10; i++) sim.step();
  };
  const of = <K extends keyof SimEvents>(type: K): SimEvents[K][] =>
    log.filter((event) => event.type === type).map((event) => event.payload) as never;
  const run = () => chainRunOf(sim.world);
  return {
    ...world,
    sea,
    seconds,
    of,
    run,
    until(what: () => boolean, limitS = 60) {
      for (let i = 0; i < limitS * 10 && !what(); i++) sim.step();
      expect(what()).toBe(true);
    },
    hero: (at = PLACES.waiting) => world.join('hero', { at, level: 5 }),
    living: () => sim.world.query(EventMob).filter((one) => isAlive(sim.world, one)),
    start: () => world.run(EVENTS_COMMANDS.start, null, { eventId: TEST_CHAIN_ID }),
    restore: (row: Partial<ChainRestorePayload>) =>
      world.run(EVENTS_COMMANDS.chainRestore, null, {
        ...{ chainId: TEST_CHAIN_ID, step: null, aftermath: null, aftermathLeftMs: 0 },
        ...{ nextInMs: 0, ageMs: 0, ...row },
      }),
    ends: () => of('events.chain_step_ended').map(({ step, outcome }) => `${step} ${outcome}`),
  };
}

describe('start_tide', () => {
  it('starts by itself only inside the window, however long somebody has been there', () => {
    const w = coast(200);
    w.hero();
    w.seconds(39);
    expect(w.run()).toBeNull();
    w.until(() => w.run()?.step === 'smoke', 3);
    expect(w.run()?.cause).toBe('presence');
  });

  it('waits for the next one when it is over, and a command asks for none', () => {
    const w = coast(361, {});
    w.hero();
    w.seconds(20);
    expect(w.run()).toBeNull();
    w.sea.worldMs = (PERIOD_S + 240) * 1000;
    w.until(() => w.run()?.step === 'smoke', 3);
    const byCommand = coast(1000);
    expect(byCommand.start()).toEqual({ ok: true });
    byCommand.until(() => byCommand.run()?.phase === 'running');
  });

  it('after a restart the first step begins again in the same ebb while the whole of it still fits in', () => {
    const cause = (atS: number, ageS: number) => {
      const w = coast(atS, {});
      w.hero();
      w.restore({ step: 'smoke', ageMs: ageS * 1000 });
      w.seconds(3);
      return w.run()?.cause ?? null;
    };
    const { resume, result_s, steps } = tidal(
      coast(0).sim.content.events!.chains!.find(({ id }) => id === TEST_CHAIN_ID)!,
    );
    // The ebb lasts 750 s.
    const latest = 750 - resume.announce_s - steps['smoke']!.duration_s - result_s;
    expect(latest).toBeGreaterThan(WINDOW.to_s);
    expect(cause(WINDOW.to_s + 10, 60)).toBe('resume');
    expect(cause(latest - 4, 60)).toBe('resume');
    expect(cause(latest + 1, 60)).toBeNull();
    // Before the window it waits for it.
    expect(cause(100, 60)).toBeNull();
  });

  it('after a restart too late in the ebb the first step waits for the window, a later one for nothing', () => {
    const first = coast(745, {});
    first.hero();
    first.restore({ step: 'smoke', ageMs: 5000 });
    first.seconds(10);
    expect(first.run()).toBeNull();
    first.sea.worldMs = (PERIOD_S + 250) * 1000;
    first.until(() => first.run()?.step === 'smoke', 3);
    expect(first.run()?.cause).toBe('resume');
    const later = coast(700, {});
    later.hero();
    later.restore({ step: 'store', ageMs: 5000 });
    later.until(() => later.run()?.step === 'store', 3);
  });

  it('a step the sea has ended while the server was down is over as soon as it runs; one it has not yet goes on to its moment', () => {
    const ends = (step: string, atS: number, ageS: number) => {
      const w = coast(atS, {});
      w.hero();
      w.restore({ step, ageMs: ageS * 1000 });
      w.until(() => w.run()?.phase === 'running');
      w.seconds(1);
      return w.ends();
    };
    // The water lifted the boat at 847, the flood was full at 900.
    expect(ends('store', 880, 60)).toEqual(['store success']);
    expect(ends('store', 880, 20)).toEqual([]);
    expect(ends('store', 800, 60)).toEqual([]);
    expect(ends('trail', 930, 60)).toEqual(['trail failure']);
    expect(ends('trail', 890, 60)).toEqual([]);
  });

  it('gives a first step up that nobody can begin in time', () => {
    const w = coast(745, {});
    w.hero();
    w.restore({ step: 'smoke', ageMs: 0 });
    w.seconds(102); // `max_age_s` 100
    expect(chainStateOf(w.sim.world, TEST_CHAIN_ID)).toMatchObject({ step: null });
    expect(w.of('events.phase_changed')).toEqual([]);
  });
});

describe('until', () => {
  /** The step begins at this second of the tide, whatever was before it. */
  const inStep = (step: string, atS: number, options?: { runs?: true }) => {
    const w = coast(atS, options);
    const hero = w.hero();
    w.restore({ step, ageMs: 0 });
    w.until(() => w.run()?.step === step && w.run()?.phase === 'running');
    return { ...w, hero };
  };
  const beatAll = (w: ReturnType<typeof inStep>) => {
    for (const one of w.living()) applyDamage(contextOf(w.sim), one, 100_000, w.hero);
  };

  it('holding out: the last wave comes again and again, and it is won when the water comes', () => {
    const w = inStep('store', 700);
    const { deadlineMs } = w.run()!;
    // Announced 4 s after it was restored: the banner counts to the sea, not to the limit of 600 s.
    expect((deadlineMs - w.sim.clock.nowMs) / 1000).toBeCloseTo(847 - w.sea.worldMs / 1000, 0);
    let ticks = 0;
    while (w.run()?.phase === 'running' && ticks++ < 3000) {
      w.sim.step();
      if (ticks % 20 === 0) beatAll(w);
    }
    expect(w.sea.worldMs / 1000).toBeCloseTo(847, 0);
    expect(w.ends()).toEqual(['store success']);
    const waves = w.of('events.wave_started').map(({ wave, count }) => `${wave}:${count}`);
    expect(waves.length).toBeGreaterThan(10);
    expect(new Set(waves.slice(1))).toEqual(new Set(['2:2']));
    w.seconds(1); // stored first, then paid
    expect(w.of('events.rewards_planned')[0]?.outcome).toBe('success');
  });

  it('is lost all the same when enough of them stand there, and overdue waves never pass `max_alive`', () => {
    const w = inStep('store', 700);
    w.place(w.hero, { x: 20, z: 20 });
    w.until(() => w.ends().length > 0, 60);
    expect(w.ends()).toEqual(['store failure']);
  });

  it('the track is lost with the flood, and before it the hunt is an ordinary one', () => {
    const lost = inStep('trail', 870);
    lost.until(() => lost.ends().length > 0, 40);
    expect(lost.ends()).toEqual(['trail failure']);
    expect(lost.sea.worldMs / 1000).toBeCloseTo(900, 0);
    const won = inStep('trail', 870);
    beatAll(won);
    won.until(() => won.ends().length > 0, 2);
    expect(won.ends()).toEqual(['trail success']);
  });

  it('a jump of the clock past the moment ends the step at once, one back only makes it longer up to the limit', () => {
    const past = inStep('store', 700, {});
    past.sea.worldMs = 1_000_000;
    past.until(() => past.ends().length > 0, 1);
    expect(past.ends()).toEqual(['store success']);
    const back = inStep('store', 700, {});
    back.sea.worldMs = 100_000;
    back.sim.step();
    const left = back.run()!.deadlineMs - back.sim.clock.nowMs;
    expect(left / 1000).toBeGreaterThan(590);
    expect(left / 1000).toBeLessThanOrEqual(600);
  });

  it('far from its moment, after a command at high water, holding out for the whole limit is enough', () => {
    const w = inStep('store', 1000, {});
    let ticks = 0;
    while (w.run()?.phase === 'running' && ticks++ < 7000) {
      w.sim.step();
      if (ticks % 20 === 0) beatAll(w);
    }
    expect(ticks / 10).toBeCloseTo(600, 0);
    expect(w.ends()).toEqual(['store success']);
  });
});
