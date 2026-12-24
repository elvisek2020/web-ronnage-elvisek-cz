/** M4.19: the fleet against a scripted server: pace, every way a connection ends, leaving, the report. */
import type { BotsPlan } from '@ronnage/protocol/bots-service';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { FLEET_TIMING, FleetCore } from '../src/fleet';
import { type EndReason, reasonOfCode, reportedAs } from '../src/outcome';
import type { BotMode, BotPlayer, PlayerHooks } from '../src/player';
import { ServerApiError } from '../src/server-api';

const life = (count: number): BotsPlan => ({ mode: 'life', count, regions: [] });
const load = (count: number, place: 'gathered' | 'spread' = 'gathered'): BotsPlan => ({
  mode: 'load',
  count,
  place,
  anchor: { x: 1, z: 1 },
});
const OFF: BotsPlan = { mode: 'off', count: 0 };

class FakePlayer implements BotPlayer {
  calm = true;
  stopped = false;
  constructor(
    readonly mode: BotMode,
    readonly slot: number,
    readonly hooks: PlayerHooks,
    readonly atMs: number,
    private readonly answer: () => EndReason | 'play' | 'wait',
  ) {}
  start(): Promise<void> {
    const answer = this.answer();
    if (answer === 'play') this.hooks.playing();
    else if (answer !== 'wait') this.hooks.ended(answer);
    return Promise.resolve();
  }
  stop(): Promise<void> {
    this.stopped = true;
    return Promise.resolve();
  }
}

function harness(answer: (slot: number) => EndReason | 'play' | 'wait' = () => 'play') {
  let now = 0;
  const players: FakePlayer[] = [];
  const api = {
    session: () => Promise.reject(new ServerApiError('not_wanted')),
  };
  const fleet = new FleetCore({
    api,
    log: pino({ level: 'silent' }),
    now: () => now,
    random: () => 0.5,
    arrivalMs: { min: 10_000, max: 30_000 },
    createPlayer: (mode, slot, hooks) => {
      const player = new FakePlayer(mode, slot, hooks, now, () => answer(slot));
      players.push(player);
      return player;
    },
  });
  /** The plan comes every 2 s, the fleet looks every 100 ms. */
  const run = async (plan: BotsPlan | null, seconds: number) => {
    for (let ms = 0; ms < seconds * 1000; ms += 100) {
      if (plan && ms % 2000 === 0) fleet.apply(plan);
      else fleet.tick();
      await Promise.resolve();
      await Promise.resolve();
      now += 100;
    }
  };
  const inGame = () => fleet.report().bots.filter(({ state }) => state === 'playing').length;
  return { fleet, players, run, inGame, now: () => now };
}

describe('coming', () => {
  it('fills a load step fast, but below the limit of nginx (2 a second)', async () => {
    const h = harness();
    await h.run(load(25), 20);
    expect(h.inGame()).toBe(25);
    const gaps = h.players.slice(1).map((p, i) => p.atMs - (h.players[i]?.atMs ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(FLEET_TIMING.joinGapMs);
    expect(h.players.map(({ slot }) => slot)).toEqual(Array.from({ length: 25 }, (_, i) => i));
  });

  it('lets the bots of the life come one by one', async () => {
    const h = harness();
    await h.run(life(4), 61);
    // At once, then every 20 s (half way between 10 and 30).
    expect(h.players.map(({ atMs }) => atMs)).toEqual([0, 20_000, 40_000, 60_000]);
  });

  it('does not push a server that does not answer', async () => {
    const h = harness(() => 'wait');
    await h.run(load(50), 30);
    expect(h.players).toHaveLength(FLEET_TIMING.maxJoining);
    expect(h.fleet.report().bots.every(({ state }) => state === 'joining')).toBe(true);
  });
});

describe('leaving', () => {
  it('lets the bots of the life go one by one, the calm ones first, before the server sends them', async () => {
    const h = harness();
    await h.run(load(0), 1);
    await h.run(life(5), 100);
    expect(h.inGame()).toBe(5);
    const of = (slot: number) => h.players.find((player) => player.slot === slot)!;
    of(2).calm = false;
    await h.run(life(2), 1);
    expect(of(2).stopped).toBe(false);
    expect(h.players.filter(({ stopped }) => stopped)).toHaveLength(1);
    await h.run(life(2), 30);
    expect([of(3).stopped, of(4).stopped, of(2).stopped]).toEqual([true, true, false]);
    // It had its time to finish.
    await h.run(life(2), 70);
    expect(of(2).stopped).toBe(true);
    expect(h.inGame()).toBe(2);
  });

  it('empties a crowd of 50 within four minutes', async () => {
    const h = harness();
    await h.run(life(50), 1000);
    expect(h.inGame()).toBe(50);
    await h.run(life(0), 245);
    expect(h.inGame()).toBe(0);
  });

  it('ends everybody at once with the plan, and changes the brain with the mode', async () => {
    const h = harness();
    await h.run(life(1), 1);
    await h.run(load(3), 5);
    expect(h.players[0]).toMatchObject({ mode: 'life', stopped: true });
    // Slot 0 joins again only after its leave.
    const later = h.players.slice(1);
    expect(later.every(({ mode }) => mode === 'load')).toBe(true);
    expect(later.map(({ slot }) => slot).sort()).toEqual([0, 1, 2]);
    h.fleet.apply(OFF);
    expect(h.players.every(({ stopped }) => stopped)).toBe(true);
    expect(h.fleet.report().bots).toEqual([]);
  });

  it('keeps the same bots when only the place of a load step changes', async () => {
    const h = harness();
    await h.run(load(3), 5);
    await h.run(load(3, 'spread'), 5);
    expect(h.players).toHaveLength(3);
  });

  it('on SIGTERM everybody leaves and nobody comes back', async () => {
    const h = harness();
    await h.run(load(4), 5);
    await h.fleet.stop(1000);
    expect(h.players.every(({ stopped }) => stopped)).toBe(true);
    await h.run(load(4), 5);
    expect(h.players).toHaveLength(4);
  });

  it('does not wait for a leave without an end', async () => {
    const h = harness();
    await h.run(load(1), 1);
    h.players[0]!.stop = () => new Promise(() => undefined);
    const before = Date.now();
    await h.fleet.stop(50);
    expect(Date.now() - before).toBeLessThan(1000);
  });
});

describe('falling out', () => {
  const failing = async (reason: EndReason, seconds: number, plan: BotsPlan = load(1)) => {
    const h = harness(() => reason);
    await h.run(plan, seconds);
    return h.players.map(({ atMs }) => atMs);
  };

  it('tries again with a pause that doubles up to a minute', async () => {
    expect(await failing('lost', 200)).toEqual([0, 5000, 15_000, 35_000, 75_000, 135_000, 195_000]);
    expect(await failing('closed', 16)).toEqual([0, 5000, 15_000]);
  });

  it('a refused token gets one more try at once', async () => {
    expect((await failing('token', 6)).slice(0, 2)).toEqual([0, 700]);
  });

  it('nobody tries for a minute after another version was refused', async () => {
    const h = harness(() => 'outdated');
    await h.run(load(10), 59);
    expect(h.players).toHaveLength(1);
    await h.run(load(10), 3);
    expect(h.players).toHaveLength(2);
  });

  it('comes back soon when the server returns from a restart, all of them within a minute', async () => {
    let up = true;
    const h = harness(() => (up ? 'play' : 'join_failed'));
    await h.run(load(1), 1);
    await h.run(life(50), 1100);
    expect(h.inGame()).toBe(50);
    // Down for 3 minutes; the service drops the plan after one (`PLAN_LOST_MS`).
    up = false;
    for (const player of h.players) if (!player.stopped) player.hooks.ended('lost');
    await h.run(null, 60);
    h.fleet.apply(OFF);
    await h.run(null, 120);
    up = true;
    await h.run(life(50), 60);
    expect(h.inGame()).toBe(50);
  });

  it('a bot sent away by the server waits for a plan that wants it, and then comes in its turn', async () => {
    const h = harness();
    await h.run(life(1), 5);
    h.players[0]!.hooks.ended('not_wanted');
    await h.run(OFF, 10);
    expect(h.players).toHaveLength(1);
    expect(h.fleet.report()).toEqual({ bots: [], errors: [] });
    await h.run(life(1), 20);
    expect(h.players).toHaveLength(2);
  });
});

describe('report', () => {
  it('counts failures until they were delivered', async () => {
    const h = harness((slot) => (slot === 0 ? 'play' : 'lost'));
    await h.run(load(2), 2);
    expect(h.fleet.report()).toEqual({
      bots: [
        { slot: 0, state: 'playing' },
        { slot: 1, state: 'waiting' },
      ],
      errors: [{ reason: 'lost', count: 1 }],
    });
    // One more failure between the report and its answer is not forgotten.
    h.players[0]!.hooks.ended('timeout');
    h.fleet.reported();
    expect(h.fleet.report().errors).toEqual([{ reason: 'timeout', count: 1 }]);
  });

  it('knows every close code and gives only names that the panel has', () => {
    expect(
      [4001, 4003, 429, 4004, 4009, 4010, 4005, 4006, 1006, 502, null].map(reasonOfCode),
    ).toEqual([
      'outdated',
      'rate_limited',
      'rate_limited',
      'token',
      'not_wanted',
      'closed',
      'join_refused',
      'join_refused',
      null,
      null,
      null,
    ]);
    expect(reportedAs('not_wanted')).toBeNull();
    expect(reportedAs('closed')).toBeNull();
    expect(reportedAs('outdated')).toBe('join_refused');
    expect(reportedAs('token')).toBe('session');
  });
});
