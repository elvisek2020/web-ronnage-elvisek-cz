/**
 * M5.1 ZoneEvents (docs/milestones/M5.1.md §7.1, §7.6) against the real simulation, stepped by
 * hand with an injected wall clock (no Colyseus): GM-style actions, `event_state` and system
 * messages, `MobState.eventMob`, the run history, the XP boost (manual vs schedule, expiry), the
 * schedule at its boundary, CLI requests (applied and expired), the drain and a restart.
 * Rewards with real players are covered by zone-room-events.test.ts.
 */
import { EVENT_SYSTEM_KEYS, mobKey, parseEventState, type ServerMessages } from '@ronnage/protocol';
import type { ContentBundle } from '@ronnage/content-schema';
import { createSimulation, GAME_MODULES, type Command, type Simulation } from '@ronnage/sim';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createMetrics, type ServerMetrics } from '../src/metrics';
import {
  createMemoryEventRepository,
  type MemoryEventRepository,
} from '../src/persistence/memory-events';
import { ZoneEvents, type EventsBinding } from '../src/rooms/zone-events';
import { MobState, ZoneState } from '../src/rooms/zone-state';
import { testContent } from './fixtures';
import { counterValue } from './support-room';
import {
  DRILL_ID,
  ELSEWHERE_ID,
  EVENT_ZONE,
  eventsTestContent,
  SATURDAY_MS,
  SLOW_ID,
  WEEKDAY_MS,
  type EventsTestOptions,
} from './support-events';

type Sent = {
  [T in keyof ServerMessages]: { type: T; message: ServerMessages[T] };
}[keyof ServerMessages];

interface Harness {
  readonly sim: Simulation;
  readonly state: ZoneState;
  readonly events: ZoneEvents;
  readonly repository: MemoryEventRepository;
  readonly metrics: ServerMetrics;
  readonly sent: Sent[];
  /** Wall clock = base + sim time + `skew` (tests move it). */
  readonly clock: { base: number; skew: number };
  /** What the host's `isClosed()` answers (a maintenance drain or closed window). */
  readonly zone: { closed: boolean };
  step(count?: number): void;
  /** Steps until `promise` settled (at most `max` ticks). */
  settle<T>(promise: Promise<T>, max?: number): Promise<T>;
  states(kind?: 'invasion' | 'xp_boost'): ServerMessages['event_state'][];
  systems(): ServerMessages['system_msg'][];
}

function harness(
  options: {
    content?: ContentBundle;
    repository?: MemoryEventRepository;
    baseMs?: number;
    scheduleEnabled?: boolean;
    pollIntervalS?: number;
    events?: EventsTestOptions;
  } = {},
): Harness {
  const content = options.content ?? eventsTestContent(options.events);
  const sim = createSimulation({ modules: GAME_MODULES, content, seed: 7, tickMs: 100 });
  const state = new ZoneState({
    zoneId: EVENT_ZONE.id,
    tick: 0,
    playerCount: 0,
    characterCount: 0,
  });
  const repository = options.repository ?? createMemoryEventRepository();
  const metrics = createMetrics();
  const sent: Sent[] = [];
  const clock = { base: options.baseMs ?? WEEKDAY_MS, skew: 0 };
  const now = () => clock.base + sim.clock.nowMs + clock.skew;
  // What ZoneRoom.onMobSpawned does: a MobState per mob entity (events.subscribe marks it).
  sim.bus.on('spawn.mob_spawned', (event) => {
    state.mobs.set(
      mobKey(event.entity),
      new MobState({
        id: event.entity,
        templateId: event.templateId,
        nameKey: '',
        level: 1,
        model: 'boar',
        color: '#000000',
        scale: 1,
        x: event.x,
        z: event.z,
        heading: 0,
        moving: false,
        hpPct: 100,
        dead: false,
        aggressive: true,
        targetId: 0,
        rare: false,
        casting: '',
        castMs: 0,
        eventMob: false,
      }),
    );
  });
  sim.bus.on('spawn.mob_removed', (event) => state.mobs.delete(mobKey(event.entity)));
  const bindings: EventsBinding[] = [];
  const zone = { closed: false };
  const events = new ZoneEvents(
    {
      zoneId: EVENT_ZONE.id,
      content,
      sim,
      state,
      metrics,
      log: pino({ level: 'silent' }),
      repository,
      pollIntervalS: options.pollIntervalS ?? 0,
      scheduleEnabled: options.scheduleEnabled ?? true,
      now,
    },
    {
      broadcast: (type, message) => sent.push({ type, message } as Sent),
      sendToEntity: (_entity, type, message) => {
        sent.push({ type, message } as Sent);
        return true;
      },
      liveBindings: () => bindings,
      enqueue: (command: Command) => sim.enqueue(command),
      setInterval: () => ({ clear: () => {} }),
      isClosed: () => zone.closed,
    },
  );
  events.subscribe();
  const step = (count = 1) => {
    for (let i = 0; i < count; i++) {
      const report = sim.step();
      events.handleTickReport(report);
      events.afterStep();
    }
  };
  return {
    sim,
    state,
    events,
    repository,
    metrics,
    sent,
    clock,
    zone,
    step,
    async settle<T>(promise: Promise<T>, max = 50): Promise<T> {
      let done = false;
      let value: T | undefined;
      void promise.then((result) => {
        done = true;
        value = result;
      });
      for (let i = 0; i < max && !done; i++) {
        await new Promise((resolve) => setImmediate(resolve));
        if (!done) step();
      }
      await new Promise((resolve) => setImmediate(resolve));
      if (!done) throw new Error('promise did not settle');
      return value as T;
    },
    states(kind) {
      return sent
        .filter(
          (entry): entry is Extract<Sent, { type: 'event_state' }> => entry.type === 'event_state',
        )
        .map((entry) => entry.message)
        .filter((message) => kind === undefined || message.kind === kind);
    },
    systems() {
      return sent
        .filter(
          (entry): entry is Extract<Sent, { type: 'system_msg' }> => entry.type === 'system_msg',
        )
        .map((entry) => entry.message);
    },
  };
}

describe('ZoneEvents invasions', () => {
  it('announces, runs and marks event mobs; every event_state is valid', async () => {
    const h = harness();
    await h.events.start();
    const outcome = await h.settle(h.events.startInvasion(DRILL_ID, 'gm', 'gm:Ada'));
    expect(outcome).toEqual({ ok: true, nameKey: `${DRILL_ID}.name` });

    const announced = h.states('invasion')[0];
    expect(announced).toMatchObject({
      id: DRILL_ID,
      kind: 'invasion',
      nameKey: `${DRILL_ID}.name`,
      phase: 'announced',
      wave: 0,
      waves: 1,
    });
    expect(announced?.remainingMs).toBeGreaterThan(0);
    expect(announced?.remainingMs).toBeLessThanOrEqual(1000);
    expect(h.systems()[0]).toEqual({
      i18nKey: EVENT_SYSTEM_KEYS.announced,
      params: { name: `${DRILL_ID}.name`, seconds: 1 },
    });

    h.step(12);
    const running = h.states('invasion').find((s) => s.phase === 'running');
    expect(running).toMatchObject({ phase: 'running', wave: 1, waves: 1, mobsLeft: 2 });
    expect(running?.remainingMs).toBeGreaterThan(119_000);
    expect(h.systems().map((m) => m.i18nKey)).toContain(EVENT_SYSTEM_KEYS.started);
    const mobs = [...h.state.mobs.values()];
    expect(mobs).toHaveLength(2);
    expect(mobs.every((mob) => mob.eventMob)).toBe(true);
    for (const message of h.states()) expect(parseEventState(message)).not.toBeNull();

    await h.events.settled();
    expect(h.repository.runs()).toMatchObject([
      {
        eventId: DRILL_ID,
        kind: 'invasion',
        zoneId: EVENT_ZONE.id,
        startedBy: 'gm:Ada',
        endedAt: null,
      },
    ]);
    expect(await counterValue(h.metrics.eventsStarted, { event: DRILL_ID, source: 'gm' })).toBe(1);
  });

  it('refuses unknown events, events of another zone and a second start', async () => {
    const h = harness();
    await h.events.start();
    expect(h.events.precheck({ kind: 'start', eventId: 'event.nope' })).toEqual({
      ok: false,
      reason: 'unknown_event',
      params: { name: 'event.nope' },
    });
    expect(await h.events.startInvasion(ELSEWHERE_ID, 'gm', 'gm:Ada')).toMatchObject({
      ok: false,
      reason: 'unknown_event',
    });
    expect(h.events.precheck({ kind: 'stop' })).toEqual({ ok: false, reason: 'no_event' });
    await h.settle(h.events.startInvasion(DRILL_ID, 'gm', 'gm:Ada'));
    expect(h.events.precheck({ kind: 'start', eventId: DRILL_ID })).toEqual({
      ok: false,
      reason: 'event_running',
    });
    // The sim decides too (a scheduled start while a GM invasion runs).
    expect(await h.settle(h.events.startInvasion(DRILL_ID, 'schedule', 'schedule'))).toEqual({
      ok: false,
      reason: 'event_running',
    });
  });

  it('stop ends the run (stopped, mobs gone, history) and frees the zone', async () => {
    const h = harness();
    await h.events.start();
    await h.settle(h.events.startInvasion(DRILL_ID, 'gm', 'gm:Ada'));
    h.step(12);
    expect(await h.settle(h.events.stopInvasion('gm', 'gm:Bob'))).toEqual({
      ok: true,
      nameKey: `${DRILL_ID}.name`,
    });
    const last = h.states('invasion').at(-1);
    expect(last).toMatchObject({ phase: 'ended', outcome: 'stopped' });
    expect(h.systems().at(-1)).toEqual({
      i18nKey: EVENT_SYSTEM_KEYS.stopped,
      params: { name: `${DRILL_ID}.name` },
    });
    h.step(2);
    expect(h.state.mobs.size).toBe(0);
    await h.events.settled();
    expect(h.repository.runs()[0]).toMatchObject({
      outcome: 'stopped',
      endedBy: 'gm:Bob',
      wavesTotal: 1,
      wavesCleared: 0,
      rewarded: 0,
    });
    expect(await counterValue(h.metrics.eventsEnded, { event: DRILL_ID, outcome: 'stopped' })).toBe(
      1,
    );
    expect(await h.settle(h.events.stopInvasion('gm', 'gm:Bob'))).toEqual({
      ok: false,
      reason: 'no_event',
    });
    expect((await h.settle(h.events.startInvasion(DRILL_ID, 'cli', 'cli'))).ok).toBe(true);
  });

  it('fails when the time runs out, then ends after the result display', async () => {
    const h = harness();
    await h.events.start();
    await h.settle(h.events.startInvasion(SLOW_ID, 'gm', 'gm:Ada'));
    h.step(25);
    const phases = h.states('invasion').map((s) => s.phase);
    expect(phases).toContain('failure');
    expect(h.states('invasion').find((s) => s.phase === 'failure')).toMatchObject({
      outcome: 'failure',
    });
    expect(h.systems().map((m) => m.i18nKey)).toContain(EVENT_SYSTEM_KEYS.failure);
    h.step(12);
    expect(h.states('invasion').at(-1)?.phase).toBe('ended');
    await h.events.settled();
    expect(h.repository.runs()[0]).toMatchObject({ outcome: 'failure', endedBy: 'sim' });
  });

  it('drain aborts a running invasion (maintenance, no rewards)', async () => {
    const h = harness();
    await h.events.start();
    await h.settle(h.events.startInvasion(DRILL_ID, 'gm', 'gm:Ada'));
    h.events.drain('maintenance');
    h.step();
    expect(h.states('invasion').at(-1)).toMatchObject({ phase: 'ended', outcome: 'aborted' });
    await h.events.settled();
    expect(h.repository.runs()[0]).toMatchObject({ outcome: 'aborted', endedBy: 'maintenance' });
    // Nothing running: a drain does nothing.
    h.events.drain('shutdown');
    h.step();
    expect(h.states('invasion').at(-1)).toMatchObject({ outcome: 'aborted' });
  });

  it('sendJoinState repeats the running invasion and an active boost', async () => {
    const h = harness();
    await h.events.start();
    const joined: Sent[] = [];
    const client = {
      send: (type: keyof ServerMessages, message: unknown) =>
        joined.push({ type, message } as Sent),
    };
    h.events.sendJoinState(client, 'character-1');
    expect(joined).toEqual([]);
    await h.settle(h.events.startInvasion(DRILL_ID, 'gm', 'gm:Ada'));
    await h.settle(h.events.setManualXp(2, 'gm:Ada'));
    h.events.sendJoinState(client, 'character-1');
    expect(joined.map((entry) => entry.message)).toMatchObject([
      { kind: 'invasion', phase: 'announced' },
      { kind: 'xp_boost', phase: 'running', xpFactor: 2, xpSource: 'manual' },
    ]);
  });
});

describe('ZoneEvents XP boost', () => {
  it('manual factor on and off: event_state, system messages, history and the gauge', async () => {
    const h = harness();
    await h.events.start();
    h.step();
    expect(h.states('xp_boost')).toEqual([]);
    expect(await h.settle(h.events.setManualXp(2, 'gm:Ada'))).toEqual({ ok: true, factor: 2 });
    const on = h.states('xp_boost').at(-1);
    expect(on).toMatchObject({ phase: 'running', xpFactor: 2, xpSource: 'manual' });
    expect(on?.remainingMs).toBeGreaterThan(3_590_000);
    expect(h.systems().at(-1)).toEqual({
      i18nKey: EVENT_SYSTEM_KEYS.xpBoostOn,
      params: { factor: 2 },
    });
    expect(await h.metrics.registry.getSingleMetricAsString('ronnage_xp_boost_factor')).toContain(
      'zone="zone.test_bastion"} 2',
    );
    expect(await h.settle(h.events.setManualXp(null, 'cli:ops'))).toEqual({ ok: true });
    expect(h.states('xp_boost').at(-1)).toMatchObject({ phase: 'ended' });
    expect(h.systems().at(-1)).toEqual({ i18nKey: EVENT_SYSTEM_KEYS.xpBoostOff });
    await h.events.settled();
    expect(h.repository.runs()).toMatchObject([
      {
        kind: 'xp_boost',
        xpFactor: 2,
        startedBy: 'gm:Ada',
        outcome: 'stopped',
        endedBy: 'cli:ops',
      },
    ]);
  });

  it('refuses a factor above max_factor and without an events part', async () => {
    const h = harness();
    expect(await h.events.setManualXp(4, 'gm:Ada')).toEqual({
      ok: false,
      reason: 'invalid_factor',
      params: { max: 3 },
    });
    const none = harness({ content: testContent() });
    await none.events.start();
    expect(await none.events.setManualXp(2, 'gm:Ada')).toEqual({
      ok: false,
      reason: 'events_disabled',
    });
    expect(await none.events.startInvasion(DRILL_ID, 'gm', 'gm:Ada')).toEqual({
      ok: false,
      reason: 'events_disabled',
    });
    expect(none.events.precheck({ kind: 'stop' })).toEqual({
      ok: false,
      reason: 'events_disabled',
    });
    none.step(3);
    expect(none.sent).toEqual([]);
  });

  it('the weekend window applies from Saturday 00:00 Prague; manual x1 suppresses it', async () => {
    const h = harness({ baseMs: SATURDAY_MS - 1000, pollIntervalS: 5 });
    await h.events.start();
    h.step();
    expect(h.states('xp_boost')).toEqual([]);
    h.clock.skew = 2000; // past Saturday 00:00
    await h.settle(h.events.poll());
    h.step();
    expect(h.states('xp_boost').at(-1)).toMatchObject({
      phase: 'running',
      xpFactor: 2,
      xpSource: 'schedule',
      endsAt: Date.parse('2026-12-27T23:00:00Z'),
    });
    await h.settle(h.events.setManualXp(1, 'gm:Ada'));
    expect(h.states('xp_boost').at(-1)).toMatchObject({ phase: 'ended' });
    await h.settle(h.events.setManualXp(null, 'gm:Ada'));
    expect(h.states('xp_boost').at(-1)).toMatchObject({ phase: 'running', xpSource: 'schedule' });
  });

  it('a manual boost expires after manual_max_hours (closed as expired)', async () => {
    const h = harness();
    await h.events.start();
    await h.settle(h.events.setManualXp(3, 'gm:Ada'));
    h.clock.skew = 3_600_000 + 1000;
    await h.settle(h.events.poll());
    h.step();
    expect(h.states('xp_boost').at(-1)).toMatchObject({ phase: 'ended' });
    await h.events.settled();
    expect(h.repository.runs()[0]).toMatchObject({ outcome: null, endedBy: 'expired' });
  });
});

describe('ZoneEvents without a poll (EVENTS_POLL_INTERVAL_S=0)', () => {
  it('applies no scheduled window, even when created during it', async () => {
    const h = harness({ baseMs: SATURDAY_MS + 3_600_000, pollIntervalS: 0 });
    await h.events.start();
    h.step(3);
    expect(h.states('xp_boost')).toEqual([]);
    expect(await h.metrics.registry.getSingleMetricAsString('ronnage_xp_boost_factor')).toContain(
      'zone="zone.test_bastion"} 1',
    );
  });

  it('still ends a manual boost at manual_max_hours (checked after every step)', async () => {
    const h = harness({ pollIntervalS: 0 });
    await h.events.start();
    await h.settle(h.events.setManualXp(2, 'gm:Ada'));
    expect(h.states('xp_boost').at(-1)).toMatchObject({ phase: 'running', xpFactor: 2 });
    h.clock.skew = 3_600_000 + 1000;
    h.step(2);
    expect(h.states('xp_boost').at(-1)).toMatchObject({ phase: 'ended' });
    await h.events.settled();
    expect(h.repository.runs()[0]).toMatchObject({ outcome: null, endedBy: 'expired' });
  });
});

describe('ZoneEvents while the zone is closed (maintenance drain or window)', () => {
  it('refuses GM, CLI and scheduled starts with server_closed; reopening allows them again', async () => {
    const repository = createMemoryEventRepository();
    const h = harness({ repository, events: { scheduleAt: '10:01' }, pollIntervalS: 5 });
    await h.events.start();
    h.zone.closed = true;
    expect(h.events.precheck({ kind: 'start', eventId: DRILL_ID })).toEqual({
      ok: false,
      reason: 'server_closed',
    });
    expect(await h.events.startInvasion(DRILL_ID, 'gm', 'gm:Ada')).toEqual({
      ok: false,
      reason: 'server_closed',
    });
    const request = await repository.enqueueRequest(
      { action: 'start', eventId: DRILL_ID, requestedBy: 'cli:ops' },
      new Date(WEEKDAY_MS + 61_000),
    );
    h.clock.skew = 61_000; // the scheduled 10:01 passes while closed
    await h.settle(h.events.poll());
    h.step(3);
    expect(repository.requests().find((r) => r.id === request.id)?.result).toBe('server_closed');
    expect(h.states('invasion')).toEqual([]);
    await h.events.settled();
    expect(repository.runs()).toEqual([]);
    expect(
      await counterValue(h.metrics.eventRequests, { action: 'start', result: 'server_closed' }),
    ).toBe(1);
    // A stop and the XP boost still work while closed.
    expect((await h.settle(h.events.setManualXp(2, 'gm:Ada'))).ok).toBe(true);
    h.zone.closed = false;
    expect((await h.settle(h.events.startInvasion(DRILL_ID, 'gm', 'gm:Ada'))).ok).toBe(true);
  });

  it('a drain also stops a start that was queued before the zone closed', async () => {
    const h = harness();
    await h.events.start();
    const started = h.events.startInvasion(DRILL_ID, 'gm', 'gm:Ada');
    h.zone.closed = true;
    h.events.drain('maintenance');
    expect((await h.settle(started)).ok).toBe(true);
    h.step(2);
    expect(h.states('invasion').map((s) => s.phase)).toEqual(['announced', 'ended']);
    await h.events.settled();
    expect(h.repository.runs()[0]).toMatchObject({ outcome: 'aborted', endedBy: 'maintenance' });
  });
});

describe('ZoneEvents schedule and CLI requests', () => {
  it('starts a scheduled invasion once at its boundary (source schedule)', async () => {
    // Wednesday 10:00 Prague; the drill is scheduled daily at 10:01.
    const h = harness({ events: { scheduleAt: '10:01' }, pollIntervalS: 5 });
    await h.events.start();
    h.clock.skew = 59_000;
    await h.settle(h.events.poll());
    h.step(2);
    expect(h.states('invasion')).toEqual([]);
    h.clock.skew = 61_000;
    await h.settle(h.events.poll());
    h.step(2);
    expect(h.states('invasion')[0]).toMatchObject({ id: DRILL_ID, phase: 'announced' });
    await h.events.settled();
    expect(h.repository.runs()[0]).toMatchObject({ startedBy: 'schedule' });
    expect(
      await counterValue(h.metrics.eventsStarted, { event: DRILL_ID, source: 'schedule' }),
    ).toBe(1);
    // The next poll does not fire it again.
    h.clock.skew = 70_000;
    await h.settle(h.events.poll());
    h.step(2);
    expect(h.states('invasion').filter((s) => s.phase === 'announced')).toHaveLength(1);
  });

  it('a disabled schedule neither starts invasions nor applies windows', async () => {
    const h = harness({
      events: { scheduleAt: '10:01' },
      baseMs: SATURDAY_MS + 10 * 3_600_000,
      scheduleEnabled: false,
    });
    await h.events.start();
    h.clock.skew = 3_600_000;
    await h.settle(h.events.poll());
    h.step(3);
    expect(h.sent).toEqual([]);
  });

  it('applies fresh CLI requests and answers stale ones expired', async () => {
    const repository = createMemoryEventRepository();
    const h = harness({ repository });
    await h.events.start();
    const now = WEEKDAY_MS;
    const stale = await repository.enqueueRequest(
      { action: 'start', eventId: DRILL_ID, requestedBy: 'cli:old' },
      new Date(now - 121_000),
    );
    const start = await repository.enqueueRequest(
      { action: 'start', eventId: DRILL_ID, requestedBy: 'cli:ops' },
      new Date(now),
    );
    const xp = await repository.enqueueRequest(
      { action: 'xp', xpFactor: 9, requestedBy: 'cli:ops' },
      new Date(now),
    );
    await h.settle(h.events.poll());
    expect(repository.requests().map((r) => [r.id, r.result])).toEqual([
      [stale.id, 'expired'],
      [start.id, 'ok'],
      [xp.id, 'invalid_factor'],
    ]);
    await h.events.settled();
    expect(repository.runs()[0]).toMatchObject({ eventId: DRILL_ID, startedBy: 'cli:ops' });
    expect(await counterValue(h.metrics.eventRequests, { action: 'start', result: 'ok' })).toBe(1);
    expect(
      await counterValue(h.metrics.eventRequests, { action: 'start', result: 'expired' }),
    ).toBe(1);

    const stop = await repository.enqueueRequest(
      { action: 'stop', requestedBy: 'cli:ops' },
      new Date(now),
    );
    await h.settle(h.events.poll());
    expect(repository.requests().find((r) => r.id === stop.id)?.result).toBe('ok');
    await h.events.settled();
    expect(repository.runs()[0]).toMatchObject({ outcome: 'stopped', endedBy: 'cli:ops' });
  });

  it('a restart aborts an open invasion row and restores the manual boost', async () => {
    const repository = createMemoryEventRepository();
    const first = harness({ repository });
    await first.events.start();
    await first.settle(first.events.startInvasion(DRILL_ID, 'gm', 'gm:Ada'));
    await first.settle(first.events.setManualXp(1.5, 'gm:Ada'));
    await first.events.settled();
    first.events.dispose(); // the process dies: nothing closes the rows

    const second = harness({ repository });
    await second.events.start();
    second.step();
    const runs = repository.runs();
    expect(runs.find((r) => r.kind === 'invasion')).toMatchObject({
      outcome: 'aborted',
      endedBy: 'server_restart',
    });
    expect(runs.find((r) => r.kind === 'xp_boost')).toMatchObject({ endedAt: null, xpFactor: 1.5 });
    expect(second.states('xp_boost').at(-1)).toMatchObject({
      phase: 'running',
      xpFactor: 1.5,
      xpSource: 'manual',
    });
    // A restart after the boost's end closes it as expired instead.
    const third = harness({ repository, baseMs: WEEKDAY_MS + 2 * 3_600_000 });
    await third.events.start();
    third.step();
    expect(repository.runs().find((r) => r.kind === 'xp_boost')).toMatchObject({
      outcome: null,
      endedBy: 'expired',
    });
    expect(third.states('xp_boost')).toEqual([]);
  });

  it('survives a failing repository (logged, events still work)', async () => {
    const repository = createMemoryEventRepository();
    repository.failNext(new Error('db down'));
    const h = harness({ repository });
    await h.events.start();
    expect((await h.settle(h.events.startInvasion(DRILL_ID, 'gm', 'gm:Ada'))).ok).toBe(true);
  });
});
