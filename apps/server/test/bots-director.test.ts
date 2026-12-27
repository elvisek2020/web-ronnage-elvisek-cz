/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §2–§4): the plan of the bots with an injected clock and the
 * in-memory repository: the hours of the life, every end of a load test, the slots and the cap.
 */
import type { BotsContent } from '@ronnage/content-schema';
import { BOTS_LIMITS, PROTOCOL_VERSION } from '@ronnage/protocol';
import type { BotsSyncRequest } from '@ronnage/protocol/bots-service';
import { characterNameKey } from '@ronnage/shared';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANCHOR_AWAY_MS,
  type BotsDirectorDeps,
  createBotsDirector,
  LEAVE_GRACE_MS,
  loadStepsOf,
  PLACE_KEPT_MS,
} from '../src/bots/director';
import type { BotsDirector, BotsLifeWish, ZoneBotsView } from '../src/bots/types';
import { CharacterDeletionGate } from '../src/characters/presence-gate';
import { createMetrics } from '../src/metrics';
import { createMemoryBotRepository, type MemoryBotRepository } from '../src/persistence';
import { TEST_BOTS } from './support-bots';
import { TEST_ZONE, testContent } from './fixtures';
import { counterValue, gaugeValue } from './support-room';

const HASH = '0123456789abcdef';
/** Wednesday 23 December 2026, 19:00 in Prague. */
const START = Date.UTC(2026, 11, 23, 18, 0);
const MINUTE = 60_000;
const ANCHOR = { characterId: 'admin-character', name: 'Správkyně' };
const ANCHOR_AT = { x: 60, z: 140 };

let nowMs: number;
let repository: MemoryBotRepository;
let metrics: ReturnType<typeof createMetrics>;
let director: BotsDirector;
let changes: string[];
let loopP99Ms: number;
/** What the tests of a new start give the director. */
let extra: () => Partial<BotsDirectorDeps> = () => ({});

async function newDirector(
  rules: BotsContent = TEST_BOTS,
  logger = pino({ level: 'silent' }),
): Promise<BotsDirector> {
  const created = createBotsDirector({
    repository,
    tokens: {
      issueBot: (accountId, ttlS) => Promise.resolve({ token: `t:${accountId}`, expiresInS: ttlS }),
    },
    content: testContent(),
    rules,
    zoneId: TEST_ZONE.id,
    contentHash: HASH,
    serverVersion: '20261223.2000',
    budgetMs: 100,
    metrics,
    logger,
    now: () => nowMs,
    ...extra(),
    meters: {
      loop: () => ({ read: () => ({ p99Ms: loopP99Ms, maxMs: loopP99Ms }), stop: () => {} }),
      process: () => ({ read: () => ({ cpuPct: 30, rssMb: 400 }) }),
    },
  });
  await created.start();
  return created;
}

beforeEach(async () => {
  nowMs = START;
  loopP99Ms = 1;
  changes = [];
  repository = createMemoryBotRepository();
  metrics = createMetrics();
  director = await newDirector();
  director.subscribe((change) => changes.push(change));
});

const call = (request: Partial<BotsSyncRequest> = {}) =>
  director.sync({
    instance: '00000000-0000-4000-8000-000000000001',
    version: '20261223.2000',
    protocolVersion: PROTOCOL_VERSION,
    contentHash: HASH,
    bots: [],
    errors: [],
    ...request,
  });

const wish = (over: Partial<BotsLifeWish> = {}): BotsLifeWish => ({
  on: true,
  count: 10,
  hours: null,
  regions: [],
  endsAt: null,
  ...over,
});

const seen = (over: Partial<ZoneBotsView> = {}): ZoneBotsView => ({
  online: 0,
  players: 1,
  anchor: ANCHOR_AT,
  closed: false,
  ...over,
});

/** Lives through `ms` second by second: the room ticks and observes, the service calls. */
async function live(
  ms: number,
  {
    view = {},
    tickMs = 5,
    service = true,
  }: { view?: Partial<ZoneBotsView>; tickMs?: number; service?: boolean } = {},
) {
  for (const endMs = nowMs + ms; nowMs < endMs;) {
    nowMs += 1000;
    for (let i = 0; i < 10; i++) director.stepped(tickMs);
    if (service && nowMs % 2000 === 0) call();
    director.observe(seen({ online: director.plan().count, ...view }));
    await Promise.resolve();
  }
}

const startLoad = async (count = 50, minutes = 15) => {
  call();
  return director.startLoad({ count, minutes }, ANCHOR, 'gm:Správkyně');
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('life', () => {
  it('stands until somebody changes it, also over a restart', async () => {
    expect(director.plan()).toEqual({ mode: 'off', count: 0 });
    expect(await director.setLife(wish({ regions: ['heath', 'heath'] }), 'gm:A')).toEqual({
      ok: true,
    });
    expect(director.plan()).toEqual({ mode: 'life', count: 10, regions: ['heath'] });
    expect(changes).toEqual(['plan']);
    expect(await gaugeValue(metrics.bots.wanted, {})).toBe(10);
    expect(await gaugeValue(metrics.bots.mode, { mode: 'life' })).toBe(1);

    director = await newDirector();
    expect(director.plan()).toMatchObject({ mode: 'life', count: 10 });
    expect(repository.changedBy()).toBe('gm:A');
  });

  it.each([
    // Hours, UTC instants just before and at the change, wanted bots at both.
    [
      'a day',
      { from: 8, to: 23 },
      Date.UTC(2026, 11, 23, 21, 59),
      Date.UTC(2026, 11, 23, 22),
      10,
      0,
    ],
    [
      'over midnight',
      { from: 20, to: 2 },
      Date.UTC(2026, 11, 24, 0, 59),
      Date.UTC(2026, 11, 24, 1),
      10,
      0,
    ],
    [
      'until midnight',
      { from: 18, to: 24 },
      Date.UTC(2026, 11, 23, 22, 59),
      Date.UTC(2026, 11, 23, 23),
      10,
      0,
    ],
    // Summer time begins 28 March 2027 at 2:00 (= 1:00 UTC): 3:00 comes right after 1:59.
    [
      'spring gap',
      { from: 3, to: 5 },
      Date.UTC(2027, 2, 28, 0, 59),
      Date.UTC(2027, 2, 28, 1),
      0,
      10,
    ],
    // It ends 31 October 2027 at 3:00 (= 1:00 UTC): 2:00-2:59 comes twice.
    [
      'autumn, second hour',
      { from: 0, to: 3 },
      Date.UTC(2027, 9, 31, 1, 59),
      Date.UTC(2027, 9, 31, 2),
      10,
      0,
    ],
  ])('keeps the hours: %s', async (_name, hours, before, at, countBefore, countAt) => {
    await director.setLife(wish({ hours }), 'gm:A');
    nowMs = before;
    expect(director.plan().count).toBe(countBefore);
    nowMs = at;
    // The service asks, no room is needed: the first one in after a restart may be a bot.
    expect(call().plan).toMatchObject({ mode: 'life', count: countAt });
    expect(director.status().life).toMatchObject({ on: true, awake: countAt > 0 });
  });

  it('ends by itself and stays off after a restart', async () => {
    await director.setLife(wish({ endsAt: new Date(START + 60 * MINUTE) }), 'gm:A');
    nowMs += 59 * MINUTE;
    expect(director.status().life.remainingMs).toBe(MINUTE);
    expect(director.plan().count).toBe(10);
    nowMs += MINUTE;
    // Nobody is wanted, but they go home one by one: „off“ would throw them out at once.
    expect(director.plan()).toEqual({ mode: 'life', count: 0, regions: [] });
    expect(director.status().life).toMatchObject({ on: false, remainingMs: null });
    await settled();
    expect(repository.changedBy()).toBe('clock');
    nowMs += LEAVE_GRACE_MS;
    expect(director.plan()).toEqual({ mode: 'off', count: 0 });
    expect((await newDirector()).plan().mode).toBe('off');
  });

  it('lets bots leave slowly after the clock or a lower number, at once after a stop', async () => {
    await director.setLife(wish({ count: 2 }), 'gm:A');
    const ids: string[] = [];
    for (const slot of [0, 1]) {
      const session = await director.session(slot);
      if (session.ok) ids.push(session.session.characterId);
    }
    const [first = '', second = ''] = ids;
    await director.setLife(wish({ count: 1 }), 'gm:A');
    expect(director.admits(second, 0)).toBe(false);
    expect([first, second].map((id) => director.mayStay(id))).toEqual([true, true]);
    nowMs += LEAVE_GRACE_MS;
    expect([first, second].map((id) => director.mayStay(id))).toEqual([true, false]);

    await director.setLife(wish({ on: false }), 'gm:A');
    expect(director.mayStay(first)).toBe(true);
    expect(director.plan()).toMatchObject({ mode: 'life', count: 0 });
    director.observe(seen({ online: 1 }));
    // Switched off already, but somebody is still here.
    expect(await director.halt('all', 'gm:A')).toEqual({ ok: true });
    expect(director.plan().mode).toBe('off');
    expect(director.mayStay(first)).toBe(false);
    director.observe(seen({ online: 0 }));
    expect(await director.halt('all', 'gm:A')).toEqual({ ok: false, reason: 'bots_not_running' });
  });

  it('a stop wins over a wish that is still being written, in the database too', async () => {
    const wished = director.setLife(wish(), 'gm:A');
    const stopped = director.halt('life', 'gm:B');
    expect(director.plan().mode).toBe('off');
    expect(await stopped).toEqual({ ok: true });
    await wished;
    await settled();
    expect(director.plan().mode).toBe('off');
    expect((await repository.life())?.on).toBe(false);
  });

  it('changes nothing when the wish cannot be stored, but always stops', async () => {
    await director.setLife(wish(), 'gm:A');
    repository.failing = true;
    expect(await director.setLife(wish({ count: 40 }), 'gm:A')).toEqual({
      ok: false,
      reason: 'error',
    });
    expect(director.plan().count).toBe(10);
    expect(await director.halt('life', 'gm:A')).toEqual({ ok: true });
    expect(director.plan().mode).toBe('off');
    await settled();
    repository.failing = false;
    nowMs += 10_000;
    director.plan(); // The write is tried again.
    await settled();
    expect((await repository.life())?.on).toBe(false);
  });
});

describe('people come first', () => {
  const see = (players: number) => director.observe(seen({ players, online: 0 }));
  const count = () => director.plan().count;

  it('the bots fill what the people leave of the wanted number', async () => {
    await director.setLife(wish({ count: 30 }), 'gm:A');
    expect(count()).toBe(30); // Nobody has been seen yet.
    see(3);
    expect(count()).toBe(27);
    expect(call().plan).toMatchObject({ mode: 'life', count: 27 });
    see(4);
    expect(count()).toBe(26);
    // More people than the number: nobody is turned away, there are only no bots.
    see(41);
    expect(count()).toBe(0);
    expect(director.status()).toMatchObject({ wanted: 0, kept: 0, life: { count: 30, on: true } });
  });

  it('who drops, comes back or looks at another character moves no bot', async () => {
    await director.setLife(wish({ count: 30 }), 'gm:A');
    see(3);
    changes.length = 0;
    for (const players of [2, 3, 0, 1, 3, 2]) {
      nowMs += MINUTE;
      see(players);
      expect(count()).toBe(27);
    }
    expect(changes).toEqual([]);
    // Two are here since then, the place of the third one is kept for a while.
    expect(director.status().kept).toBe(1);
    nowMs += PLACE_KEPT_MS - MINUTE;
    see(2);
    expect(count()).toBe(28);
    expect(director.status().kept).toBe(0);
    expect(changes).toEqual(['plan']);
  });

  it('gives the places back step by step, each after its own calm while', async () => {
    await director.setLife(wish({ count: 10 }), 'gm:A');
    see(5);
    nowMs += MINUTE;
    see(3);
    nowMs += MINUTE;
    see(1);
    expect(count()).toBe(5);
    nowMs = START + PLACE_KEPT_MS;
    see(1);
    expect(count()).toBe(7);
    nowMs += MINUTE;
    see(1);
    expect(count()).toBe(9);
  });

  it('a bot that makes room leaves by itself, like after a lower number', async () => {
    await director.setLife(wish({ count: 2 }), 'gm:A');
    const session = await director.session(1);
    const id = session.ok ? session.session.characterId : '';
    see(1);
    expect(count()).toBe(1);
    expect(director.mayStay(id)).toBe(true);
    nowMs += LEAVE_GRACE_MS;
    expect(director.mayStay(id)).toBe(false);
  });

  it('a load test does not count people', async () => {
    see(4);
    await startLoad(10);
    await live(90_000, { view: { players: 4 } });
    expect(director.plan()).toMatchObject({ mode: 'load', count: 5 });
  });
});

describe('starting again', () => {
  /** Characters the room says are in the world. */
  let present: Set<string>;
  let paused: number;
  /** What happens while the director waits. */
  let meanwhile: () => void;
  let gate: CharacterDeletionGate;
  const ids = async () => (await repository.profiles()).map(({ characterId }) => characterId);

  beforeEach(async () => {
    present = new Set();
    paused = 0;
    meanwhile = () => {};
    gate = new CharacterDeletionGate(() => nowMs);
    gate.attach(() => ({ isCharacterPresent: (id) => present.has(id), enteredAtMs: () => null }));
    extra = () => ({ gate, pause });
    director = await newDirector();
    director.subscribe((change) => changes.push(change));
    await director.setLife(wish({ count: 3 }), 'gm:A');
    for (const slot of [0, 1, 2]) await director.session(slot);
    changes.length = 0;
  });
  afterEach(() => {
    extra = () => ({});
  });
  const pause = () => {
    paused++;
    meanwhile();
    return Promise.resolve();
  };

  it('everybody leaves first, then every slot has a new character and the life goes on', async () => {
    const before = await repository.profiles();
    for (const { characterId } of before) present.add(characterId);
    call();
    const old = before.map(({ characterId }) => characterId);
    meanwhile = () => {
      expect(director.plan()).toEqual({ mode: 'off', count: 0 });
      expect(director.status().resetting).toBe(true);
      expect(old.map((id) => director.mayStay(id))).toEqual([false, false, false]);
      present.delete([...present][0] ?? '');
      nowMs += 100;
      // The service hears it, or it would send them all back at once.
      if (present.size === 0 && paused > 5) expect(call().plan.mode).toBe('off');
    };
    const reset = director.reset();
    expect(await director.reset()).toEqual({ ok: false, reason: 'bots_reset_running' });
    expect(await director.startLoad({ count: 5, minutes: 5 }, ANCHOR, 'gm:A')).toMatchObject({
      reason: 'bots_reset_running',
    });
    expect(await reset).toEqual({ ok: true, count: 3 });
    expect(paused).toBe(6);

    const after = await repository.profiles();
    expect(after.map(({ slot, accountId, name }) => [slot, accountId, name])).toEqual(
      before.map(({ slot, accountId, name }) => [slot, accountId, name]),
    );
    const fresh = after.map(({ characterId }) => characterId);
    expect(new Set([...old, ...fresh]).size).toBe(6);
    expect(director.plan()).toMatchObject({ mode: 'life', count: 3 });
    expect(director.status().resetting).toBe(false);
    // The old character may not come back, its last transaction is still one of a bot.
    expect(director.admits(old[0]!, 0)).toBe(false);
    expect(gate.isDeletedSince(old[0]!, nowMs - 1000)).toBe(true);
    expect([old[0]!, fresh[0]!, 'player'].map((id) => director.isBot(id))).toEqual([
      true,
      true,
      false,
    ]);
    expect(director.admits(fresh[0]!, 0)).toBe(true);
    const session = await director.session(1);
    expect(session.ok && session.session.characterId).toBe(fresh[1]);
  });

  it('waits for no further call of the service after one in the same millisecond', async () => {
    call();
    meanwhile = () => (nowMs += 100);
    const reset = director.reset();
    expect(call().plan.mode).toBe('off');
    expect(await reset).toEqual({ ok: true, count: 3 });
    expect(paused).toBe(0);
  });

  it('changes nothing when somebody stays in the world, or the database is away', async () => {
    const before = await ids();
    present.add(before[2]!);
    expect(await director.reset()).toEqual({ ok: false, reason: 'bots_reset_busy' });
    expect(paused * 100).toBeLessThan(8_000);
    expect(await ids()).toEqual(before);
    expect(director.plan()).toMatchObject({ mode: 'life', count: 3 });
    expect(gate.isDeletedSince(before[0]!, 0)).toBe(false);

    present.clear();
    vi.spyOn(repository, 'restart').mockRejectedValueOnce(new Error('gone away'));
    expect(await director.reset()).toEqual({ ok: false, reason: 'error' });
    expect(await ids()).toEqual(before);
    expect(director.admits(before[0]!, 0)).toBe(true);
    expect(director.status().resetting).toBe(false);
  });

  it('asks the database who they are when its answer was lost after the change', async () => {
    const before = await ids();
    const restart = repository.restart.bind(repository);
    vi.spyOn(repository, 'restart').mockImplementationOnce(async (...args) => {
      await restart(...args);
      throw new Error('connection terminated');
    });
    expect(await director.reset()).toEqual({ ok: false, reason: 'error' });
    const after = await ids();
    expect(after.some((id) => before.includes(id))).toBe(false);
    const session = await director.session(0);
    expect(session.ok && session.session.characterId).toBe(after[0]);
    expect(director.admits(before[0]!, 0)).toBe(false);
  });

  it('works with the life switched off, never during a load test', async () => {
    await director.halt('life', 'gm:A');
    const before = await ids();
    expect(await director.reset()).toEqual({ ok: true, count: 3 });
    expect((await ids()).some((id) => before.includes(id))).toBe(false);
    expect(director.plan().mode).toBe('off');
    await startLoad(5, 5);
    expect(await director.reset()).toEqual({ ok: false, reason: 'bots_load_running' });
    expect(director.plan().mode).toBe('load');
  });
});

describe('a stop that waits to be written', () => {
  it('is not forgotten when a later change could not be written either', async () => {
    await director.setLife(wish({ count: 50 }), 'gm:A');
    repository.failing = true;
    expect(await director.halt('life', 'gm:A')).toEqual({ ok: true });
    expect((await director.setLife(wish({ count: 5 }), 'gm:A')).ok).toBe(false);
    repository.failing = false;
    nowMs += 10_000;
    director.plan();
    await settled();
    expect((await repository.life())?.on).toBe(false);
    expect((await newDirector()).plan().mode).toBe('off');
  });

  it('gives way to a newer wish that was written', async () => {
    await director.setLife(wish({ count: 50 }), 'gm:A');
    repository.failing = true;
    await director.halt('life', 'gm:A');
    repository.failing = false;
    expect(await director.setLife(wish({ count: 5 }), 'gm:A')).toEqual({ ok: true });
    nowMs += 10_000;
    director.plan();
    await settled();
    expect(await repository.life()).toMatchObject({ on: true, count: 5 });
  });
});

describe('slots', () => {
  it('get their character once and keep it', async () => {
    await director.setLife(wish({ count: 3 }), 'gm:A');
    const answers = await Promise.all([0, 1, 1].map((slot) => director.session(slot)));
    const sessions = answers.map((answer) => (answer.ok ? answer.session : null));
    expect(new Set(sessions.map((session) => session?.characterId)).size).toBe(2);
    expect(sessions[1]?.accessToken).toBe(sessions[2]?.accessToken);
    expect(sessions[0]).toMatchObject({ expiresInS: 60, name: expect.any(String) as string });

    director = await newDirector();
    const again = await director.session(1);
    expect(again.ok && again.session.characterId).toBe(sessions[1]?.characterId);
    expect(director.slotOf(sessions[1]?.characterId ?? '')).toBe(1);
    expect(director.slotOf('nobody')).toBeNull();
  });

  it('take another name when a player has it', async () => {
    await director.setLife(wish({ count: 2 }), 'gm:A');
    const first = await director.session(0);
    const taken = createMemoryBotRepository();
    if (first.ok) taken.takenNames.add(characterNameKey(first.session.name));
    repository = taken;
    const other = await newDirector();
    await other.setLife(wish({ count: 2 }), 'gm:A');
    const second = await other.session(0);
    expect(second.ok && first.ok && second.session.name !== first.session.name).toBe(true);
  });

  describe('with written names', () => {
    const spare = ['Mrkvous', 'Bubla', 'Šupin'];
    const own = Array.from(
      { length: BOTS_LIMITS.maxBots },
      (_, i) => `Bot${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}`,
    );
    const rules = (names: string[]): BotsContent => ({
      ...TEST_BOTS,
      roster: { ...TEST_BOTS.roster, names },
    });
    const written = rules([...own, ...spare]);
    const names = async () => (await repository.profiles()).map((profile) => profile.name);
    const COUNT = 4;
    /** Bots of the time before the list, with names from the seed. */
    async function oldBots() {
      await director.setLife(wish({ count: COUNT }), 'gm:A');
      for (let slot = 0; slot < COUNT; slot++) await director.session(slot);
      return repository.profiles();
    }

    it('renames the old bots at the start, once, and nothing else about them', async () => {
      const before = await oldBots();
      // A player has the name of slot 2, so that bot gets a spare one.
      repository.takenNames.add(characterNameKey(own[2]!));
      const rename = vi.spyOn(repository, 'rename');
      director = await newDirector(written);
      const expected = [own[0], own[1], 'Šupin', own[3]];
      expect(await repository.profiles()).toEqual(
        before.map((profile, slot) => ({ ...profile, name: expected[slot] })),
      );
      const session = await director.session(1);
      expect(session.ok && session.session).toMatchObject({
        name: own[1],
        characterId: before[1]?.characterId,
      });

      rename.mockClear();
      // The name of slot 2 is free again: no reason for a second change.
      repository.takenNames.delete(characterNameKey(own[2]!));
      director = await newDirector(written);
      expect(rename).not.toHaveBeenCalled();
      expect(await names()).toEqual(expected);
    });

    it('says how many in one line and names nobody', async () => {
      const before = await oldBots();
      const lines: string[] = [];
      await newDirector(written, pino({ level: 'info' }, { write: (line) => lines.push(line) }));
      const said = lines.filter((line) => line.includes('names from the list'));
      expect(said).toHaveLength(1);
      expect(JSON.parse(said[0]!)).toMatchObject({ changed: COUNT, kept: 0 });
      for (const name of [...own.slice(0, COUNT), ...before.map((profile) => profile.name)]) {
        expect(lines.join('')).not.toContain(name);
      }
    });

    it('leaves a bot its old name when all written ones are taken, and tries at the next start', async () => {
      const before = await oldBots();
      for (const name of [own[1]!, ...spare]) repository.takenNames.add(characterNameKey(name));
      await newDirector(written);
      expect(await names()).toEqual([own[0], before[1]?.name, own[2], own[3]]);
      repository.takenNames.delete(characterNameKey('Bubla'));
      await newDirector(written);
      expect(await names()).toEqual([own[0], 'Bubla', own[2], own[3]]);
    });

    it('starts with the old names when the database refuses, later with the new ones', async () => {
      const before = await oldBots();
      const rename = vi.spyOn(repository, 'rename').mockRejectedValue(new Error('gone away'));
      director = await newDirector(written);
      expect(rename).toHaveBeenCalledTimes(1);
      expect(director.slotOf(before[3]!.characterId)).toBe(3);
      rename.mockRestore();
      await newDirector(written);
      expect(await names()).toEqual(own.slice(0, COUNT));
    });

    it('never renames a bot that may already be in the world', async () => {
      const before = await oldBots();
      repository.failing = true;
      // The start cannot read the slots and tries again later.
      const late = await newDirector(written);
      repository.failing = false;
      await late.setLife(wish({ count: COUNT }), 'gm:A');
      // The first session reads them, which renames everybody before anybody gets a token.
      const rename = vi.spyOn(repository, 'rename');
      const session = await late.session(1);
      expect(session.ok && session.session).toMatchObject({
        name: own[1],
        characterId: before[1]?.characterId,
      });
      expect(rename).toHaveBeenCalledTimes(COUNT);
      nowMs += 10_000;
      late.plan();
      await settled();
      expect(rename).toHaveBeenCalledTimes(COUNT);
      expect(await names()).toEqual(own.slice(0, COUNT));
    });

    it('does nothing without a list', async () => {
      const before = await oldBots();
      await newDirector();
      expect(await repository.profiles()).toEqual(before);
    });
  });

  it('are refused outside the plan, while the zone is closed and to an outdated service', async () => {
    expect(await director.session(0)).toEqual({ ok: false, error: 'not_wanted' });
    await director.setLife(wish({ count: 1 }), 'gm:A');
    expect(await director.session(1)).toEqual({ ok: false, error: 'not_wanted' });
    director.observe(seen({ closed: true }));
    expect(await director.session(0)).toEqual({ ok: false, error: 'closed' });
    director.observe(seen());
    call({ contentHash: 'ffffffffffffffff' });
    expect(await director.session(0)).toEqual({ ok: false, error: 'not_wanted' });
  });

  it('never let in more than the plan wants', async () => {
    await director.setLife(wish({ count: BOTS_LIMITS.maxBots }), 'gm:A');
    const session = await director.session(0);
    const id = session.ok ? session.session.characterId : '';
    expect(director.admits(id, BOTS_LIMITS.maxBots - 1)).toBe(true);
    expect(director.admits(id, BOTS_LIMITS.maxBots)).toBe(false);
    expect(director.admits('a player', 0)).toBe(false);
    expect(director.status().errors).toEqual([{ reason: 'join_refused', count: 2 }]);
  });
});

describe('service', () => {
  it('is unknown, fresh, outdated, silent', () => {
    const state = () => director.status().service;
    expect(state()).toEqual({ state: 'none', lastContactMs: null, version: null });
    call({
      bots: [
        { slot: 0, state: 'joining' },
        { slot: 1, state: 'playing' },
      ],
    });
    expect(state()).toEqual({ state: 'ok', lastContactMs: 0, version: '20261223.2000' });
    expect(director.status().joining).toBe(1);
    expect(call({ protocolVersion: PROTOCOL_VERSION + 1 })).toMatchObject({
      compatible: false,
      plan: { mode: 'off' },
    });
    expect(state().state).toBe('outdated');
    nowMs += 15_000;
    expect(state()).toMatchObject({ state: 'silent', lastContactMs: 15_000 });
  });

  it('reports failures of the last ten minutes, the most frequent first', () => {
    call({ errors: [{ reason: 'lost', count: 2 }] });
    nowMs += 5 * MINUTE;
    call({
      errors: [
        { reason: 'timeout', count: 3 },
        { reason: 'lost', count: 2 },
      ],
    });
    expect(director.status().errors).toEqual([
      { reason: 'lost', count: 4 },
      { reason: 'timeout', count: 3 },
    ]);
    nowMs += 5 * MINUTE;
    expect(director.status().errors).toEqual([
      { reason: 'timeout', count: 3 },
      { reason: 'lost', count: 2 },
    ]);
  });
});

describe('load test', () => {
  it('goes through all steps, covers the life and leaves a report', async () => {
    await director.setLife(wish({ count: 12 }), 'gm:A');
    expect(await startLoad()).toEqual({ ok: true });
    expect(director.anchor()).toEqual(ANCHOR);
    expect(director.plan()).toEqual({ mode: 'load', count: 0, place: 'none', anchor: null });
    expect(await startLoad()).toEqual({ ok: false, reason: 'bots_load_running' });

    const plans: string[] = [];
    director.subscribe(() => {
      const plan = director.plan();
      plans.push(
        plan.mode === 'load' ? `${plan.place} ${plan.count}` : `${plan.mode} ${plan.count}`,
      );
    });
    await live(90_000);
    expect(director.plan()).toMatchObject({ place: 'gathered', count: 25, anchor: ANCHOR_AT });
    expect(director.status().load).toMatchObject({
      anchor: ANCHOR.name,
      step: 1,
      stepRemainingMs: 3 * MINUTE,
      remainingMs: 13.5 * MINUTE,
    });
    await live(13.5 * MINUTE);
    await settled();
    expect(plans).toEqual([
      'gathered 25',
      'gathered 50',
      'spread 50',
      'spread 25',
      // One of the twelve places belongs to the person who watched the test.
      'life 11',
      'life 11',
    ]);
    expect(changes.at(-1)).toBe('report');

    const [report] = await director.reports(5);
    expect(report).toMatchObject({
      startedAt: START,
      endedAt: START + 15 * MINUTE,
      startedBy: 'gm:Správkyně',
      outcome: 'finished',
      serverVersion: '20261223.2000',
      budgetMs: 100,
      count: 50,
      minutes: 15,
    });
    expect(
      report?.steps.map((step) => [step.place, step.count, step.joined, step.seconds]),
    ).toEqual([
      ['none', 0, 0, 65],
      ['gathered', 25, 25, 155],
      ['gathered', 50, 50, 200],
      ['spread', 50, 50, 200],
      ['spread', 25, 25, 155],
    ]);
    expect(report?.steps[2]).toMatchObject({ tickMeanMs: 5, tickP99Ms: 5, cpuPct: 30, rssMb: 400 });
    expect(await counterValue(metrics.bots.loadRuns, { outcome: 'finished' })).toBe(1);
  });

  it('measures at least half of every step of the shortest test', async () => {
    await startLoad(2, BOTS_LIMITS.minLoadMinutes);
    await live(BOTS_LIMITS.minLoadMinutes * MINUTE);
    await settled();
    const [report] = await director.reports(1);
    expect(report?.steps).toHaveLength(5);
    for (const step of report?.steps ?? []) expect(step.seconds).toBeGreaterThanOrEqual(14);
  });

  it('needs a fresh service of the same version', async () => {
    const start = () => director.startLoad({ count: 5, minutes: 5 }, ANCHOR, 'gm:A');
    const offline = { ok: false, reason: 'bots_service_offline' };
    expect(await start()).toEqual(offline);
    call({ contentHash: 'ffffffffffffffff' });
    expect(await start()).toEqual(offline);
    call();
    nowMs += 15_000;
    expect(await start()).toEqual(offline);
    call();
    expect(await start()).toEqual({ ok: true });
  });

  it('stops before anything else happens and keeps what was measured', async () => {
    await startLoad();
    await live(3 * MINUTE);
    const stop = director.halt('load', 'gm:B');
    expect(director.plan()).toEqual({ mode: 'off', count: 0 });
    expect(await stop).toEqual({ ok: true });
    const [report] = await director.reports(1);
    expect(report).toMatchObject({ outcome: 'stopped' });
    expect(report?.steps.map((step) => step.count)).toEqual([0, 25]);
    expect(await director.halt('load', 'gm:B')).toEqual({ ok: false, reason: 'bots_not_running' });
  });

  it('a stop while it is starting ends it too', async () => {
    call();
    const starting = director.startLoad({ count: 5, minutes: 5 }, ANCHOR, 'gm:A');
    expect(await director.halt('all', 'gm:A')).toEqual({ ok: true });
    expect(await starting).toEqual({ ok: false, reason: 'bots_not_running' });
    expect(director.plan().mode).toBe('off');
    await settled();
    expect(await startLoad()).toEqual({ ok: true });
  });

  it('ends itself when the server is in trouble', async () => {
    await startLoad();
    await live(2 * MINUTE);
    await live(9_000, { tickMs: 95 });
    expect(director.plan().mode).toBe('load');
    await live(3_000, { tickMs: 95 });
    expect(director.plan().mode).toBe('off');
    await settled();
    expect((await director.reports(1))[0]?.outcome).toBe('guard');
  });

  it('ends itself when the event loop hangs', async () => {
    await startLoad();
    loopP99Ms = 300;
    await live(12_000);
    await settled();
    // Short, but it is the step the server could not carry.
    const [report] = await director.reports(1);
    expect(report?.outcome).toBe('guard');
    expect(report?.steps).toHaveLength(1);
  });

  it('ends when the service is gone, the character left or the zone closed', async () => {
    await startLoad();
    await live(44_000, { service: false });
    expect(director.plan().mode).toBe('load');
    await live(2_000, { service: false });
    await settled();

    await startLoad();
    await live(ANCHOR_AWAY_MS - 1000, { view: { anchor: null } });
    await live(1_000); // Back in time: a reload of the page.
    await live(ANCHOR_AWAY_MS - 1000, { view: { anchor: null } });
    expect(director.plan().mode).toBe('load');
    await live(1_000, { view: { anchor: null } });
    expect(director.plan().mode).toBe('off');
    await settled();

    await startLoad();
    await live(5_000);
    director.observe(seen({ closed: true }));
    expect(director.plan().mode).toBe('off');
    await settled();
    expect((await director.reports(5)).map((report) => report.outcome)).toEqual([
      'closed',
      'anchor_left',
      'service_lost',
    ]);
  });

  it('is closed by a shutdown, and by the next start when the server died', async () => {
    await startLoad();
    await live(2 * MINUTE);
    await director.stop();
    expect(director.plan()).toEqual({ mode: 'off', count: 0 });
    expect(await director.session(0)).toEqual({ ok: false, error: 'closed' });

    director = await newDirector();
    await startLoad();
    await live(2 * MINUTE);
    director = await newDirector();
    expect(director.plan().mode).toBe('off');
    const reports = await director.reports(5);
    expect(reports.map((report) => [report.outcome, report.steps.length])).toEqual([
      ['restart', 1],
      ['closed', 1],
    ]);
  });

  it('stores the report later when the database was away', async () => {
    await startLoad();
    await live(2 * MINUTE);
    repository.failing = true;
    expect(await director.halt('load', 'gm:A')).toEqual({ ok: true });
    expect(await startLoad()).toEqual({ ok: false, reason: 'error' });
    repository.failing = false;
    await live(11_000);
    await settled();
    expect((await director.reports(5)).map((report) => report.outcome)).toEqual(['stopped']);
  });

  it('counts messages and failures of its bots', async () => {
    await startLoad();
    for (let i = 0; i < 60; i++) {
      metrics.msgsIn.inc(20);
      await live(1_000);
    }
    call({ errors: [{ reason: 'lost', count: 4 }] });
    await director.halt('load', 'gm:A');
    expect((await director.reports(1))[0]?.steps[0]).toMatchObject({ msgsInPerS: 20, errors: 4 });
  });
});

it('loadStepsOf rounds up and never passes the cap', () => {
  expect(loadStepsOf(TEST_BOTS.load, 5, 10).map((step) => step.count)).toEqual([0, 3, 5, 5, 3]);
  expect(loadStepsOf(TEST_BOTS.load, 500, 10).every((step) => step.count <= 50)).toBe(true);
});
