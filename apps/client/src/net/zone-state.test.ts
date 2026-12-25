import type { LootStateView, MobStateView, PlayerStateView } from '@ronnage/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { RoomLike } from './connection';
import {
  snapshotOf,
  watchZoneState,
  type ZoneStateCallbacks,
  type ZoneStateListener,
} from './zone-state';

type PlayerHandler = (player: PlayerStateView, key: string) => void;
type MobHandler = (mob: MobStateView, key: string) => void;
type LootHandler = (loot: LootStateView, key: string) => void;

/** Minimal stand-in for the SDK callback strategy: records handlers, lets tests fire them. */
class FakeCallbacks implements ZoneStateCallbacks {
  add: PlayerHandler[] = [];
  removeHandlers: PlayerHandler[] = [];
  mobAdd: MobHandler[] = [];
  mobRemove: MobHandler[] = [];
  lootAdd: LootHandler[] = [];
  lootRemove: LootHandler[] = [];
  change = new Map<PlayerStateView | MobStateView | LootStateView, Array<() => void>>();
  count: Array<(value: number, previous: number) => void> = [];
  characters: Array<(value: number, previous: number) => void> = [];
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
  onAdd(property: 'loot', handler: LootHandler): () => void;
  onAdd(property: 'players' | 'mobs' | 'loot', handler: PlayerHandler | MobHandler | LootHandler) {
    if (property === 'loot') return this.track(this.lootAdd, handler as LootHandler);
    return property === 'players'
      ? this.track(this.add, handler as PlayerHandler)
      : this.track(this.mobAdd, handler as MobHandler);
  }
  onRemove(property: 'players', handler: PlayerHandler): () => void;
  onRemove(property: 'mobs', handler: MobHandler): () => void;
  onRemove(property: 'loot', handler: LootHandler): () => void;
  onRemove(
    property: 'players' | 'mobs' | 'loot',
    handler: PlayerHandler | MobHandler | LootHandler,
  ) {
    if (property === 'loot') return this.track(this.lootRemove, handler as LootHandler);
    return property === 'players'
      ? this.track(this.removeHandlers, handler as PlayerHandler)
      : this.track(this.mobRemove, handler as MobHandler);
  }
  onChange(instance: PlayerStateView | MobStateView | LootStateView, handler: () => void) {
    const list = this.change.get(instance) ?? [];
    this.change.set(instance, list);
    return this.track(list, handler);
  }
  listen(
    property: 'playerCount' | 'characterCount',
    handler: (value: number, previous: number) => void,
  ) {
    return this.track(property === 'playerCount' ? this.count : this.characters, handler);
  }
}

function listener() {
  return {
    playerAdded: vi.fn<ZoneStateListener['playerAdded']>(),
    playerChanged: vi.fn<ZoneStateListener['playerChanged']>(),
    playerRemoved: vi.fn<ZoneStateListener['playerRemoved']>(),
    playerCount: vi.fn<ZoneStateListener['playerCount']>(),
    characterCount: vi.fn<NonNullable<ZoneStateListener['characterCount']>>(),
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
      sitting: false,
      appearance: '',
      weapon: '',
      offhand: '',
      casting: '',
      castMs: 0,
      targetId: 0,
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
    expect(events.characterCount).not.toHaveBeenCalled();
    callbacks.characters.forEach((handler) => handler(32, 1));
    expect(events.characterCount).toHaveBeenCalledWith(32);
    expect(events.playerCount).toHaveBeenCalledTimes(1);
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
      sitting: false,
      weapon: '',
      offhand: '',
      casting: '',
      castMs: 0,
      targetId: 0,
    };
    const appearance = 'body=slender;skin=olive;hair=long;hair_color=black;beard=none';
    callbacks.add.forEach((handler) => handler({ ...base, appearance }, '7'));
    expect(events.playerAdded.mock.calls[0]?.[0].appearance).toBe(appearance);
    callbacks.add.forEach((handler) =>
      handler({ ...base, id: 8, appearance: undefined as unknown as string }, '8'),
    );
    expect(events.playerAdded.mock.calls[1]?.[0].appearance).toBe('');
  });

  it('says who is a bot of the server; a missing field is a player (M4.19)', () => {
    const view = { id: 1, name: 'Vlypryka' } as PlayerStateView;
    expect(snapshotOf({ ...view, bot: true }).bot).toBe(true);
    expect(snapshotOf({ ...view, bot: false }).bot).toBeUndefined();
    expect(snapshotOf(view).bot).toBeUndefined();
  });

  it('tells clothes nobody spoke of from wearing nothing (M6.5)', () => {
    const view = { id: 1, name: 'Vlypryka' } as PlayerStateView;
    expect(snapshotOf(view)).not.toHaveProperty('worn');
    expect(snapshotOf({ ...view, worn: '' }).worn).toBe('');
    expect(snapshotOf({ ...view, worn: 'guild_helm,,,,' }).worn).toBe('guild_helm,,,,');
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
      sitting: false,
      appearance: '',
      weapon: '',
      offhand: '',
      casting: '',
      castMs: 0,
      targetId: 0,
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
      rare: false,
      casting: '',
      castMs: 0,
      eventMob: false,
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

describe('watchZoneState loot (M5)', () => {
  const drop = {
    id: 41,
    itemId: 'item.wolf_pelt',
    nameKey: 'item.wolf_pelt.name',
    rarity: 'common',
    qty: 2,
    x: 10,
    z: 12,
    ownerId: 3,
    isProtected: true,
    expiring: false,
  };

  it('forwards added, changed (protection ended) and removed drops', () => {
    const callbacks = new FakeCallbacks();
    const lootAdded = vi.fn();
    const lootChanged = vi.fn();
    const lootRemoved = vi.fn();
    const unwatch = watchZoneState(
      room,
      { ...listener(), lootAdded, lootChanged, lootRemoved },
      () => callbacks,
    );
    const live = { ...drop };
    callbacks.lootAdd.forEach((handler) => handler(live, '41'));
    expect(lootAdded).toHaveBeenCalledWith(drop);
    live.ownerId = 0;
    live.isProtected = false;
    callbacks.change.get(live)?.forEach((handler) => handler());
    expect(lootChanged).toHaveBeenCalledWith({ ...drop, ownerId: 0, isProtected: false });
    callbacks.lootRemove.forEach((handler) => handler(live, '41'));
    expect(lootRemoved).toHaveBeenCalledWith(41);
    expect(callbacks.change.get(live)).toEqual([]);
    unwatch();
    expect(callbacks.lootAdd).toEqual([]);
  });

  it('does not subscribe to the loot map for listeners without loot methods', () => {
    const callbacks = new FakeCallbacks();
    watchZoneState(room, listener(), () => callbacks);
    expect(callbacks.lootAdd).toEqual([]);
    expect(callbacks.lootRemove).toEqual([]);
  });
});
