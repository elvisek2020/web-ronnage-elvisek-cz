/**
 * M5.1 (docs/milestones/M5.1.md §4.3, §7.6): the events CLI on the memory repository with a fixed
 * clock and time zone: argument parsing, `status` (manual vs scheduled boost, next invasion),
 * request + wait flow (ok, refused, expired, timeout, --wait 0), content pre-validation, history,
 * exit codes, operator labels and database errors without parameters.
 */
import {
  EventsContentSchema,
  type ContentBundle,
  type EventChain,
  type EventsContent,
} from '@ronnage/content-schema';
import { TEST_TIDE } from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import {
  EVENTS_USAGE,
  EXIT_ERROR,
  EXIT_OK,
  EXIT_USAGE,
  normalizeEventId,
  parseEventsArgs,
  parseFactor,
  runEventsCli,
  WAIT_POLL_MS,
  type EventsCliDeps,
} from '../src/cli/events-command';
import type { EventRequestResult } from '../src/events/types';
import {
  createMemoryEventRepository,
  type MemoryEventRepository,
} from '../src/persistence/memory-events';
import { TEST_EPOCH_MS } from './support-http';

const ID = '1234abcd-0000-4000-8000-000000000001';
const HOUR_MS = 3_600_000;

/** TEST_EPOCH_MS = Sunday 2026-12-20 13:00 Prague: the weekend window is on. */
const EVENTS: EventsContent = EventsContentSchema.parse({
  timezone: 'Europe/Prague',
  invasions: [],
  xp_boost: {
    max_factor: 3,
    manual_max_hours: 72,
    windows: [
      {
        id: 'weekend',
        factor: 2,
        from: { day: 'sat', time: '00:00' },
        to: { day: 'mon', time: '00:00' },
      },
    ],
  },
  schedule: { invasions: [{ event: 'event.ashen_raid', days: ['sat', 'sun'], at: '19:00' }] },
});
// A minimal invasion so `start` pre-validation knows `event.ashen_raid` and `event.gate_drill`.
const CONTENT = {
  events: {
    ...EVENTS,
    invasions: ['event.ashen_raid', 'event.gate_drill'].map(
      (id) => ({ id }) as EventsContent['invasions'][number],
    ),
  },
};

interface ServerSim {
  /** Answer of the "server" to the next request (null = never answers). */
  answer: EventRequestResult | null;
  /** Polls before the server answers. */
  afterPolls: number;
}

function cli(
  options: {
    repository?: MemoryEventRepository;
    content?: EventsCliDeps['content'];
    worldClockOffsetMs?: number;
    scheduleEnabled?: boolean;
  } = {},
) {
  const repository = options.repository ?? createMemoryEventRepository({ generateId: () => ID });
  let nowMs = TEST_EPOCH_MS;
  const out: string[] = [];
  const err: string[] = [];
  const server: ServerSim = { answer: 'ok', afterPolls: 2 };
  let polls = 0;
  const sleeps: number[] = [];
  const deps = {
    repository,
    content: options.content === undefined ? CONTENT : options.content,
    now: () => nowMs,
    out: (text: string) => void out.push(text),
    err: (text: string) => void err.push(text),
    timeZone: 'Europe/Prague',
    worldClockOffsetMs: options.worldClockOffsetMs ?? 0,
    ...(options.scheduleEnabled !== undefined ? { scheduleEnabled: options.scheduleEnabled } : {}),
    async sleep(ms: number) {
      sleeps.push(ms);
      nowMs += ms;
      polls += 1;
      if (server.answer !== null && polls >= server.afterPolls) {
        for (const pending of await repository.pendingRequests(10)) {
          await repository.completeRequest(pending.id, server.answer, new Date(nowMs));
        }
      }
    },
  };
  return {
    repository,
    server,
    sleeps,
    advance(ms: number) {
      nowMs += ms;
    },
    async run(...argv: string[]) {
      out.length = 0;
      err.length = 0;
      polls = 0;
      const code = await runEventsCli(argv, deps);
      return { code, out: out.join(''), err: err.join('') };
    },
  };
}

describe('argument parsing', () => {
  it('normalises event ids and parses factors', () => {
    expect(normalizeEventId('ashen_raid')).toBe('event.ashen_raid');
    expect(normalizeEventId('event.gate_drill')).toBe('event.gate_drill');
    expect(normalizeEventId('Bad Id')).toBeNull();
    expect(normalizeEventId('event.')).toBeNull();
    expect(parseFactor('off')).toBeNull();
    expect(parseFactor('2')).toBe(2);
    expect(parseFactor('1,5')).toBe(1.5);
    expect(parseFactor('1.5')).toBe(1.5);
    expect(parseFactor('1.55')).toBeUndefined();
    expect(parseFactor('0.5')).toBeUndefined();
    expect(parseFactor('11')).toBeUndefined();
    expect(parseFactor('lots')).toBeUndefined();
  });

  it('builds commands with defaults and the operator label', () => {
    expect(parseEventsArgs(['status'])).toEqual({
      ok: true,
      command: { kind: 'status', json: false },
    });
    expect(parseEventsArgs(['start', 'gate_drill', '--wait', '0', '--operator', 'ops'])).toEqual({
      ok: true,
      command: {
        kind: 'start',
        eventId: 'event.gate_drill',
        waitS: 0,
        operator: 'cli:ops',
        json: false,
      },
    });
    expect(parseEventsArgs(['xp', 'off'])).toMatchObject({
      ok: true,
      command: { kind: 'xp', factor: null, waitS: 15, operator: 'cli' },
    });
    expect(parseEventsArgs(['history', '--limit', '5', '--json'])).toEqual({
      ok: true,
      command: { kind: 'history', limit: 5, json: true },
    });
    expect(parseEventsArgs(['--help'])).toEqual({ ok: true, command: { kind: 'help' } });
  });

  it('refuses malformed input', () => {
    for (const argv of [
      [],
      ['dance'],
      ['start'],
      ['start', 'a', 'b'],
      ['start', 'Bad Id'],
      ['stop', 'Not An Id'],
      ['stop', 'a', 'b'],
      ['xp'],
      ['xp', '0'],
      ['status', '--wait', '3'],
      ['stop', '--wait', '-1'],
      ['stop', '--wait', '301'],
      ['history', '--limit', '0'],
      ['status', '--operator', 'bad label'],
      ['status', '--nope'],
    ]) {
      expect(parseEventsArgs(argv).ok, argv.join(' ')).toBe(false);
    }
  });
});

describe('runEventsCli', () => {
  it('prints the usage for help and exits 2 on a usage error', async () => {
    const tool = cli();
    expect(await tool.run('help')).toEqual({ code: EXIT_OK, out: EVENTS_USAGE, err: '' });
    const bad = await tool.run('dance');
    expect(bad.code).toBe(EXIT_USAGE);
    expect(bad.err).toContain('unknown command: dance');
    expect(bad.err).toContain('Usage: events');
  });

  it('status: nothing open, the scheduled weekend boost and the next invasion', async () => {
    const tool = cli();
    const result = await tool.run('status');
    expect(result.code).toBe(EXIT_OK);
    expect(result.out).toBe(
      [
        'invasion: none',
        'manual xp boost: none',
        'scheduled xp boost: weekend x2 until 2026-12-20T23:00:00Z (2026-12-21 00:00:00 CET)',
        'effective xp factor: x2 (schedule)',
        'next scheduled invasion: event.ashen_raid at 2026-12-20T18:00:00Z (2026-12-20 19:00:00 CET)',
        'unhandled requests: 0',
        '',
      ].join('\n'),
    );
  });

  it('status: a schedule disabled on the server shows no window and no next invasion', async () => {
    const tool = cli({ scheduleEnabled: false });
    const result = await tool.run('status');
    expect(result.out).toBe(
      [
        'invasion: none',
        'manual xp boost: none',
        'scheduled xp boost: schedule disabled on the server',
        'effective xp factor: x1',
        'next scheduled invasion: schedule disabled on the server',
        'unhandled requests: 0',
        '',
      ].join('\n'),
    );
    const json = JSON.parse((await tool.run('status', '--json')).out) as Record<string, unknown>;
    expect(json).toMatchObject({
      scheduleEnabled: false,
      scheduledXpBoost: null,
      nextInvasion: null,
      effectiveXpFactor: 1,
      effectiveXpSource: null,
    });
  });

  it('status: an open invasion and a manual boost win over the schedule (JSON too)', async () => {
    const tool = cli();
    const now = new Date(TEST_EPOCH_MS);
    await tool.repository.startRun(
      {
        eventId: 'event.gate_drill',
        kind: 'invasion',
        zoneId: 'zone.greenhollow',
        startedBy: 'gm:Ada',
      },
      now,
    );
    await tool.repository.startRun(
      {
        eventId: 'xp_boost',
        kind: 'xp_boost',
        zoneId: 'zone.greenhollow',
        startedBy: 'cli:ops',
        xpFactor: 1,
        endsAt: new Date(TEST_EPOCH_MS + 72 * HOUR_MS),
      },
      now,
    );
    await tool.repository.enqueueRequest({ action: 'stop', requestedBy: 'cli' }, now);
    const text = await tool.run('status');
    expect(text.out).toContain('invasion: open 1234abcd event.gate_drill, started by gm:Ada');
    expect(text.out).toContain('manual xp boost: x1 until 2026-12-23T12:00:00Z');
    expect(text.out).toContain('effective xp factor: x1 (manual)');
    expect(text.out).toContain('unhandled requests: 1');

    const json = await tool.run('status', '--json');
    const parsed = JSON.parse(json.out) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      effectiveXpFactor: 1,
      effectiveXpSource: 'manual',
      pendingRequests: 1,
      scheduledXpBoost: { windowId: 'weekend', factor: 2 },
      nextInvasion: { eventId: 'event.ashen_raid', at: '2026-12-20T18:00:00.000Z' },
      invasion: { eventId: 'event.gate_drill', startedBy: 'gm:Ada' },
      manualXpBoost: { xpFactor: 1, expired: false },
    });
  });

  it('status: an expired manual boost no longer counts; unreadable content is reported', async () => {
    const tool = cli({ content: null });
    await tool.repository.startRun(
      {
        eventId: 'xp_boost',
        kind: 'xp_boost',
        zoneId: 'zone.greenhollow',
        startedBy: 'gm:Ada',
        xpFactor: 3,
        endsAt: new Date(TEST_EPOCH_MS - 1000),
      },
      new Date(TEST_EPOCH_MS - HOUR_MS),
    );
    const result = await tool.run('status');
    expect(result.out).toContain('expired at 2026-12-20T11:59:59Z (the server closes it)');
    expect(result.out).toContain('scheduled xp boost: unknown (content bundle not readable)');
    expect(result.out).toContain('effective xp factor: x1\n');
    expect(result.out).toContain('next scheduled invasion: unknown');
  });

  it('start waits for the server answer (ok) and records the operator', async () => {
    const tool = cli();
    const result = await tool.run('start', 'gate_drill', '--operator', 'ops');
    expect(result).toEqual({ code: EXIT_OK, out: 'ok: event.gate_drill announced\n', err: '' });
    expect(tool.sleeps.every((ms) => ms === WAIT_POLL_MS)).toBe(true);
    expect(tool.repository.requests()).toMatchObject([
      { action: 'start', eventId: 'event.gate_drill', requestedBy: 'cli:ops', result: 'ok' },
    ]);
  });

  it('start of an unknown event (readable content) is a usage error and enqueues nothing', async () => {
    const tool = cli();
    const result = await tool.run('start', 'event.dragon_party');
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.err).toContain('unknown event event.dragon_party');
    expect(tool.repository.requests()).toEqual([]);
    const disabled = await cli({ content: {} }).run('start', 'gate_drill');
    expect(disabled.code).toBe(EXIT_USAGE);
    expect(disabled.err).toContain('no events part');
  });

  it('start without readable content is not pre-validated (the server decides)', async () => {
    const tool = cli({ content: null });
    tool.server.answer = 'unknown_event';
    const result = await tool.run('start', 'event.dragon_party');
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.err).toBe('refused: unknown_event\n');
  });

  it('a refused or expired request exits 1 with the result', async () => {
    const tool = cli();
    tool.server.answer = 'no_event';
    expect(await tool.run('stop')).toEqual({
      code: EXIT_ERROR,
      out: '',
      err: 'refused: no_event\n',
    });
    tool.server.answer = 'expired';
    expect((await tool.run('stop')).err).toBe('refused: expired\n');
  });

  it('no answer within --wait is exit 1 and the request stays queued', async () => {
    const tool = cli();
    tool.server.answer = null;
    const result = await tool.run('stop', '--wait', '2');
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.err).toBe(
      'queued 1, no answer within 2 s (is the server running? EVENTS_POLL_INTERVAL_S)\n',
    );
    expect(tool.sleeps).toHaveLength(4);
    expect(tool.repository.requests()[0]?.handledAt).toBeNull();
  });

  it('--wait 0 only enqueues', async () => {
    const tool = cli();
    const result = await tool.run('xp', '2', '--wait', '0');
    expect(result).toEqual({
      code: EXIT_OK,
      out: 'queued 1 (not waiting for the server)\n',
      err: '',
    });
    expect(tool.sleeps).toEqual([]);
    const json = await tool.run('xp', 'off', '--wait', '0', '--json');
    expect(JSON.parse(json.out)).toMatchObject({ id: 2, action: 'xp', xpFactor: null });
  });

  it('xp: ok texts, factor above the content max is a usage error', async () => {
    const tool = cli();
    expect((await tool.run('xp', '1,5')).out).toBe('ok: manual xp factor x1.5\n');
    expect((await tool.run('xp', 'off')).out).toBe(
      'ok: manual xp boost off (back to the schedule)\n',
    );
    const tooHigh = await tool.run('xp', '4');
    expect(tooHigh.code).toBe(EXIT_USAGE);
    expect(tooHigh.err).toContain('between 1 and 3');
    // Without content only the wire bound applies.
    expect((await cli({ content: null }).run('xp', '4')).code).toBe(EXIT_OK);
  });

  it('R2.3: a chain starts like an invasion; stop takes an id or nothing', async () => {
    const chains = [{ id: 'event.foreign_fire' }] as unknown as EventsContent['chains'];
    const tool = cli({ content: { events: { ...CONTENT.events, chains } } });
    const { repository } = tool;
    const run = (...argv: string[]) => tool.run(...argv);
    expect(await run('start', 'foreign_fire')).toMatchObject({
      code: EXIT_OK,
      out: 'ok: event.foreign_fire announced\n',
    });
    expect((await run('start', 'nope')).err).toContain('event.gate_drill, event.foreign_fire');
    expect((await run('stop', 'foreign_fire')).out).toBe('ok: event.foreign_fire stopped\n');
    expect((await run('stop')).out).toBe('ok: event stopped\n');
    expect((await run('stop', 'a', 'b')).code).toBe(EXIT_USAGE);
    expect(repository.requests().map(({ action, eventId }) => [action, eventId])).toEqual([
      ['start', 'event.foreign_fire'],
      ['stop', 'event.foreign_fire'],
      ['stop', null],
    ]);
  });

  it('R2.3: status shows where the chains are, history which step a run was', async () => {
    const tool = cli();
    const { repository } = tool;
    const run = (...argv: string[]) => tool.run(...argv);
    const now = new Date(TEST_EPOCH_MS);
    const row = { zoneId: 'zone.a', aftermath: null, nextAt: null };
    await repository.saveChain({ ...row, chainId: 'event.a', step: 'smoke' }, now);
    const resting = { ...row, chainId: 'event.b', step: null };
    const at = (hours: number) => new Date(TEST_EPOCH_MS + hours * HOUR_MS);
    await repository.saveChain(
      { ...resting, aftermath: { id: 'quiet_night', until: at(1) }, nextAt: at(2) },
      now,
    );
    await repository.saveChain({ ...resting, chainId: 'event.c', nextAt: at(-1) }, now);
    const { out } = await run('status');
    expect(out).toContain('chain event.a: step smoke since 2026-12-20T12:00:00Z\n');
    expect(out).toMatch(
      /chain event\.b: resting, aftermath quiet_night until 2026-12-20T13:00:00Z .*, no start by itself before 2026-12-20T14:00:00Z/,
    );
    expect(out).toContain('chain event.c: resting, may start any time\n');
    const status = await run('status', '--json');
    expect((JSON.parse(status.out) as { chains: unknown[] }).chains).toHaveLength(3);

    await repository.startRun(
      { eventId: 'event.a', kind: 'chain', zoneId: 'zone.a', startedBy: 'chain', step: 'smoke' },
      now,
    );
    expect((await run('history')).out).toContain('event.a/smoke');
    expect(JSON.parse((await run('history', '--json')).out)).toMatchObject([{ step: 'smoke' }]);
  });

  it('P5: status says how long a chain waits for its window of the tide, by the clock of the world', async () => {
    const chain = {
      id: 'event.a',
      zone: 'zone.a',
      start_tide: { phase: 'ebb', from_s: 240, to_s: 360 },
    } as unknown as EventChain;
    const plain: EventChain = { ...chain, id: 'event.plain', zone: 'zone.b' };
    const PERIOD_S = 1488;
    const content = {
      events: { ...EVENTS, chains: [chain, plain] },
      zones: { 'zone.a': { tide: TEST_TIDE }, 'zone.b': {} } as unknown as ContentBundle['zones'],
    };
    /** So far into a tide. */
    const at = async (s: number, chains: 'stored' | 'new') => {
      const aheadMs = s * 1000 - (TEST_EPOCH_MS % (PERIOD_S * 1000)) + PERIOD_S * 1000;
      const tool = cli({ content, worldClockOffsetMs: aheadMs });
      const row = { zoneId: 'zone.a', chainId: 'event.a', step: null, aftermath: null };
      if (chains === 'stored')
        await tool.repository.saveChain({ ...row, nextAt: null }, new Date(TEST_EPOCH_MS));
      return {
        text: (await tool.run('status')).out,
        json: (await tool.run('status', '--json')).out,
      };
    };
    expect((await at(120, 'new')).text).toContain(
      'chain event.a: never started, its window of the tide opens in 2m\n',
    );
    const open = await at(300, 'stored');
    expect(open.text).toContain('event.a: resting, its window of the tide is open for 1m\n');
    expect(JSON.parse(open.json)).toMatchObject({
      tideWindows: [{ chainId: 'event.a', isOpen: true, ms: 60_000 }],
    });
    expect((await at(360, 'stored')).text).toContain('opens in 22m 48s');
  });

  it('history: table and JSON, newest first', async () => {
    const tool = cli();
    expect((await tool.run('history')).out).toBe('no event runs\n');
    const started = await tool.repository.startRun(
      {
        eventId: 'event.gate_drill',
        kind: 'invasion',
        zoneId: 'zone.greenhollow',
        startedBy: 'schedule',
      },
      new Date(TEST_EPOCH_MS),
    );
    await tool.repository.endRun(
      started.run.id,
      {
        outcome: 'success',
        endedBy: 'sim',
        wavesTotal: 1,
        wavesCleared: 1,
        contributors: 2,
        rewarded: 2,
      },
      new Date(TEST_EPOCH_MS + 60_000),
    );
    const table = await tool.run('history');
    expect(table.out.split('\n')[0]).toMatch(/^ID\s+KIND\s+EVENT\s+STARTED_AT/);
    expect(table.out.split('\n')[1]?.split(/\s+/)).toEqual([
      '1234abcd',
      'invasion',
      'event.gate_drill',
      '2026-12-20T12:00:00Z',
      'schedule',
      '2026-12-20T12:01:00Z',
      'success',
      '1/1',
      '2',
      '2',
    ]);
    const json = await tool.run('history', '--json');
    expect(JSON.parse(json.out)).toMatchObject([{ id: ID, outcome: 'success', rewarded: 2 }]);
  });

  it('database errors exit 1 without parameters', async () => {
    const repository = createMemoryEventRepository();
    const tool = cli({ repository });
    repository.failNext(new Error('connection refused'));
    expect(await tool.run('history')).toEqual({
      code: EXIT_ERROR,
      out: '',
      err: 'error: connection refused\n',
    });
  });

  it('prints database strings terminal-safe', async () => {
    const tool = cli();
    await tool.repository.startRun(
      {
        eventId: 'event.gate_drill',
        kind: 'invasion',
        zoneId: 'zone.greenhollow',
        startedBy: 'gm:\u001b[31mEvil',
      },
      new Date(TEST_EPOCH_MS),
    );
    const result = await tool.run('status');
    expect(result.out).not.toContain('\u001b');
  });
});
