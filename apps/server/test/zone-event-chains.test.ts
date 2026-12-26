/**
 * R2.3 (docs/modules/events.md, "Řetěz na serveru"): `ZoneEvents` with a chain against the real simulation, stepped by hand with an
 * injected wall clock: messages, words and history, the handshake with the database, a restart in every place, a closing zone
 * and commands. The rules of the chain itself are tested in the simulation (chains.test.ts).
 */
import { invasionOf } from '@ronnage/content-schema';
import { EVENT_SYSTEM_KEYS, parseEventAftermath, parseEventState } from '@ronnage/protocol';
import { applyDamage, EventMob } from '@ronnage/sim';
import { contextOf, TEST_CHAIN_DRILL_ID, TEST_CHAIN_ID } from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import {
  createMemoryEventRepository,
  type MemoryEventRepository,
} from '../src/persistence/memory-events';
import { CHAIN_CONTENT, chainHarness, type ChainHarness } from './support-event-chains';
import { DRILL_ID, EVENT_ZONE, eventsTestContent, WEEKDAY_MS } from './support-events';
import { counterValue } from './support-room';

const CHAIN = TEST_CHAIN_ID;
const S = 1000;

describe('a chain from the first step to its rest', () => {
  it('starts by a player being there; messages, words, history and metrics', async () => {
    const h = chainHarness();
    await h.events.start();
    const ann = await h.join('ann');
    await h.until(() => h.step() === 'smoke', 5);

    expect(h.messages('event_state')[0]).toMatchObject({
      id: CHAIN,
      kind: 'chain',
      nameKey: 'event.test_chain.name',
      phase: 'announced',
      step: 'smoke',
      remainingMs: 2000,
    });
    expect(h.messages('system_msg')).toEqual([{ i18nKey: 'event.test_chain.smoke.notice' }]);
    await h.until(() => h.phase() === 'running');
    expect(h.messages('event_state').at(-1)).toMatchObject({
      phase: 'running',
      need: 3,
      done: 0,
      out: [],
      mobsLeft: 3,
    });

    // A fire that goes out is no matter of a second: at once, and the part of the one who did it.
    h.douse(ann, 1);
    await h.run(0.1);
    expect(h.messages('event_state').at(-1)).toMatchObject({ done: 1, out: [1] });
    expect(h.messages('event_progress').at(-1)).toEqual({ id: CHAIN, share: 1, eligible: true });
    h.douse(ann, 0, 2);
    await h.until(() => h.step() === 'trail');
    await h.run(0.2);
    expect(h.messages('event_state').find(({ phase }) => phase === 'success')).toMatchObject({
      step: 'smoke',
      need: 3,
      done: 3,
      outcome: 'success',
    });
    expect(h.messages('event_reward')).toEqual([
      expect.objectContaining({ id: CHAIN, nameKey: 'event.test_chain.name', currency: 0 }),
    ]);
    // Nobody hunts: time runs out, then the pause without an aftermath.
    await h.until(() => h.step() === null, 40);
    expect(h.messages('event_state').at(-1)).toMatchObject({
      phase: 'ended',
      step: 'trail',
      outcome: 'failure',
    });
    for (const message of h.messages('event_state')) {
      expect(parseEventState(message)).toEqual(message);
    }

    await h.events.settled();
    const runs = h.repository!.runs();
    expect(
      runs.map((r) => [r.kind, r.step, r.startedBy, r.outcome, r.wavesCleared, r.wavesTotal]),
    ).toEqual([
      ['chain', 'smoke', 'presence', 'success', 3, 3],
      ['chain', 'trail', 'chain', 'failure', 0, 1],
    ]);
    // A server before R2.3 takes open rows for boosts: with this end they are over (migration 0020).
    for (const { startedAt, endsAt } of runs) expect(endsAt).toEqual(startedAt);
    const [row] = await h.repository!.chains();
    expect(row).toMatchObject({ zoneId: EVENT_ZONE.id, chainId: CHAIN, step: null });
    expect(row!.nextAt!.getTime() - (WEEKDAY_MS + h.sim.clock.nowMs)).toBeGreaterThan(50 * S);
    const steps = (step: string, outcome: string) =>
      counterValue(h.metrics.eventChainSteps, { chain: CHAIN, step, outcome });
    expect([await steps('smoke', 'success'), await steps('trail', 'failure')]).toEqual([1, 1]);
    expect(await counterValue(h.metrics.eventsStarted, { event: CHAIN, source: 'presence' })).toBe(
      1,
    );
  });

  it('a lost step pays its part and says so', async () => {
    const h = chainHarness();
    await h.events.start();
    const ann = await h.join('ann');
    await h.until(() => h.phase() === 'running');
    h.douse(ann, 0);
    await h.until(() => h.messages('event_reward').length === 1, 50);
    expect(h.messages('event_reward')[0]).toMatchObject({ xp: 40, partial: true });
    expect(h.messages('event_progress').at(-1)).toMatchObject({ eligible: true });
  });

  it('the store in danger is told at once, an aftermath to everybody and to whoever comes', async () => {
    const h = chainHarness();
    await h.events.start();
    await h.start();
    await h.until(() => h.messages('event_state').some(({ threat }) => threat !== undefined), 90);
    const threats = () => h.messages('event_state').flatMap(({ threat }) => threat ?? []);
    expect(threats()[0]).toEqual({ count: 1, need: 2 });
    await h.until(() => threats().some(({ remainingMs }) => remainingMs !== undefined), 40);
    expect(threats().at(-1)).toEqual({ count: 2, need: 2, remainingMs: 3000 });

    await h.until(() => h.messages('event_aftermath').length === 1);
    const [lasts] = h.messages('event_aftermath');
    expect(lasts).toMatchObject({
      id: CHAIN,
      aftermath: 'smother',
      nameKey: 'event.test_chain.smother.name',
    });
    expect(parseEventAftermath(lasts)).toEqual(lasts);
    expect(h.messages('system_msg').at(-1)).toEqual({ i18nKey: 'event.test_chain.smother.notice' });
    await h.run(5);
    const [mine, ...more] = h.joinState();
    expect(more).toEqual([]);
    expect(mine).toMatchObject({ type: 'event_aftermath', message: { aftermath: 'smother' } });
    expect((mine as { message: { remainingMs: number } }).message.remainingMs).toBeLessThan(
      lasts!.remainingMs!,
    );
    await h.until(() => h.messages('event_aftermath').length === 2, 40);
    expect(h.messages('event_aftermath')[1]).toEqual({ id: CHAIN, aftermath: null });
    expect(h.joinState()).toEqual([]);
  });

  it('whoever comes during a step gets its state and the own part', async () => {
    const h = chainHarness();
    await h.events.start();
    const ann = await h.join('ann');
    await h.until(() => h.phase() === 'running');
    h.douse(ann, 2);
    await h.run(0.1);
    expect(h.joinState('ann').map(({ type }) => type)).toEqual(['event_state', 'event_progress']);
    expect(h.joinState('ben')).toMatchObject([
      { type: 'event_state', message: { step: 'smoke', done: 1, out: [2] } },
    ]);
  });
});

describe('the handshake with the database', () => {
  const won = async (repository: MemoryEventRepository) => {
    const h = chainHarness({ repository });
    await h.events.start();
    const ann = await h.join('ann');
    await h.until(() => h.phase() === 'running');
    return { h, win: () => h.douse(ann, 0, 1, 2) };
  };

  it('the row is written before anybody is paid', async () => {
    const repository = createMemoryEventRepository();
    let release: () => void = () => {};
    const slow = new Promise<void>((resolve) => (release = resolve));
    const { h, win } = await won({
      ...repository,
      saveChain: async (row, now) => {
        if (row.step === 'trail') await slow;
        return repository.saveChain(row, now);
      },
    });
    win();
    await h.run(4);
    expect(h.phase()).toBe('success');
    expect(h.messages('event_reward')).toEqual([]);
    expect((await repository.chains())[0]?.step).toBe('smoke');
    release();
    await h.run(0.4);
    expect(h.messages('event_reward')).toHaveLength(1);
    expect((await repository.chains())[0]?.step).toBe('trail');
    expect(h.step()).toBe('trail');
  });

  it('a database that does not answer holds nobody up for ever; the poll stores it later', async () => {
    const repository = createMemoryEventRepository();
    let isDown = false;
    const { h, win } = await won({
      ...repository,
      saveChain: (row, now) =>
        isDown ? Promise.reject(new Error('db down')) : repository.saveChain(row, now),
    });
    isDown = true;
    win();
    await h.run(9);
    expect(h.messages('event_reward')).toEqual([]);
    await h.run(2);
    expect(h.messages('event_reward')).toHaveLength(1);
    expect(h.step()).toBe('trail');
    expect((await repository.chains())[0]?.step).toBe('smoke');
    const saves = (result: string) => counterValue(h.metrics.eventChainSaves, { result });
    expect([await saves('failed'), await saves('timeout')]).toEqual([1, 1]);

    isDown = false;
    await h.events.poll();
    expect((await repository.chains())[0]?.step).toBe('trail');
  });

  it('works without a repository', async () => {
    const h = chainHarness({ repository: null });
    await h.events.start();
    const ann = await h.join('ann');
    await h.until(() => h.phase() === 'running');
    h.douse(ann, 0, 1, 2);
    await h.until(() => h.step() === 'trail', 4);
  });
});

describe('a restart', () => {
  /** Plays the first process up to `play`, then a second one `outageS` later on the same database. */
  async function restart(
    play: (h: ChainHarness) => Promise<void>,
    outageS: number,
  ): Promise<ChainHarness> {
    const repository = createMemoryEventRepository();
    const first = chainHarness({ repository });
    await first.events.start();
    await play(first);
    await first.events.settled();
    first.events.dispose(); // The process dies: nobody closes anything.
    const second = chainHarness({
      repository,
      baseMs: WEEKDAY_MS + first.sim.clock.nowMs + outageS * S,
    });
    await second.events.start();
    await second.run(0.2);
    return second;
  }

  it.each(['announced', 'running'] as const)(
    'in a step that was %s: it begins again for whoever is there, the open row is aborted',
    async (phase) => {
      const h = await restart(async (first) => {
        await first.join('ann');
        await first.until(() => first.phase() === phase);
      }, 30);
      expect(h.repository!.runs()).toMatchObject([
        { kind: 'chain', step: 'smoke', outcome: 'aborted', endedBy: 'server_restart' },
      ]);
      await h.run(5);
      expect(h.step()).toBeNull();
      await h.join('ben');
      await h.until(() => h.step() === 'smoke', 2);
      expect(h.phase()).toBe('announced');
      await h.events.settled();
      expect(h.repository!.runs().at(-1)).toMatchObject({ step: 'smoke', startedBy: 'restart' });
    },
  );

  it('after the write of a decided step: the next one, and nobody is paid for the old one again', async () => {
    const h = await restart(async (first) => {
      const ann = await first.join('ann');
      await first.until(() => first.phase() === 'running');
      first.douse(ann, 0, 1, 2);
      await first.until(() => first.phase() === 'success', 1);
    }, 10);
    await h.join('ann');
    await h.until(() => h.step() === 'trail', 3);
    expect(h.messages('event_reward')).toEqual([]);
  });

  it('too long ago: it rests', async () => {
    const h = await restart(async (first) => {
      await first.join('ann');
      await first.until(() => first.step() === 'smoke');
    }, 200);
    expect((await h.repository!.chains())[0]?.step).toBeNull();
  });

  it('in an aftermath: what is left of it and of the pause', async () => {
    const h = await restart(async (first) => {
      await first.start();
      await first.until(() => first.messages('event_aftermath').length === 1, 150);
    }, 10);
    expect(h.messages('event_aftermath')).toHaveLength(1);
    const { remainingMs } = h.messages('event_aftermath')[0]!;
    expect(remainingMs).toBeGreaterThan(17 * S);
    expect(remainingMs).toBeLessThanOrEqual(20 * S);
    await h.join('ann');
    await h.run(30);
    expect(h.step()).toBeNull();
    await h.until(() => h.step() === 'smoke', 30);
  });

  it('rows that cannot be read hold the chain until a poll reads them', async () => {
    const repository = createMemoryEventRepository();
    let isDown = true;
    const h = chainHarness({
      repository: {
        ...repository,
        chains: (zone) => (isDown ? Promise.reject(new Error('db down')) : repository.chains(zone)),
      },
    });
    await h.events.start();
    await h.join('ann');
    await h.run(6);
    expect(h.step()).toBeNull();
    isDown = false;
    await h.events.poll();
    await h.until(() => h.step() === 'smoke', 6);
  });

  it('a row of a chain that left the content is left alone', async () => {
    const repository = createMemoryEventRepository();
    const gone = { zoneId: EVENT_ZONE.id, chainId: 'event.gone', aftermath: null, nextAt: null };
    await repository.saveChain({ ...gone, step: 'fog' }, new Date(WEEKDAY_MS));
    const h = chainHarness({ repository });
    await h.events.start();
    await h.run(1);
    expect(h.commands.some(({ type }) => type === 'events.chain_restore')).toBe(false);
    expect(await repository.chains()).toHaveLength(1);
  });
});

describe('a closing zone', () => {
  it('ends the run without a reward, keeps the step fresh in its row, and goes on when it is cancelled', async () => {
    const h = chainHarness();
    await h.events.start();
    const ann = await h.join('ann');
    await h.until(() => h.phase() === 'running');
    h.douse(ann, 0);
    await h.run(8);
    h.zone.closed = true;
    h.events.drain('maintenance');
    await h.run(0.2);
    expect(h.step()).toBeNull();
    await h.events.settled();
    expect(h.repository!.runs()).toMatchObject([{ outcome: 'aborted', endedBy: 'maintenance' }]);
    const [row] = await h.repository!.chains();
    expect(row?.step).toBe('smoke');
    expect(WEEKDAY_MS + h.sim.clock.nowMs - row!.updatedAt.getTime()).toBeLessThan(S);
    await h.run(5);
    expect(h.step()).toBeNull();
    expect(h.messages('event_reward')).toEqual([]);
    h.zone.closed = false;
    await h.until(() => h.step() === 'smoke', 3);
  });

  it('nothing starts by itself while it is closed', async () => {
    const h = chainHarness();
    await h.events.start();
    await h.run(0.2);
    h.zone.closed = true;
    h.events.drain('maintenance');
    await h.join('ann');
    await h.run(6);
    expect(h.step()).toBeNull();
    expect((await h.start()).ok).toBe(false);
  });
});

describe('commands', () => {
  it('start and stop by the id, beside an invasion; without an id the invasion goes first', async () => {
    const h = chainHarness();
    await h.events.start();
    expect(await h.start()).toEqual({ ok: true, nameKey: 'event.test_chain.name' });
    expect(await h.start()).toEqual({ ok: false, reason: 'event_running' });
    expect((await h.start(DRILL_ID)).ok).toBe(true);
    const raid = invasionOf(CHAIN_CONTENT.events, DRILL_ID)!.name_key;
    expect(await h.stop()).toEqual({ ok: true, nameKey: raid });
    expect(h.step()).toBe('smoke');
    expect(await h.stop()).toEqual({ ok: true, nameKey: 'event.test_chain.name' });
    expect(h.messages('system_msg').at(-1)).toEqual({
      i18nKey: EVENT_SYSTEM_KEYS.stopped,
      params: { name: 'event.test_chain.name' },
    });
    expect(await h.stop()).toEqual({ ok: false, reason: 'no_event' });
    await h.events.settled();
    expect(
      h.repository!.runs().map(({ kind, startedBy, endedBy }) => [kind, startedBy, endedBy]),
    ).toEqual([
      ['chain', 'gm:Ada', 'gm:Ada'],
      ['invasion', 'gm:Ada', 'gm:Ada'],
    ]);
  });

  it('the CLI starts the drill and stops it by its id', async () => {
    const h = chainHarness();
    await h.events.start();
    const ask = async (action: 'start' | 'stop') => {
      const by = { eventId: TEST_CHAIN_DRILL_ID, requestedBy: 'cli:ops' };
      const now = new Date(WEEKDAY_MS + h.sim.clock.nowMs);
      const { id } = await h.repository!.enqueueRequest({ action, ...by }, now);
      const polled = h.events.poll();
      await h.run(0.3);
      await polled;
      return h.repository!.requests().find((request) => request.id === id)?.result;
    };
    expect(await ask('start')).toBe('ok');
    expect(h.step()).toBe('spark');
    expect(await ask('stop')).toBe('ok');
    expect(await ask('stop')).toBe('no_event');
    await h.events.settled();
    expect(h.repository!.runs()).toMatchObject([
      {
        eventId: TEST_CHAIN_DRILL_ID,
        startedBy: 'cli:ops',
        outcome: 'stopped',
        endedBy: 'cli:ops',
      },
    ]);
  });
});

it('without a chain in the zone nothing is asked of the database or the simulation', async () => {
  const repository = createMemoryEventRepository();
  const calls: string[] = [];
  const h = chainHarness({
    content: eventsTestContent(),
    repository: {
      ...repository,
      chains: (zone) => {
        calls.push('chains');
        return repository.chains(zone);
      },
    },
  });
  await h.events.start();
  await h.run(1);
  h.events.drain('maintenance');
  await h.run(0.5);
  expect(calls).toEqual([]);
  expect(h.commands.filter(({ type }) => type.startsWith('events.chain'))).toEqual([]);
});

describe('what the independent check broke', () => {
  const down = () => Promise.reject(new Error('db down'));

  it('a second try never writes an old state over a newer one, also of the other chain', async () => {
    const repository = createMemoryEventRepository();
    const db = { isDown: false, gate: null as Promise<void> | null };
    const h = chainHarness({
      repository: {
        ...repository,
        saveChain: async (row, now) => {
          await db.gate;
          return db.isDown ? down() : repository.saveChain(row, now);
        },
      },
    });
    await h.events.start();
    db.isDown = true;
    // Both rows fail: the chain that rests again, and the drill that runs.
    await h.start();
    await h.stop(CHAIN);
    await h.start(TEST_CHAIN_DRILL_ID);
    await h.run(0.5);
    db.isDown = false;
    let release: () => void = () => {};
    db.gate = new Promise((resolve) => (release = resolve));
    const polled = h.events.poll();
    await h.run(0.2);
    // While the first row is on its way the drill is over.
    await h.stop(TEST_CHAIN_DRILL_ID);
    release();
    await polled;
    await h.events.settled();
    const rows = await repository.chains();
    expect(rows.map(({ chainId, step }) => [chainId, step])).toEqual([
      [CHAIN, null],
      [TEST_CHAIN_DRILL_ID, null],
    ]);
  });

  it('a write that got through at the second try answers the step: it pays at once, nobody speaks of a timeout', async () => {
    const repository = createMemoryEventRepository();
    let fails = 0;
    const h = chainHarness({
      repository: {
        ...repository,
        saveChain: (row, now) => (fails-- > 0 ? down() : repository.saveChain(row, now)),
      },
    });
    await h.events.start();
    const ann = await h.join('ann');
    await h.until(() => h.phase() === 'running');
    await h.events.settled();
    fails = 1;
    h.douse(ann, 0, 1, 2);
    await h.run(4);
    expect(h.messages('event_reward')).toEqual([]);
    await h.events.poll();
    await h.run(0.3);
    expect(h.messages('event_reward')).toHaveLength(1);
    await h.run(12);
    expect(h.messages('event_reward')).toHaveLength(1);
    const saves = (result: string) => counterValue(h.metrics.eventChainSaves, { result });
    expect([await saves('failed'), await saves('timeout')]).toEqual([1, 0]);
  });

  it('polls while a slow write is under way count nothing twice', async () => {
    const repository = createMemoryEventRepository();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const calls: unknown[] = [];
    const h = chainHarness({
      repository: {
        ...repository,
        saveChain: async (row, now) => {
          calls.push(row);
          await gate;
          return repository.saveChain(row, now);
        },
      },
    });
    await h.events.start();
    await h.start();
    const polled = h.events.poll();
    await h.run(0.3);
    release();
    await polled;
    await h.run(0.1);
    expect(calls).toHaveLength(1);
    expect(await counterValue(h.metrics.eventChainSaves, { result: 'saved' })).toBe(1);
  });

  it('whoever comes while another chain runs hears of the aftermath that lasts', async () => {
    const h = chainHarness();
    await h.events.start();
    await h.start();
    await h.until(() => h.messages('event_aftermath').length === 1, 150);
    await h.start(TEST_CHAIN_DRILL_ID);
    expect(h.step()).toBe('spark');
    expect(h.joinState().map(({ type }) => type)).toEqual(['event_state', 'event_aftermath']);
  });

  it('an invasion and a chain started in the same tick: each knows who called it', async () => {
    const h = chainHarness();
    await h.events.start();
    const answers = [
      h.events.startInvasion(CHAIN, 'cli', 'cli:ops'),
      h.events.startInvasion(DRILL_ID, 'schedule', 'schedule'),
    ];
    await h.run(0.1);
    expect((await Promise.all(answers)).every(({ ok }) => ok)).toBe(true);
    await h.events.settled();
    expect(
      h
        .repository!.runs()
        .map(({ kind, startedBy }) => [kind, startedBy])
        .sort(),
    ).toEqual([
      ['chain', 'cli:ops'],
      ['invasion', 'schedule'],
    ]);
  });

  it('two rewards that came while nobody was connected are both told', async () => {
    const h = chainHarness();
    await h.events.start();
    const ann = await h.join('ann');
    await h.until(() => h.phase() === 'running');
    h.zone.hasClients = false;
    h.douse(ann, 0, 1, 2);
    await h.until(() => h.step() === 'trail' && h.phase() === 'running');
    for (const mob of contextOf(h.sim).world.query(EventMob)) {
      applyDamage(contextOf(h.sim), mob, 10_000, ann);
    }
    await h.until(() => h.step() === null, 10);
    await h.run(0.5);
    expect(h.messages('event_reward')).toEqual([]);
    const rewards = () => h.joinState('ann').filter(({ type }) => type === 'event_reward');
    expect(rewards()).toHaveLength(2);
    expect(rewards()).toHaveLength(0);
  });

  it('a second crash after a late return begins the step again: the outage counts, not the age of the step', async () => {
    const repository = createMemoryEventRepository();
    // `max_age_s` is 100.
    const row = { zoneId: EVENT_ZONE.id, chainId: CHAIN, aftermath: null, nextAt: null };
    await repository.saveChain({ ...row, step: 'trail' }, new Date(WEEKDAY_MS - 80 * S));
    const first = chainHarness({ repository });
    await first.events.start();
    await first.join('ben');
    await first.until(() => first.phase() === 'running', 10);
    await first.run(20);
    await first.events.settled();
    first.events.dispose();
    const second = chainHarness({ repository, baseMs: WEEKDAY_MS + first.sim.clock.nowMs + 5 * S });
    await second.events.start();
    await second.join('eve');
    await second.until(() => second.step() !== null, 10);
    expect(second.step()).toBe('trail');
  });

  it('a clock that was wrong for a while keeps no chain asleep longer than its pause', async () => {
    const repository = createMemoryEventRepository();
    const first = chainHarness({ repository });
    await first.events.start();
    first.zone.skewMs = 365 * 24 * 3600 * S;
    await first.start();
    await first.until(() => first.messages('event_aftermath').length === 1, 150);
    await first.events.settled();
    first.events.dispose();
    const second = chainHarness({ repository, baseMs: WEEKDAY_MS + first.sim.clock.nowMs });
    await second.events.start();
    await second.run(0.2);
    expect(second.messages('event_aftermath')[0]!.remainingMs).toBeLessThanOrEqual(30 * S);
    await second.join('ann');
    await second.until(() => second.step() === 'smoke', 70);
  });
});
