import type { EventStateMessage } from '@ronnage/protocol';
import { describe, expect, it, vi } from 'vitest';
import { EventStore, deadlineOf, remainingOf, type EventStoreChange } from './event-store';

const invasion = (patch: Partial<EventStateMessage> = {}): EventStateMessage => ({
  id: 'event.ashen_raid',
  kind: 'invasion',
  nameKey: 'event.ashen_raid.name',
  phase: 'running',
  wave: 1,
  waves: 3,
  mobsLeft: 4,
  endsAt: 9_999_999,
  remainingMs: 600_000,
  ...patch,
});

const boost = (patch: Partial<EventStateMessage> = {}): EventStateMessage => ({
  id: 'xp_boost',
  kind: 'xp_boost',
  nameKey: 'event.xp_boost.name',
  phase: 'running',
  xpFactor: 2,
  xpSource: 'schedule',
  remainingMs: 3_600_000,
  ...patch,
});

describe('EventStore (M5.1)', () => {
  it('keeps one state per kind and hides ended ones', () => {
    const store = new EventStore();
    store.applyState(invasion(), 1000);
    store.applyState(boost(), 1000);
    expect(store.invasion?.state.wave).toBe(1);
    expect(store.xpBoost?.state.xpFactor).toBe(2);
    store.applyState(invasion({ wave: 2 }), 2000);
    expect(store.invasion?.state.wave).toBe(2);
    store.applyState(invasion({ phase: 'ended', outcome: 'stopped' }), 3000);
    expect(store.invasion).toBeNull();
    expect(store.xpBoost).not.toBeNull();
    store.applyState(boost({ phase: 'ended', xpFactor: undefined }), 3000);
    expect(store.xpBoost).toBeNull();
  });

  it('treats a boost with factor 1 as inactive', () => {
    const store = new EventStore();
    store.applyState(boost({ xpFactor: 1 }), 0);
    expect(store.xpBoost).toBeNull();
  });

  it('counts down from the receipt time, never from endsAt', () => {
    const store = new EventStore();
    // endsAt far in the past on the client clock: irrelevant.
    store.applyState(invasion({ endsAt: 5, remainingMs: 90_000 }), 1_000_000);
    const entry = store.invasion;
    expect(deadlineOf(entry)).toBe(1_090_000);
    expect(remainingOf(entry, 1_030_000)).toBe(60_000);
    expect(remainingOf(entry, 2_000_000)).toBe(0);
    store.applyState(boost({ remainingMs: undefined, xpSource: 'manual' }), 0);
    expect(deadlineOf(store.xpBoost)).toBeNull();
    expect(remainingOf(null, 0)).toBeNull();
  });

  it('shows the own progress only for the current invasion and drops it on a new run', () => {
    const store = new EventStore();
    store.applyProgress({ id: 'event.ashen_raid', share: 0.2, eligible: true });
    expect(store.progress).toBeNull(); // no invasion yet
    store.applyState(invasion(), 0);
    expect(store.progress?.share).toBe(0.2);
    store.applyState(invasion({ phase: 'success', outcome: 'success' }), 10);
    expect(store.progress?.eligible).toBe(true);
    store.applyState(invasion({ phase: 'ended', outcome: 'success' }), 20);
    expect(store.progress).toBeNull();
    store.applyProgress({ id: 'event.ashen_raid', share: 0.4, eligible: true });
    store.applyState(invasion({ phase: 'announced', wave: 0, mobsLeft: undefined }), 30);
    expect(store.progress).toBeNull();
    store.applyProgress({ id: 'event.gate_drill', share: 0.4, eligible: true });
    expect(store.progress).toBeNull(); // another event's progress
  });

  it('notifies listeners and resets', () => {
    const store = new EventStore();
    const changes: EventStoreChange['type'][] = [];
    const unsubscribe = store.subscribe((change) => changes.push(change.type));
    store.applyState(invasion(), 0);
    store.applyProgress({ id: 'event.ashen_raid', share: 0.1, eligible: false });
    store.applyReward({
      id: 'event.ashen_raid',
      nameKey: 'event.ashen_raid.name',
      xp: 1,
      sp: 0,
      currency: 0,
      items: [],
    });
    expect(store.lastReward?.xp).toBe(1);
    store.reset();
    expect(store.invasion).toBeNull();
    expect(store.lastReward).toBeNull();
    expect(changes).toEqual(['state', 'progress', 'reward', 'reset']);
    // An empty store does not announce a reset.
    store.reset();
    expect(changes).toHaveLength(4);
    unsubscribe();
    const listener = vi.fn();
    store.subscribe(listener);
    store.applyState(boost(), 0);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(changes).toHaveLength(4);
  });
});
