import { describe, expect, it } from 'vitest';
import type { RoomLike } from './connection';
import { LagQueue, simulatedLagFromSearch, withSimulatedLag, type LagScheduler } from './lag';

/** Manual timers: `advance(ms)` fires every due timer in time order. */
class FakeScheduler implements LagScheduler {
  private time = 0;
  private timers: Array<{ at: number; run: () => void; id: number }> = [];
  private nextId = 1;
  now(): number {
    return this.time;
  }
  setTimeout(callback: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.push({ at: this.time + ms, run: callback, id });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers = this.timers.filter((timer) => timer.id !== handle);
  }
  advance(ms: number): void {
    const end = this.time + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const next = this.timers[0];
      if (!next || next.at > end) break;
      this.timers.shift();
      this.time = next.at;
      next.run();
    }
    this.time = end;
  }
}

describe('simulatedLagFromSearch', () => {
  it('reads ?lag=<ms> only in dev builds, 0–1000 integers', () => {
    expect(simulatedLagFromSearch('?lag=150', true)).toBe(150);
    expect(simulatedLagFromSearch('?debug=render&lag=0', true)).toBe(0);
    expect(simulatedLagFromSearch('?lag=1000', true)).toBe(1000);
    expect(simulatedLagFromSearch('?lag=150', false)).toBe(0);
    for (const bad of ['?lag=1001', '?lag=-5', '?lag=1.5', '?lag=abc', '?lag=', '']) {
      expect(simulatedLagFromSearch(bad, true)).toBe(0);
    }
  });
});

describe('LagQueue', () => {
  it('runs every call after the delay, in queue order', () => {
    const scheduler = new FakeScheduler();
    const queue = new LagQueue(75, scheduler);
    const log: string[] = [];
    queue.push(() => log.push('a'));
    scheduler.advance(10);
    queue.push(() => log.push('b'));
    queue.push(() => log.push('c'));
    scheduler.advance(64);
    expect(log).toEqual([]);
    scheduler.advance(1);
    expect(log).toEqual(['a']);
    scheduler.advance(10);
    expect(log).toEqual(['a', 'b', 'c']);
    expect(queue.size).toBe(0);
  });

  it('clear drops the queued calls', () => {
    const scheduler = new FakeScheduler();
    const queue = new LagQueue(50, scheduler);
    const log: string[] = [];
    queue.push(() => log.push('a'));
    queue.clear();
    scheduler.advance(100);
    expect(log).toEqual([]);
  });
});

describe('withSimulatedLag', () => {
  function fakeRoom() {
    const handlers = new Map<string, (payload: unknown) => void>();
    const sent: Array<[string, unknown]> = [];
    let pingCallback: ((ms: number) => void) | null = null;
    const room: RoomLike = {
      onMessage<T>(type: string, callback: (payload: T) => void) {
        handlers.set(type, callback as (payload: unknown) => void);
      },
      onLeave: () => undefined,
      onDrop: () => undefined,
      onReconnect: () => undefined,
      leave: () => Promise.resolve(1000),
      send: (type, payload) => sent.push([type, payload]),
      ping: (callback) => {
        pingCallback = callback;
      },
    };
    return {
      room,
      sent,
      deliver: (type: string, payload: unknown) => handlers.get(type)?.(payload),
      pong: (ms: number) => pingCallback?.(ms),
    };
  }

  it('delays sends and messages by half of the round trip each, preserving order', () => {
    const scheduler = new FakeScheduler();
    const fake = fakeRoom();
    const lagged = withSimulatedLag(fake.room, 150, scheduler);
    const received: unknown[] = [];
    lagged.onMessage('steer_ack', (payload) => received.push(payload));
    lagged.onMessage('path', (payload) => received.push(payload));
    lagged.send('steer', { seq: 1 });
    lagged.send('steer', { seq: 2 });
    fake.deliver('steer_ack', 'a');
    fake.deliver('path', 'b');
    scheduler.advance(74);
    expect(fake.sent).toEqual([]);
    expect(received).toEqual([]);
    scheduler.advance(1);
    expect(fake.sent).toEqual([
      ['steer', { seq: 1 }],
      ['steer', { seq: 2 }],
    ]);
    expect(received).toEqual(['a', 'b']);
  });

  it('adds the simulated round trip to the ping and drops queued calls on dispose', () => {
    const scheduler = new FakeScheduler();
    const fake = fakeRoom();
    const lagged = withSimulatedLag(fake.room, 100, scheduler);
    const pings: number[] = [];
    lagged.ping?.((ms) => pings.push(ms));
    fake.pong(20);
    scheduler.advance(50);
    expect(pings).toEqual([120]);
    lagged.send('stop', { seq: 1 });
    lagged.dispose();
    scheduler.advance(100);
    expect(fake.sent).toEqual([]);
  });
});
