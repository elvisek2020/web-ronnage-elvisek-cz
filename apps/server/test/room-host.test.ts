/** M4.20 (ADR 0082, docs/modules/host.md): the rules of the server host that no feature of today can show. */
import { CLIENT_MESSAGE_TYPES } from '@ronnage/protocol';
import { type Ordered, resolveFeatures } from '@ronnage/shared';
import type { Command, SimEvents, Simulation, TickReport } from '@ronnage/sim';
import { createSimulation } from '@ronnage/sim';
import { describe, expect, it, vi } from 'vitest';
import { hazardsFeature } from '../src/features/hazards/feature';
import { SERVER_FEATURES } from '../src/features';
import { loadJoin } from '../src/rooms/host/join-loads';
import { rehearse, requireStores } from '../src/rooms/host/rehearsal';
import {
  defineServerFeature,
  type FeatureJoin,
  type FeatureLoadDeps,
  type Member,
  type RoomFeature,
  RoomHost,
  type RoomSurface,
  type ServerFeature,
} from '../src/rooms/host/room-host';
import { serviceToken, STORES, TokenMap } from '../src/rooms/host/tokens';
import { testDeps } from './fixtures';

const MEMBER = { accountId: 'a', characterId: 'c', entity: 7, bot: false } as unknown as Member;
const REPORT: TickReport = { tick: 1, nowMs: 100, commands: [], events: [] };
const DIED = {} as SimEvents['vitals.died'];
const BOOM = () => {
  throw new Error('boom');
};

const part = <Loaded>(id: string, room: RoomFeature<Loaded>, after?: string[]): ServerFeature =>
  defineServerFeature<Loaded>({ id, ...(after ? { after } : {}), room: () => room });

function surface(overrides: Partial<RoomSurface> = {}) {
  const { content } = testDeps();
  const sim = createSimulation({ modules: [], content, seed: 1, tickMs: 100 });
  const error = vi.fn();
  const room = { content, sim, log: { error }, ...overrides } as unknown as RoomSurface;
  const failures = () => error.mock.calls.map(([, text]) => text as string);
  return { room, sim, failures };
}

function hostOf(features: readonly ServerFeature[], services = new TokenMap()) {
  const made = surface();
  return { ...made, host: new RoomHost(resolveFeatures(features), made.room, services) };
}

describe('order of the features', () => {
  const ids = (features: readonly Ordered[]) => resolveFeatures(features).map(({ id }) => id);

  it('follows `after`, then the id, never the registration', () => {
    const [a, b, c, d] = [{ id: 'a', after: ['d'] }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
    expect(ids([c, a, d, b])).toEqual(['d', 'a', 'b', 'c']);
    expect(ids([a, b, c, d])).toEqual(['d', 'a', 'b', 'c']);
  });

  it('of the real ones is one chain: a new feature cannot slip in between', () => {
    const chain = ['inventory', 'events', 'world', 'npc', 'quests', 'hazards'];
    // M6.5: behind the chain, among themselves by id.
    // R2.1: `bar` left the room, where it was read before the discoveries: right behind `inventory`.
    // R2.4: `encounters` behind the marks of its fight.
    // R3: `answers` behind the fights that lend one.
    // P3: `lamps` behind the sea it stands in.
    // D1: `party` last of all, nobody asks it.
    // V3: `buckles` asks nobody new, after `answers` by id.
    // D2: `companions` last of all, nobody asks it.
    const behind = [
      'chest',
      'fights',
      'encounters',
      'answers',
      'buckles',
      'walkers',
      'worn',
      'tide',
      'lamps',
      'companions',
      'party',
    ];
    const all = ['inventory', 'bar', ...chain.slice(1), ...behind];
    expect(ids(SERVER_FEATURES)).toEqual(all);
    expect(ids([...SERVER_FEATURES].reverse())).toEqual(all);
  });

  it('refuses a double id, an unknown and a circular `after`', () => {
    expect(() => ids([{ id: 'a' }, { id: 'a' }])).toThrow('"a" is registered twice');
    expect(() => ids([{ id: 'a', after: ['x'] }])).toThrow('"a" wants to run after unknown "x"');
    const circle = [
      { id: 'a', after: ['b'] },
      { id: 'b', after: ['a'] },
    ];
    expect(() => ids(circle)).toThrow('circular order: a > b > a');
  });
});

describe('owners of the messages', () => {
  const answers = (id: string) => part(id, { messages: { stop: () => {} } });
  const commands = (id: string): ServerFeature => ({ ...part(id, {}), commands: { stop: 'x.y' } });
  const others = CLIENT_MESSAGE_TYPES.filter((type) => type !== 'stop');

  it('two features never share one, whether they answer it themselves or with a command', () => {
    const twice = 'message "stop" has two owners: a and b';
    expect(() => hostOf([answers('a'), answers('b')])).toThrow(twice);
    expect(() => hostOf([commands('a'), commands('b')])).toThrow(twice);
    // Queued once by the feature and once more as a command: the reason for one owner.
    expect(() => hostOf([commands('a'), answers('b')])).toThrow(twice);
    expect(() => hostOf([{ ...answers('a'), commands: { stop: 'x.y' } }])).toThrow(
      'message "stop" has two owners: a and a',
    );
  });

  it('each belongs to a feature or to the room, never to both or to nobody', () => {
    for (const feature of [answers('a'), commands('a')]) {
      const { host } = hostOf([feature]);
      expect(() => host.checkOwners(others)).not.toThrow();
      expect(() => host.checkOwners(CLIENT_MESSAGE_TYPES)).toThrow(
        'message "stop" has two owners: a and the room',
      );
      expect(() => host.checkOwners(others.slice(2))).toThrow(
        `messages without an owner: ${others.slice(0, 2).join(', ')}`,
      );
    }
    expect(() => hostOf([]).host.checkOwners(others)).toThrow('messages without an owner: stop');
  });
});

describe('start', () => {
  it('fails when a feature fails while it is created or subscribes', () => {
    expect(() => hostOf([{ id: 'a', room: BOOM }])).toThrow('boom');
    expect(() => hostOf([part('a', { subscribe: BOOM })]).host.subscribe()).toThrow('boom');
  });

  it('gives a service to later features only, and each has one owner', () => {
    const TOKEN = serviceToken<number>('answer');
    const owner = (id: string): ServerFeature => ({
      id,
      room(ctx) {
        ctx.provide(TOKEN, 42);
        return {};
      },
    });
    const seen: number[] = [];
    const user = (after: string[]): ServerFeature => ({
      id: 'a_user',
      after,
      room(ctx) {
        seen.push(ctx.use(TOKEN));
        return {};
      },
    });
    expect(hostOf([owner('owner'), user(['owner'])]).host.use(TOKEN)).toBe(42);
    expect(seen).toEqual([42]);
    expect(() => hostOf([owner('owner'), user([])])).toThrow('nobody provides "answer"');
    expect(() => hostOf([owner('one'), owner('two')])).toThrow('"answer" is provided twice');
  });
});

describe('stores', () => {
  const ROWS = serviceToken<{ read: () => Promise<string> }>('store.rows');
  const read = vi.fn(() => Promise.resolve('row'));
  const asks = (id: string, way: 'get' | 'find'): ServerFeature => ({
    id,
    room(ctx) {
      const rows = ctx.use(STORES)[way](ROWS);
      return { subscribe: () => void rows?.read().then(BOOM) };
    },
  });
  const declared = (id: string, way: 'get' | 'find' = 'find') => ({
    ...asks(id, way),
    stores: [ROWS],
  });
  const full = new TokenMap().set(ROWS, { read });
  const tryOut = (features: readonly ServerFeature[], stores = full) =>
    rehearse(
      features,
      testDeps(),
      stores,
      (silent) => new TokenMap().set(STORES, silent),
      CLIENT_MESSAGE_TYPES,
    );

  it('a missing one is named with its feature, an optional one too', () => {
    expect(() => requireStores([declared('a'), part('b', {})], full)).not.toThrow();
    expect(() => requireStores([declared('a'), declared('b')], new TokenMap())).toThrow(
      'stores are missing: "store.rows" (a), "store.rows" (b)',
    );
  });

  it('the rehearsal creates and subscribes every feature but reads and writes nothing', () => {
    const subscribe = vi.fn();
    tryOut([declared('a', 'get'), declared('b'), part('c', { subscribe })]);
    expect(subscribe).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
    // Outside of production `find` may answer null, `get` never.
    expect(() => tryOut([declared('a')], new TokenMap())).not.toThrow();
    expect(() => tryOut([declared('a', 'get')], new TokenMap())).toThrow(
      'nobody provides "store.rows"',
    );
  });

  it('the rehearsal ends with a feature that fails or asks for a store it does not declare', () => {
    expect(() => tryOut([{ id: 'a', room: BOOM }])).toThrow('boom');
    expect(() => tryOut([part('a', { subscribe: BOOM })])).toThrow('boom');
    for (const way of ['get', 'find'] as const) {
      expect(() => tryOut([asks('a', way)])).toThrow('no feature declares "store.rows"');
    }
  });
});

describe('loads of a join', () => {
  const join = { character: { id: 'c' }, zoneId: 'z' } as FeatureJoin;
  const loads = (id: string, load: ServerFeature['load'], after?: string[]): ServerFeature => ({
    ...part(id, {}, after),
    ...(load ? { load } : {}),
  });

  it('run one after another in calling order; one that fails is null and refuses nothing', async () => {
    const { room, failures } = surface();
    const deps = { log: room.log } as FeatureLoadDeps;
    const log: string[] = [];
    const slow = (id: string, answer: unknown) => async (got: unknown, who: unknown) => {
      expect([got, who]).toEqual([deps, join]);
      log.push(`${id} starts`);
      for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
      log.push(`${id} ends`);
      return answer;
    };
    const features = resolveFeatures([
      loads('a', slow('a', [1]), ['d']),
      loads('b', () => Promise.reject(new Error('boom'))),
      loads('c', undefined),
      loads('d', slow('d', null)),
      loads('e', BOOM),
    ]);
    expect(await loadJoin(features, deps, join)).toEqual({ a: [1], b: null, d: null, e: null });
    expect(log).toEqual(['d starts', 'd ends', 'a starts', 'a ends']);
    expect(failures()).toEqual(['b load failed', 'e load failed']);
  });

  it('wait for the writes of their own feature in the room that runs, whatever those end with', async () => {
    const log: string[] = [];
    const feature = (id: string, idle?: () => Promise<void>): ServerFeature => ({
      ...part(id, idle ? { idle } : {}),
      load: () => Promise.resolve(void log.push(`${id} reads`)),
    });
    const { host, failures } = hostOf([
      feature('a', async () => {
        for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
        log.push('a is stored');
      }),
      feature('b', () => Promise.reject(new Error('boom'))),
      feature('c'),
    ]);
    const { room } = surface();
    const deps = { log: room.log } as FeatureLoadDeps;
    const features = [feature('a'), feature('b'), feature('c')];
    await loadJoin(features, deps, join, (id) => host.idle(id, 'c'));
    expect(log).toEqual(['a is stored', 'a reads', 'b reads', 'c reads']);
    expect(failures()).toEqual(['b idle failed']);
  });
});

describe('hooks', () => {
  it('release only reaches who lists the cause, a lower number first, and needs an entity', () => {
    const got: string[] = [];
    const release = (id: string, order?: number): ServerFeature =>
      part(id, {
        release: {
          on: ['linger'],
          ...(order === undefined ? {} : { order }),
          run: (_member, cause) => void got.push(`${id} ${cause}`),
        },
      });
    const { host } = hostOf([release('a'), release('b'), release('c', -1)]);
    host.release(MEMBER, 'drop');
    host.release(null, 'linger');
    expect(got).toEqual([]);
    host.release(MEMBER, 'linger');
    expect(got).toEqual(['c linger', 'a linger', 'b linger']);
  });

  it('stageJoin gives everybody only its own rows, null when there are none', () => {
    const got: unknown[] = [];
    const stage = (id: string) =>
      part<unknown>(id, { stageJoin: (...args) => void got.push([id, ...args]) });
    hostOf([stage('a'), stage('b')]).host.stageJoin('c', { a: [1] }, 5);
    expect(got).toEqual([
      ['a', 'c', [1], 5],
      ['b', 'c', null, 5],
    ]);
  });

  it('a message goes to its owner; false = nobody answers it here', () => {
    const stop = vi.fn();
    const { host } = hostOf([part('a', { messages: { stop } })]);
    expect(host.handle('stop', 7, { seq: 1 })).toBe(true);
    expect(stop).toHaveBeenCalledWith(7, { seq: 1 });
    expect(host.handle('attack', 7, {})).toBe(false);
  });

  it('settle: the saves start after `settleBeforeSaves` of everybody and all of it is waited for', async () => {
    const log: string[] = [];
    const later = (text: string, turns: number) => async () => {
      for (let i = 0; i < turns; i++) await new Promise((resolve) => setImmediate(resolve));
      log.push(text);
    };
    const { host, failures } = hostOf([
      part('a', { settleBeforeSaves: later('rows a', 3) }),
      part('b', { settleBeforeSaves: () => Promise.reject(new Error('boom')) }),
      part('c', { settle: BOOM }),
      part('d', { settle: later('history d', 6) }),
    ]);
    await host.settle(later('characters', 1));
    expect(log).toEqual(['rows a', 'characters', 'history d']);
    // One that fails takes neither the saves nor the closing of the room with it.
    expect(failures().sort()).toEqual(['b settleBeforeSaves failed', 'c settle failed']);
  });
});

describe('a feature that throws', () => {
  it('is logged by its name and the others go on, in every hook', () => {
    const bad = part('a', {
      messages: { stop: BOOM },
      stageJoin: BOOM,
      spawned: BOOM,
      joinState: BOOM,
      release: { on: ['drain'], run: BOOM },
      left: BOOM,
      report: BOOM,
      ownerState: BOOM,
      afterStep: BOOM,
      autosave: BOOM,
      closing: BOOM,
      dispose: BOOM,
    });
    const names = ['stageJoin', 'spawned', 'joinState', 'release', 'left', 'report'] as const;
    const more = ['ownerState', 'afterStep', 'autosave', 'closing', 'dispose'] as const;
    const reached: string[] = [];
    const note = (name: string) => () => void reached.push(name);
    const good = part('b', {
      ...Object.fromEntries([...names, ...more].map((name) => [name, note(name)])),
      release: { on: ['drain'], run: note('release') },
    });
    const { host, failures } = hostOf([bad, good]);
    host.handle('stop', 7, {});
    host.stageJoin('c', {}, 0);
    host.spawned('c', 7, false);
    host.joinState(MEMBER, 'spawn');
    host.release(MEMBER, 'drain');
    host.left('c', 7);
    host.report(REPORT);
    host.ownerState(null);
    host.ownerState(MEMBER);
    host.afterStep();
    host.autosave();
    host.closing('shutdown');
    host.dispose();
    expect(reached).toEqual([...names, ...more]);
    expect(failures()).toEqual([
      'a message stop failed',
      ...[...names, ...more].map((name) => `a ${name} failed`),
    ]);
  });

  it('in a handler of a sim event does not abort the step for the others', () => {
    const heard = vi.fn();
    const listens = (id: string, handler: () => void): ServerFeature => ({
      id,
      room: ({ sim }) => ({ subscribe: () => void sim.bus.on('vitals.died', handler) }),
    });
    const { host, sim, failures } = hostOf([listens('a', BOOM), listens('b', heard)]);
    host.subscribe();
    sim.bus.emit('vitals.died', DIED);
    expect(heard).toHaveBeenCalledOnce();
    expect(failures()).toEqual(['a event handler failed']);
  });

  it('hazards included, which has no guard of its own', () => {
    const { room, sim, failures } = surface({ sendToEntity: BOOM });
    const host = new RoomHost([{ ...hazardsFeature, after: [] }], room, new TokenMap());
    host.subscribe();
    sim.bus.emit('hazards.changed', { entity: 7, hazard: null });
    expect(failures()).toEqual(['hazards event handler failed']);
  });
});

it('the simulation of a feature is the one of the room', () => {
  let own: Simulation | undefined;
  const { sim } = hostOf([
    {
      id: 'a',
      room(ctx) {
        own = ctx.sim;
        return {};
      },
    },
  ]);
  const queued: Command[] = [];
  sim.enqueue = (command) => void queued.push(command);
  const command: Command = { type: 'x.y', actor: null, payload: {} };
  own!.enqueue(command);
  expect(queued).toEqual([command]);
  expect(own!.world).toBe(sim.world);
  expect(own!.clock).toBe(sim.clock);
});
