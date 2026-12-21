import type { MobStateView, PlayerStateView } from '@ronnage/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { RoomLike } from './connection';
import { watchZoneState, type ZoneStateCallbacks, type ZoneStateListener } from './zone-state';

type PlayerHandler = (player: PlayerStateView, key: string) => void;
type MobHandler = (mob: MobStateView, key: string) => void;

/** Minimal stand-in for the SDK callback strategy: records handlers, lets tests fire them. */
class FakeCallbacks implements ZoneStateCallbacks {
  add: PlayerHandler[] = [];
  removeHandlers: PlayerHandler[] = [];
  mobAdd: MobHandler[] = [];
  mobRemove: MobHandler[] = [];
  change = new Map<PlayerStateView | MobStateView, Array<() => void>>();
  count: Array<(value: number, previous: number) => void> = [];
  unsubscribed = 0;

  private track<T>(list: T[], handler: T): () => void {
    list.push(handler);
    return () => {
      this.unsubscribed++;
      list.splice(list.indexOf(handler), 1);
    };
  }
  onAdd(property: 'players', handler: PlayerHandler): () => void;
  onAdd(property: 'mobs', handler: MobHandler): () => void;
  onAdd(property: 'players' | 'mobs', handler: PlayerHandler | MobHandler) {
    return property === 'players'
      ? this.track(this.add, handler as PlayerHandler)
      : this.track(this.mobAdd, handler as MobHandler);
  }
  onRemove(property: 'players', handler: PlayerHandler): () => void;
  onRemove(property: 'mobs', handler: MobHandler): () => void;
  onRemove(property: 'players' | 'mobs', handler: PlayerHandler | MobHandler) {
    return property === 'players'
      ? this.track(this.removeHandlers, handler as PlayerHandler)
      : this.track(this.mobRemove, handler as MobHandler);
  }
  onChange(instance: PlayerStateView | MobStateView, handler: () => void) {
    const list = this.change.get(instance) ?? [];
    this.change.set(instance, list);
    return this.track(list, handler);
  }
  listen(_property: 'playerCount', handler: (value: number, previous: number) => void) {
    return this.track(this.count, handler);
  }
}

function listener() {
  return {
    playerAdded: vi.fn<ZoneStateListener['playerAdded']>(),
    playerChanged: vi.fn<ZoneStateListener['playerChanged']>(),
    playerRemoved: vi.fn<ZoneStateListener['playerRemoved']>(),
    playerCount: vi.fn<ZoneStateListener['playerCount']>(),
    mobAdded: vi.fn<ZoneStateListener['mobAdded']>(),
    mobChanged: vi.fn<ZoneStateListener['mobChanged']>(),
    mobRemoved: vi.fn<ZoneStateListener['mobRemoved']>(),
  };
}

const room = {} as RoomLike;

describe('watchZoneState', () => {
  it('forwards plain snapshots of added, changed and removed players', () => {
    const callbacks = new FakeCallbacks();
    const events = listener();
    watchZoneState(room, events, () => callbacks);

    const live = {
      id: 3,
      name: 'Bořek',
      classId: 'class.warden',
      x: 1,
      z: 2,
      heading: 0,
      moving: false,
      level: 1,
      hpPct: 100,
      dead: false,
      appearance: '',
    };
    callbacks.add.forEach((handler) => handler(live, '3'));
    expect(events.playerAdded).toHaveBeenCalledWith({ ...live });
    expect(events.playerAdded.mock.calls[0]?.[0]).not.toBe(live);

    live.x = 5;
    callbacks.change.get(live)?.forEach((handler) => handler());
    expect(events.playerChanged).toHaveBeenCalledWith(expect.objectContaining({ id: 3, x: 5 }));

    callbacks.removeHandlers.forEach((handler) => handler(live, '3'));
    expect(events.playerRemoved).toHaveBeenCalledWith(3);
    expect(callbacks.change.get(live)).toEqual([]);

    callbacks.count.forEach((handler) => handler(2, 1));
    expect(events.playerCount).toHaveBeenCalledWith(2);
  });

  it('copies the encoded appearance (M4.3) and reads a missing one as empty', () => {
    const callbacks = new FakeCallbacks();
    const events = listener();
    watchZoneState(room, events, () => callbacks);
    const base = {
      id: 7,
      name: 'Dobra',
      classId: 'class.rune_mage',
      x: 0,
      z: 0,
      heading: 0,
      moving: false,
      level: 2,
      hpPct: 100,
      dead: false,
    };
    const appearance = 'body=slender;skin=olive;hair=long;hair_color=black;beard=none';
    callbacks.add.forEach((handler) => handler({ ...base, appearance }, '7'));
    expect(events.playerAdded.mock.calls[0]?.[0].appearance).toBe(appearance);
    callbacks.add.forEach((handler) =>
      handler({ ...base, id: 8, appearance: undefined as unknown as string }, '8'),
    );
    expect(events.playerAdded.mock.calls[1]?.[0].appearance).toBe('');
  });

  it('unsubscribes everything, including per-player change handlers', () => {
    const callbacks = new FakeCallbacks();
    const unwatch = watchZoneState(room, listener(), () => callbacks);
    const live = {
      id: 1,
      name: 'Vesna',
      classId: 'class.rune_mage',
      x: 0,
      z: 0,
      heading: 1,
      moving: true,
      level: 1,
      hpPct: 100,
      dead: false,
      appearance: '',
    };
    callbacks.add.forEach((handler) => handler(live, '1'));

    unwatch();
    expect(callbacks.add).toEqual([]);
    expect(callbacks.removeHandlers).toEqual([]);
    expect(callbacks.count).toEqual([]);
    expect(callbacks.mobAdd).toEqual([]);
    expect(callbacks.mobRemove).toEqual([]);
    expect(callbacks.change.get(live)).toEqual([]);
  });

  it('forwards plain snapshots of added, changed and removed mobs', () => {
    const callbacks = new FakeCallbacks();
    const events = listener();
    const unwatch = watchZoneState(room, events, () => callbacks);
    const wolf = {
      id: 42,
      templateId: 'mob.grey_wolf',
      nameKey: 'mob.grey_wolf.name',
      level: 2,
      model: 'wolf',
      color: '#808890',
      scale: 1,
      x: 10,
      z: 12,
      heading: 0.5,
      moving: true,
      hpPct: 100,
      dead: false,
      aggressive: true,
      targetId: 0,
    };
    callbacks.mobAdd.forEach((handler) => handler(wolf, '42'));
    expect(events.mobAdded).toHaveBeenCalledWith({ ...wolf });
    expect(events.mobAdded.mock.calls[0]?.[0]).not.toBe(wolf);

    wolf.hpPct = 0;
    wolf.dead = true;
    callbacks.change.get(wolf)?.forEach((handler) => handler());
    expect(events.mobChanged).toHaveBeenCalledWith(
      expect.objectContaining({ id: 42, hpPct: 0, dead: true }),
    );

    callbacks.mobRemove.forEach((handler) => handler(wolf, '42'));
    expect(events.mobRemoved).toHaveBeenCalledWith(42);
    expect(callbacks.change.get(wolf)).toEqual([]);
    expect(events.playerAdded).not.toHaveBeenCalled();
    unwatch();
  });
});
