import type { ZoneInfo } from '@ronnage/protocol';
import { serviceToken, TokenMap } from '@ronnage/shared';
import { describe, expect, it, vi } from 'vitest';
import type { PlayerSnapshot } from '../net';
import { toEventState } from '../net/event-messages';
import { startFeatures, type ClientFeature, type CoreContext } from './context';
import { reportLater } from '../util/report-later';
import { on } from './messages';
import { KEY_ORDER, oneWindow, type ClientFeaturePart, type KeyOffer } from './parts';
import { WorldHost } from './world-host';
import type { WindowStage } from './windows';

const STAGE: WindowStage = {
  dim: vi.fn(),
  hidePlates: vi.fn(),
  coverChat: vi.fn(),
  changed: vi.fn(),
  beside: () => ({ x: 0, y: 0 }),
  arrange: vi.fn(),
};

function part(log: string[], id: string): ClientFeaturePart {
  return {
    otherIntent: (kind) => log.push(`${id} otherIntent ${kind}`),
    selfReady: () => log.push(`${id} selfReady`),
    roomChanged: (connected) => log.push(`${id} roomChanged ${connected}`),
    zoneChanged: ({ id: zone }) => log.push(`${id} zoneChanged ${zone}`),
    died: () => log.push(`${id} died`),
    selfChanged: ({ dead }) => log.push(`${id} selfChanged ${dead}`),
    bodyChanged: ({ id: body }) => log.push(`${id} bodyChanged ${body}`),
    bodyGone: (body) => log.push(`${id} bodyGone ${body}`),
    targetChanged: (body) => log.push(`${id} targetChanged ${body}`),
    frame: (nowMs) => log.push(`${id} frame ${nowMs}`),
    dispose: () => log.push(`${id} dispose`),
  };
}

describe('the features of one world visit (M4.20)', () => {
  it('tells every feature, in the order they stand in, and none has to listen', () => {
    const log: string[] = [];
    const host = new WorldHost(
      [
        { id: 'b', part: part(log, 'b') },
        { id: 'quiet', part: {} },
        { id: 'a', part: part(log, 'a') },
      ],
      STAGE,
      vi.fn(),
    );
    host.otherIntent('walk');
    host.selfReady();
    host.roomChanged(false);
    host.zoneChanged({ id: 'zone.a' } as ZoneInfo);
    host.died();
    host.selfChanged({ dead: true } as PlayerSnapshot);
    host.bodyChanged({ id: 3 } as PlayerSnapshot);
    host.bodyGone(3);
    host.targetChanged(null);
    host.frame(5);
    host.dispose();
    expect(log).toEqual([
      'b otherIntent walk',
      'a otherIntent walk',
      'b selfReady',
      'a selfReady',
      'b roomChanged false',
      'a roomChanged false',
      'b zoneChanged zone.a',
      'a zoneChanged zone.a',
      'b died',
      'a died',
      'b selfChanged true',
      'a selfChanged true',
      'b bodyChanged 3',
      'a bodyChanged 3',
      'b bodyGone 3',
      'a bodyGone 3',
      'b targetChanged null',
      'a targetChanged null',
      'b frame 5',
      'a frame 5',
      // Whoever came last goes first.
      'a dispose',
      'b dispose',
    ]);
  });

  it('one that throws is reported by name, the others hear it all the same', () => {
    const log: string[] = [];
    const failed = vi.fn<(error: Error) => void>();
    const broken: ClientFeaturePart = {
      died: () => {
        throw new Error('no window');
      },
    };
    const host = new WorldHost(
      [
        { id: 'broken', part: broken },
        { id: 'a', part: part(log, 'a') },
      ],
      STAGE,
      failed,
    );
    host.died();
    expect(log).toEqual(['a died']);
    expect(failed.mock.calls[0]?.[0].message).toBe('broken died failed: Error: no window');
  });

  it('reports it as an uncaught error, after the work under way', () => {
    vi.useFakeTimers();
    try {
      reportLater(new Error('broken'));
      expect(() => vi.runAllTimers()).toThrow('broken');
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses the same feature twice', () => {
    const twice = { id: 'a', part: {} };
    expect(() => new WorldHost([twice, twice], STAGE, vi.fn())).toThrow('"a" is there twice');
  });

  it('Esc asks by order, then as the features stand; a window without a way of its own just closes', () => {
    const close = vi.fn();
    const step = (order: number) => ({ order, active: () => true, run: vi.fn() });
    const [late, early, same] = [step(300), step(100), step(300)];
    const window = { id: 'b', group: 'large', isOpen: () => true, close } as const;
    const host = new WorldHost(
      [
        { id: 'a', part: { escape: [late, early] } },
        { id: 'b', part: oneWindow(window) },
        { id: 'c', part: { escape: [same] } },
      ],
      STAGE,
      vi.fn(),
    );
    expect(host.escapes.map((it) => it.order)).toEqual([100, 300, 300, 300]);
    expect([host.escapes[0], host.escapes[1], host.escapes[3]]).toEqual([early, late, same]);
    host.escapes[2]?.run();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

const hostOf = (parts: Readonly<Record<string, ClientFeaturePart>>, failed = vi.fn()) =>
  new WorldHost(
    Object.entries(parts).map(([id, part]) => ({ id, part })),
    STAGE,
    failed,
  );

describe('messages (M4.20, R6c)', () => {
  const state = {
    id: 'event.raid',
    kind: 'invasion',
    nameKey: 'event.raid.name',
    phase: 'announced',
  } as const;

  it('a feature gets its own message in the right shape; an error in it is reported by name', () => {
    const handle = vi.fn<(message: unknown) => void>();
    const failed = vi.fn<(error: Error) => void>();
    const { routes } = hostOf(
      { a: { messages: { event_state: on(toEventState, handle) } } },
      failed,
    );
    routes.get('event_state')?.(state);
    routes.get('event_state')?.({ ...state, phase: 'nope' });
    expect(handle.mock.calls).toEqual([[state]]);
    handle.mockImplementation(() => {
      throw new Error('no banner');
    });
    routes.get('event_state')?.(state);
    expect(failed.mock.calls[0]?.[0].message).toBe(
      'a message event_state failed: Error: no banner',
    );
  });

  it('refuses a message with two readers', () => {
    const part: ClientFeaturePart = { messages: { event_state: on(toEventState, vi.fn()) } };
    expect(() => hostOf({ a: part, b: part })).toThrow(
      'two features read the message "event_state"',
    );
  });

  it('a message of the core reaches everybody who wants to hear it, as they stand', () => {
    const log: string[] = [];
    const died = (id: string) => ({ hears: { died: () => log.push(id) } });
    hostOf({ b: died('b'), quiet: {}, a: died('a') }).hear('died', { killerId: null });
    expect(log).toEqual(['b', 'a']);
  });
});

describe('things in the world and the key F (M4.20, R6c)', () => {
  const at = { x: 1, z: 2 };
  function world() {
    const took: string[] = [];
    const near = new Set<string>();
    const key = (name: string, order: number, where?: typeof at) => ({
      order,
      offer: (): KeyOffer | null =>
        near.has(name) ? { take: () => took.push(name), ...(where ? { at: where } : {}) } : null,
    });
    const host = hostOf({
      person: {
        picks: { owns: (id) => id <= -1000, interact: (id) => took.push(`person ${id}`) },
        keys: [key('person', KEY_ORDER.person, at)],
      },
      // One feature may stand at two places of the order.
      object: { keys: [key('in sight', KEY_ORDER.in_sight, at), key('object', KEY_ORDER.object)] },
      totem: { keys: [key('totem', KEY_ORDER.place)] },
    });
    return { host, took, near };
  }

  it('a click belongs to whoever knows the id', () => {
    const { host, took } = world();
    host.picked(-1001)?.interact(-1001);
    expect(took).toEqual(['person -1001']);
    expect(host.picked(7)).toBeNull();
  });

  it('F: a quest object in reach, a person, a totem, an object in sight, else it only picks up', () => {
    const { host, took, near } = world();
    expect(host.takeKey()).toBe(false);
    for (const name of ['in sight', 'totem', 'person', 'object']) {
      near.add(name);
      expect(host.takeKey()).toBe(true);
    }
    expect(took).toEqual(['in sight', 'totem', 'person', 'object']);
  });

  it('whoever shows the key at its own thing sees who is before it and where the next one is', () => {
    const { host, took, near } = world();
    expect([host.taken(KEY_ORDER.place), host.nextAt(KEY_ORDER.place)]).toEqual([false, null]);
    near.add('totem').add('in sight');
    expect([host.taken(KEY_ORDER.place), host.nextAt(KEY_ORDER.place)]).toEqual([false, at]);
    near.add('person');
    expect(host.taken(KEY_ORDER.place)).toBe(true);
    near.delete('in sight');
    expect(host.nextAt(KEY_ORDER.place)).toBeNull();
    expect(took).toEqual([]);
  });
});

describe('startFeatures (M4.20, R6c)', () => {
  const NAME = serviceToken<string>('test.name');
  const start = (features: readonly ClientFeature[], failed = vi.fn()) =>
    startFeatures(features, {} as CoreContext, new TokenMap(), STAGE, failed);

  it('services: provided once, asked for later; windows and keys belong to the host', () => {
    const seen: unknown[] = [];
    const host = start([
      {
        id: 'a',
        create(ctx) {
          ctx.provide(NAME, 'a');
          return {};
        },
      },
      {
        id: 'b',
        create: (ctx) => ({
          died: () => seen.push(ctx.use(NAME), ctx.find(serviceToken('nobody')), ctx.windows),
          selfReady: () => seen.push(ctx.keys.taken(KEY_ORDER.place)),
        }),
      },
    ]);
    host.died();
    host.selfReady();
    expect(seen).toEqual(['a', null, host.windows, false]);
  });

  it('one that cannot be created is reported, the world runs without it', () => {
    const failed = vi.fn<(error: Error) => void>();
    const died = vi.fn();
    const broken: ClientFeature = {
      id: 'broken',
      create(ctx) {
        ctx.use(NAME);
        return {};
      },
    };
    start([broken, { id: 'a', create: () => ({ died }) }], failed).died();
    expect(failed.mock.calls[0]?.[0].message).toBe(
      'broken could not start: Error: nobody provides "test.name": is its owner in `after`?',
    );
    expect(died).toHaveBeenCalledTimes(1);
  });
});
