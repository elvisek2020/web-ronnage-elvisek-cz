import { describe, expect, it } from 'vitest';
import { createEventBus, type EmittedEvent } from './events';

describe('EventBus', () => {
  it('delivers typed payloads in subscription order', () => {
    const bus = createEventBus();
    const calls: string[] = [];
    bus.on('entity.created', ({ entity }) => calls.push(`a${entity}`));
    bus.on('entity.created', ({ entity }) => calls.push(`b${entity}`));
    bus.on('entity.destroyed', ({ entity }) => calls.push(`x${entity}`));
    bus.emit('entity.created', { entity: 1 });
    expect(calls).toEqual(['a1', 'b1']);
  });

  it('onAny sees nested emits in emission order (depth-first)', () => {
    const bus = createEventBus();
    const log: EmittedEvent[] = [];
    bus.onAny((e) => log.push(e));
    bus.on('entity.created', ({ entity }) => bus.emit('entity.destroyed', { entity }));
    bus.emit('entity.created', { entity: 7 });
    expect(log).toEqual([
      { type: 'entity.created', payload: { entity: 7 } },
      { type: 'entity.destroyed', payload: { entity: 7 } },
    ]);
  });

  it('unsubscribe removes exactly one subscription and is idempotent', () => {
    const bus = createEventBus();
    let count = 0;
    const handler = () => (count += 1);
    const off1 = bus.on('entity.created', handler);
    bus.on('entity.created', handler);
    off1();
    off1();
    bus.emit('entity.created', { entity: 1 });
    expect(count).toBe(1);

    const offAny = bus.onAny(handler);
    offAny();
    bus.emit('entity.created', { entity: 1 });
    expect(count).toBe(2);
  });

  it('changes made during a dispatch apply from the next emit', () => {
    const bus = createEventBus();
    const calls: string[] = [];
    const offB = bus.on('entity.created', () => {
      calls.push('a');
      offB2();
      bus.on('entity.created', () => calls.push('late'));
    });
    const offB2 = bus.on('entity.created', () => calls.push('b'));
    bus.emit('entity.created', { entity: 1 });
    expect(calls).toEqual(['a', 'b']);
    offB();
    bus.emit('entity.created', { entity: 2 });
    expect(calls).toEqual(['a', 'b', 'late']);
  });

  it('propagates handler errors to the emitter', () => {
    const bus = createEventBus();
    bus.on('entity.created', () => {
      throw new Error('boom');
    });
    expect(() => bus.emit('entity.created', { entity: 1 })).toThrow('boom');
  });
});
