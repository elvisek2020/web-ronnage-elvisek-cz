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

describe('chains of events (R2.3)', () => {
  const step = (patch: Partial<EventStateMessage> = {}): EventStateMessage => ({
    id: 'event.foreign_fire',
    kind: 'chain',
    nameKey: 'event.foreign_fire.name',
    phase: 'running',
    step: 'smoke',
    need: 3,
    done: 1,
    out: [2],
    mobsLeft: 4,
    remainingMs: 300_000,
    ...patch,
  });

  it('keeps a step beside an invasion, each with its own part', () => {
    const store = new EventStore();
    store.applyState(invasion(), 0);
    store.applyState(step(), 0);
    store.applyProgress({ id: 'event.ashen_raid', share: 0.1, eligible: false });
    store.applyProgress({ id: 'event.foreign_fire', share: 0.5, eligible: true });
    expect(store.chain?.state.out).toEqual([2]);
    expect([store.progress?.share, store.chainProgress?.share]).toEqual([0.1, 0.5]);
    // The invasion ends: the part in the chain stays.
    store.applyState(invasion({ phase: 'ended' }), 0);
    expect([store.progress, store.chainProgress?.share]).toEqual([null, 0.5]);
  });

  it('every step begins without a part, also when the one before was only just over', () => {
    const store = new EventStore();
    store.applyState(step({ phase: 'success', outcome: 'success' }), 0);
    store.applyProgress({ id: 'event.foreign_fire', share: 1, eligible: true });
    store.applyState(step({ phase: 'ended', outcome: 'success' }), 0);
    expect(store.chain).toBeNull();
    store.applyState(step({ phase: 'announced', step: 'trail' }), 0);
    expect(store.chain?.state.step).toBe('trail');
    expect(store.chainProgress).toBeNull();
  });

  it('an aftermath lasts until it is said to be over or the room is new', () => {
    const store = new EventStore();
    const changes: EventStoreChange[] = [];
    store.subscribe((change) => changes.push(change));
    const id = 'event.foreign_fire';
    const quiet = { chainId: id, id: 'quiet_night', nameKey: 'event.quiet.name', untilMs: 61_000 };
    store.applyAftermath(
      { id, aftermath: 'quiet_night', nameKey: 'event.quiet.name', remainingMs: 60_000 },
      1000,
    );
    expect(store.aftermaths).toEqual([quiet]);
    store.applyAftermath({ id, aftermath: null }, 2000);
    store.applyAftermath({ id, aftermath: null }, 3000);
    expect(store.aftermaths).toEqual([]);
    expect(changes).toEqual([
      { type: 'aftermath', chainId: id, aftermath: quiet },
      { type: 'aftermath', chainId: id, aftermath: null },
    ]);
    store.applyAftermath({ id, aftermath: 'x', nameKey: 'n', remainingMs: 1 }, 0);
    store.reset();
    expect(store.aftermaths).toEqual([]);
  });

  it('the same room again after a lost connection: only what it says anew goes on', () => {
    const store = new EventStore();
    const changes: EventStoreChange[] = [];
    store.subscribe((change) => changes.push(change));
    // Nothing goes on: nothing is said.
    store.sameRoomAgain();
    expect(changes).toEqual([]);

    const id = 'event.foreign_fire';
    store.applyState(invasion(), 0);
    store.applyProgress({ id: 'event.ashen_raid', share: 0.1, eligible: false });
    store.applyState(boost(), 0);
    store.applyState(step(), 0);
    store.applyProgress({ id, share: 0.5, eligible: true });
    store.applyAftermath({ id, aftermath: 'smother', nameKey: 'n', remainingMs: 1000 }, 0);
    changes.length = 0;
    store.sameRoomAgain();
    expect(changes.map((change) => ('kind' in change ? change.kind : change.type))).toEqual([
      ...['progress', 'invasion', 'xp_boost', 'progress', 'chain', 'aftermath'],
    ]);
    expect([store.invasion, store.xpBoost, store.chain, store.aftermaths]).toEqual([
      ...[null, null, null],
      [],
    ]);
    // The next step runs already; the part in the one before is not its part, nor is that of the raid.
    store.applyState(step({ step: 'trail' }), 0);
    store.applyState(invasion({ wave: 2 }), 0);
    expect([store.chainProgress, store.progress]).toEqual([null, null]);
  });

  it('what the room says of ends the client has forgotten already changes nothing', () => {
    const store = new EventStore();
    const id = 'event.foreign_fire';
    store.applyState(step(), 0);
    store.applyAftermath({ id, aftermath: 'smother', nameKey: 'n', remainingMs: 1000 }, 0);
    store.sameRoomAgain();
    const changes: EventStoreChange[] = [];
    store.subscribe((change) => changes.push(change));
    store.applyState(step({ phase: 'ended' }), 0);
    store.applyAftermath({ id, aftermath: null }, 0);
    // No entry before and none after: nobody hears, shows or writes anything of it.
    expect(changes).toEqual([{ type: 'state', kind: 'chain', entry: null, previous: null }]);
  });
});
