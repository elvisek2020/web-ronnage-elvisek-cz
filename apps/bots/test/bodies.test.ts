/**
 * M4.19: the two bodies (life and load) against a fake room: what they say to the server, how they end, and what
 * they never do. The SDK is replaced; the content is the real one.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseContentBundle } from '@ronnage/content-schema';
import {
  Bot,
  BOT_SERVER_MESSAGES,
  botGridFor,
  hurtingGroundOf,
  hurtsAt,
  isReachable,
  seededRandom,
} from '@ronnage/loadtest/kit';
import { CLIENT_MESSAGE_SCHEMAS, type ClientMessageType } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commons } from '../src/life/commons';
import { LifeBot } from '../src/life/life-bot';
import { LifeWorld } from '../src/life/world';
import { LoadBot, type LoadPlan } from '../src/load/load-bot';
import type { EndReason } from '../src/outcome';
import type { PlayerHooks } from '../src/player';

const ZONE = 'zone.greenhollow';
const SELF = 7;

class FakeRoom {
  readonly reconnection = { enabled: true };
  readonly handlers = new Map<string, (message: unknown) => void>();
  readonly sent: { type: string; payload: Record<string, unknown> }[] = [];
  left = false;
  private onLeft: ((code: number) => void) | undefined;
  readonly state = {
    players: new Map<string, Record<string, unknown>>(),
    mobs: new Map<string, Record<string, unknown>>(),
    loot: new Map<string, Record<string, unknown>>(),
    playerCount: 1,
  };
  onMessage(type: string, handler: (message: unknown) => void): void {
    this.handlers.set(type, handler);
  }
  onDrop(): void {}
  onLeave(handler: (code: number) => void): void {
    this.onLeft = handler;
  }
  send(type: string, payload: Record<string, unknown>): void {
    const schema = CLIENT_MESSAGE_SCHEMAS[type as ClientMessageType];
    expect(schema, `unknown message ${type}`).toBeDefined();
    expect(schema.safeParse(payload).success, `${type} ${JSON.stringify(payload)}`).toBe(true);
    this.sent.push({ type, payload });
  }
  leave(): Promise<number> {
    this.left = true;
    this.onLeft?.(4000);
    return Promise.resolve(4000);
  }
  hear(type: string, message: unknown): void {
    this.handlers.get(type)?.(message);
  }
  drop(code: number): void {
    this.onLeft?.(code);
  }
  kinds(): string[] {
    return this.sent.map(({ type }) => type);
  }
}

let room: FakeRoom;
let joinWith: (options: Record<string, unknown>) => Promise<FakeRoom>;
vi.mock('@colyseus/sdk', () => ({
  Client: class {
    constructor(readonly url: string) {}
    joinOrCreate(_name: string, options: Record<string, unknown>) {
      return joinWith({ ...options, url: this.url });
    }
  },
}));

const BUNDLE = fileURLToPath(new URL('../../../content/dist/content.bundle.json', import.meta.url));

describe.skipIf(!existsSync(BUNDLE))('bodies', () => {
  const content = parseContentBundle(JSON.parse(readFileSync(BUNDLE, 'utf8')));
  const world = new LifeWorld(content, ZONE, content.bots!.life);
  const hazards = hurtingGroundOf(content, botGridFor(content, ZONE))!;
  const { grid } = hazards;
  /** The middle of the widest crack: all four sides burn too. */
  const fire = (() => {
    const { cols, cellSize } = grid;
    const isDeep = (i: number) =>
      [0, 2, -2, 2 * cols, -2 * cols].every((step) => hazards.hurts[i + step] === 1);
    const i = hazards.hurts.findIndex((_, index) => isDeep(index));
    return { x: ((i % cols) + 0.5) * cellSize, z: (Math.floor(i / cols) + 0.5) * cellSize };
  })();
  const steps = () => room.sent.filter(({ type }) => type === 'move_to').map((s) => s.payload);
  const expectStepOff = (payload: Record<string, unknown> | undefined) => {
    const to = { x: Number(payload?.x), z: Number(payload?.z) };
    expect(payload?.run).toBe(true);
    expect(isReachable(grid, to.x, to.z)).toBe(true);
    expect(Math.hypot(to.x - fire.x, to.z - fire.z)).toBeLessThan(10);
  };
  const markAt = ({ x, z }: { x: number; z: number }) => ({
    id: 77,
    source: 9,
    skillId: 'skill.stomp',
    side: 'mob',
    shape: { kind: 'circle', r: 3 },
    x,
    z,
    heading: 0,
    remainingMs: 2400,
    totalMs: 2400,
  });
  const expectOut = (to: Record<string, unknown> | undefined, from: { x: number; z: number }) => {
    const metres = Math.hypot(Number(to?.x) - from.x, Number(to?.z) - from.z);
    expect(metres).toBeGreaterThan(3);
    expect(metres).toBeLessThan(5);
  };
  const mob = (id: number, more: Record<string, unknown> = {}) => ({
    id,
    templateId: 'mob.meadow_vole',
    level: 1,
    x: 62,
    z: 140,
    hpPct: 100,
    dead: false,
    targetId: 0,
    rare: false,
    eventMob: false,
    ...more,
  });
  const options: Record<string, unknown>[] = [];
  let ends: EndReason[];
  let playing: number;
  let hooks: PlayerHooks;

  beforeEach(() => {
    vi.useFakeTimers();
    room = new FakeRoom();
    options.length = 0;
    joinWith = (given) => {
      options.push(given);
      return Promise.resolve(room);
    };
    ends = [];
    playing = 0;
    hooks = {
      session: () => Promise.resolve({ ok: true, accessToken: 'token', characterId: 'char' }),
      playing: () => void playing++,
      ended: (reason) => void ends.push(reason),
    };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const lifeBot = () =>
    new LifeBot(
      {
        slot: 0,
        gameUrl: 'http://client:8080',
        contentHash: '0123456789abcdef',
        worldOf: () => world,
        commons: new Commons(),
        skillCatalog: {},
        regions: () => [],
        random: seededRandom(4),
        now: Date.now,
      },
      hooks,
    );
  const own = (more: Record<string, unknown> = {}) => ({
    id: SELF,
    name: 'Bot',
    classId: 'class.warden',
    x: 60,
    z: 140,
    moving: false,
    level: 1,
    hpPct: 100,
    dead: false,
    sitting: false,
    targetId: 0,
    bot: true,
    ...more,
  });
  /** What the server sends after a join. */
  const enter = () => {
    room.state.players.set(String(SELF), own());
    room.hear('welcome', { zone: { id: ZONE }, playerSpeedMps: 5, runFactor: 1.8, tickRateHz: 10 });
    room.hear('self', { entityId: SELF });
    room.hear('vitals', { hp: 100, maxHp: 100, mp: 50, maxMp: 50 });
  };
  const start = async (bot: { start(): Promise<void> }) => {
    const started = bot.start();
    await vi.advanceTimersByTimeAsync(10);
    enter();
    await vi.advanceTimersByTimeAsync(200);
    await started;
  };

  describe('life', () => {
    it('joins like a browser, hears every message and switches the automatic pickup off', async () => {
      const bot = lifeBot();
      await start(bot);
      expect(playing).toBe(1);
      expect(options[0]).toMatchObject({
        url: 'http://client:8080/ws',
        accessToken: 'token',
        characterId: 'char',
        contentHash: '0123456789abcdef',
      });
      expect(room.reconnection.enabled).toBe(false);
      expect([...room.handlers.keys()].sort()).toEqual(Object.keys(BOT_SERVER_MESSAGES).sort());
      expect(room.sent[0]).toEqual({ type: 'set_auto_loot', payload: { on: false } });
      room.hear('self', { entityId: SELF });
      expect(room.kinds().filter((kind) => kind === 'set_auto_loot')).toHaveLength(2);
      await bot.stop();
      expect(room.left).toBe(true);
      expect(ends).toEqual([]);
    });

    it('takes a drop only while it is protected for it', async () => {
      const bot = lifeBot();
      await start(bot);
      room.state.loot.set('1', { id: 1, x: 61, z: 140, ownerId: 99, isProtected: true });
      room.state.loot.set('2', { id: 2, x: 61, z: 140, ownerId: 0, isProtected: false });
      room.state.loot.set('3', { id: 3, x: 62, z: 140, ownerId: SELF, isProtected: true });
      await vi.advanceTimersByTimeAsync(500);
      const picks = room.sent.filter(({ type }) => type.startsWith('loot_pickup'));
      expect(picks.map(({ type, payload }) => [type, payload.lootId])).toEqual([
        ['loot_pickup', 3],
      ]);
      await bot.stop();
    });

    it('walks off burning ground within a second, sitting or fighting, and lets a walk go on', async () => {
      const bot = lifeBot();
      await start(bot);
      room.state.mobs.set('9', mob(9, { ...fire, targetId: SELF, hpPct: 50 }));
      room.state.players.set(String(SELF), own({ ...fire, moving: true }));
      room.hear('hazard_state', { hazard: 'ember' });
      room.sent.length = 0;
      await vi.advanceTimersByTimeAsync(1000);
      expect(steps()).toEqual([]);
      room.hear('auto_attack', { target: 9 });
      room.state.players.set(String(SELF), own({ ...fire, sitting: true }));
      room.sent.length = 0;
      await vi.advanceTimersByTimeAsync(400);
      expect(room.sent[0]).toEqual({ type: 'sit', payload: { sit: false } });
      expect(room.kinds()).toEqual(['sit', 'move_to']);
      expectStepOff(steps()[0]);
      // Refused, or the answer was lost: once more, and not faster than it can walk.
      room.state.players.set(String(SELF), own(fire));
      await vi.advanceTimersByTimeAsync(2000);
      expect(steps().length).toBeGreaterThanOrEqual(2);
      expect(steps().length).toBeLessThanOrEqual(3);
      await bot.stop();
    });

    it('leaves a mark on the ground before anything else and goes on when it is over', async () => {
      const bot = lifeBot();
      await start(bot);
      const here = { x: 62, z: 140 };
      room.state.players.set(String(SELF), own(here));
      room.sent.length = 0;
      room.hear('ground_mark', markAt(here));
      await vi.advanceTimersByTimeAsync(1400);
      expect(room.kinds()).toContain('move_to');
      expectOut(steps().at(-1), here);
      const out = steps().at(-1)!;
      room.state.players.set(String(SELF), own({ x: out.x, z: out.z }));
      room.sent.length = 0;
      await vi.advanceTimersByTimeAsync(400);
      expect(room.sent).toEqual([]);
      await bot.stop();
    });

    it('never attacks a rare creature, not even the one that attacks it', async () => {
      const bot = lifeBot();
      await start(bot);
      for (const id of [9, 10, 11]) room.state.mobs.set(String(id), mob(id, { rare: true }));
      await vi.advanceTimersByTimeAsync(600_000);
      room.state.mobs.set('9', mob(9, { rare: true, targetId: SELF }));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(room.kinds()).not.toContain('attack');
      expect(room.kinds()).not.toContain('skill_use');
      await bot.stop();
    });

    it('never attacks a Popelář, not even the one that attacks it (R2.2)', async () => {
      const bot = lifeBot();
      await start(bot);
      const templateId = 'mob.ash_stoker';
      room.state.mobs.set('9', mob(9, { templateId }));
      await vi.advanceTimersByTimeAsync(600_000);
      room.state.mobs.set('9', mob(9, { templateId, targetId: SELF }));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(room.kinds()).not.toContain('attack');
      expect(room.kinds()).not.toContain('skill_use');
      await bot.stop();
    });

    it('lives for an hour of silence: walks again after a lost answer, never talks', async () => {
      const bot = lifeBot();
      await start(bot);
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(room.kinds().filter((kind) => kind === 'move_to').length).toBeGreaterThan(20);
      expect(room.kinds()).not.toContain('chat');
      expect(room.kinds()).not.toContain('loot_pickup_nearest');
      // Every intent has its own number.
      const numbers = room.sent.flatMap(({ payload }) =>
        payload.seq === undefined ? [] : [payload.seq],
      );
      expect(new Set(numbers).size).toBe(numbers.length);
      await bot.stop();
    });

    it('says why it ended, once', async () => {
      const cases: [number | null, number, EndReason][] = [
        [4009, 1000, 'not_wanted'],
        [4010, 1000, 'closed'],
        [null, 1006, 'lost'],
        [null, 4001, 'outdated'],
      ];
      for (const [error, code, reason] of cases) {
        room = new FakeRoom();
        ends = [];
        await start(lifeBot());
        if (error !== null) room.hear('error', { code: error, i18nKey: 'error.kicked' });
        room.drop(code);
        room.drop(code);
        expect(ends).toEqual([reason]);
        const count = room.sent.length;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(room.sent).toHaveLength(count);
      }
    });

    it('knows a refused join, a missing answer and a missing session', async () => {
      joinWith = () => Promise.reject(Object.assign(new Error('refused'), { code: 4010 }));
      await lifeBot().start();
      joinWith = () => Promise.reject(Object.assign(new Error('limit'), { code: 429 }));
      await lifeBot().start();
      joinWith = () => new Promise(() => undefined);
      const waiting = lifeBot().start();
      await vi.advanceTimersByTimeAsync(11_000);
      await waiting;
      hooks.session = () => Promise.resolve({ ok: false, reason: 'closed' });
      await lifeBot().start();
      expect(ends).toEqual(['closed', 'rate_limited', 'timeout', 'closed']);
      expect(playing).toBe(0);
    });
  });

  describe('load', () => {
    const loadBot = (plan: LoadPlan) =>
      new LoadBot(
        {
          slot: 1,
          gameUrl: 'http://client:8080',
          contentHash: '0123456789abcdef',
          content,
          skillCatalog: {},
          gridFor: () => grid,
          hazardsFor: () => hazards,
          plan: () => plan,
          random: seededRandom(4),
          log: () => undefined,
        },
        hooks,
      );
    const gathered: LoadPlan = {
      mode: 'load',
      count: 2,
      place: 'gathered',
      anchor: { x: 80, z: 90 },
    };

    it('walks around the chosen character', async () => {
      const bot = loadBot(gathered);
      await start(bot);
      expect(playing).toBe(1);
      expect(room.reconnection.enabled).toBe(false);
      await vi.advanceTimersByTimeAsync(120_000);
      // Trips to people are walks of the quest and shop controllers: the bot of slot 1 makes them too.
      const walks = room.sent.filter(({ type, payload }) => type === 'move_to' && payload.run);
      expect(walks.length).toBeGreaterThan(3);
      for (const { payload } of walks) {
        expect(Math.hypot(Number(payload.x) - 80, Number(payload.z) - 90)).toBeLessThanOrEqual(
          22.1,
        );
      }
      expect(room.kinds()).not.toContain('chat');
      await bot.stop();
      expect(ends).toEqual([]);
    });

    it('drops everything and runs back when the character walks away', async () => {
      const bot = loadBot(gathered);
      await start(bot);
      room.state.players.set(String(SELF), own({ x: 82, z: 92 }));
      room.state.mobs.set('9', { id: 9, x: 83, z: 92, dead: false });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(room.kinds()).toContain('attack');
      room.state.players.set(String(SELF), own({ x: 82, z: 130 }));
      room.sent.length = 0;
      await vi.advanceTimersByTimeAsync(6_000);
      expect(new Set(room.kinds())).toEqual(new Set(['move_to']));
      expect(room.sent).toHaveLength(3);
      expect(room.sent.every(({ payload }) => payload.run === true)).toBe(true);
      await bot.stop();
    });

    it('leaves rare creatures to people; the load tool itself does not care', async () => {
      const spread: LoadPlan = { mode: 'load', count: 2, place: 'spread', anchor: null };
      const bot = loadBot(spread);
      await start(bot);
      room.state.mobs.set('9', mob(9, { rare: true }));
      // R2.2: people are for people too.
      room.state.mobs.set('8', mob(8, { templateId: 'mob.ash_smoker' }));
      // Nobody can get at it without burning.
      room.state.mobs.set('10', mob(10, fire));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(room.kinds()).not.toContain('attack');
      room.state.mobs.set('11', mob(11));
      await vi.advanceTimersByTimeAsync(60_000);
      const attacks = room.sent.filter(({ type }) => type === 'attack');
      expect(attacks.map(({ payload }) => payload.entityId)).toEqual([11]);
      await bot.stop();

      room = new FakeRoom();
      room.state.mobs.set('9', mob(9, { rare: true }));
      const plain = new Bot({
        index: 0,
        label: 'plain',
        login: () => Promise.resolve({ accessToken: 'token', characterId: 'char' }),
        baseUrl: 'http://client:8080',
        wanderRadiusM: 20,
        attack: true,
        run: false,
        chatPerMinute: 0,
        steer: false,
        random: seededRandom(4),
        gridFor: () => grid,
        collisionFor: () => {
          throw new Error('not steering');
        },
        log: () => undefined,
      });
      await start(plain);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(room.kinds()).toContain('attack');
      // R2.1: neither does it leave a mark.
      const { x, z } = room.state.players.get(String(SELF)) as { x: number; z: number };
      room.hear('auto_attack', { target: 9 });
      room.sent.length = 0;
      room.hear('ground_mark', markAt({ x, z }));
      await vi.advanceTimersByTimeAsync(2_000);
      expect(room.kinds()).not.toContain('move_to');
      await plain.stop();
    });

    it('walks off burning ground within a second, also out of a fight', async () => {
      const bot = loadBot({ mode: 'load', count: 2, place: 'spread', anchor: null });
      await start(bot);
      expect(hurtsAt(hazards, fire.x, fire.z)).toBe(true);
      room.state.mobs.set('9', mob(9));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(room.kinds()).toContain('attack');
      room.state.players.set(String(SELF), own(fire));
      room.hear('hazard_state', { hazard: 'ember' });
      room.sent.length = 0;
      await vi.advanceTimersByTimeAsync(1000);
      expect(room.kinds()).toEqual(['move_to']);
      expectStepOff(steps()[0]);
      await bot.stop();
    });

    it('leaves a mark on the ground out of a fight, the load tool does not', async () => {
      const bot = loadBot({ mode: 'load', count: 2, place: 'spread', anchor: null });
      await start(bot);
      room.state.mobs.set('9', mob(9));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(room.kinds()).toContain('attack');
      const { x, z } = room.state.players.get(String(SELF)) as { x: number; z: number };
      room.sent.length = 0;
      room.hear('ground_mark', markAt({ x, z }));
      await vi.advanceTimersByTimeAsync(1400);
      expect(room.kinds()).toEqual(['move_to']);
      expectOut(steps()[0], { x, z });
      await bot.stop();
    });

    it('ends with the reason of the server', async () => {
      await start(loadBot(gathered));
      room.hear('error', { code: 4009, i18nKey: 'error.kicked' });
      room.drop(1000);
      expect(ends).toEqual(['not_wanted']);
      joinWith = () => Promise.reject(Object.assign(new Error('refused'), { code: 4001 }));
      await loadBot(gathered).start();
      hooks.session = () => Promise.resolve({ ok: false, reason: 'rate_limited' });
      await loadBot(gathered).start();
      expect(ends).toEqual(['not_wanted', 'outdated', 'rate_limited']);
    });
  });
});
