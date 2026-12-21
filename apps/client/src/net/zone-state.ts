/**
 * Watches the zone room's Schema state through the SDK's callback API and forwards plain
 * snapshots of the players and mobs, so rendering never holds live Schema instances.
 */
import { Callbacks } from '@colyseus/sdk';
import type { MobStateView, PlayerStateView } from '@ronnage/protocol';
import type { RoomLike } from './connection';

/** Copy of one `state.players` entry (see `PlayerStateView`). */
export interface PlayerSnapshot {
  id: number;
  name: string;
  classId: string;
  x: number;
  z: number;
  heading: number;
  moving: boolean;
  level: number;
  hpPct: number;
  dead: boolean;
  /** M4.3: encoded appearance (`PlayerStateView.appearance`; decode with `decodeAppearance`). */
  appearance: string;
}

/** Copy of one `state.mobs` entry (see `MobStateView`, M3). */
export interface MobSnapshot {
  id: number;
  templateId: string;
  nameKey: string;
  level: number;
  model: string;
  color: string;
  scale: number;
  x: number;
  z: number;
  heading: number;
  moving: boolean;
  hpPct: number;
  dead: boolean;
  /** M4.5: attacks on sight (`MobStateView.aggressive`). */
  aggressive: boolean;
  /** M4.5: entity the mob attacks, 0 = none (`MobStateView.targetId`). */
  targetId: number;
}

export interface ZoneStateListener {
  playerAdded(player: PlayerSnapshot): void;
  playerChanged(player: PlayerSnapshot): void;
  playerRemoved(id: number): void;
  playerCount(count: number): void;
  mobAdded(mob: MobSnapshot): void;
  mobChanged(mob: MobSnapshot): void;
  mobRemoved(id: number): void;
}

type Unsubscribe = () => void;

/**
 * The part of `@colyseus/schema`'s `StateCallbackStrategy` used here, typed with the protocol's
 * state views (the client has no Schema classes: the state is decoded by reflection).
 */
export interface ZoneStateCallbacks {
  onAdd(
    property: 'players',
    handler: (player: PlayerStateView, key: string) => void,
    immediate?: boolean,
  ): Unsubscribe;
  onAdd(
    property: 'mobs',
    handler: (mob: MobStateView, key: string) => void,
    immediate?: boolean,
  ): Unsubscribe;
  onRemove(
    property: 'players',
    handler: (player: PlayerStateView, key: string) => void,
  ): Unsubscribe;
  onRemove(property: 'mobs', handler: (mob: MobStateView, key: string) => void): Unsubscribe;
  onChange(instance: PlayerStateView | MobStateView, handler: () => void): Unsubscribe;
  listen(
    property: 'playerCount',
    handler: (value: number, previous: number) => void,
    immediate?: boolean,
  ): Unsubscribe;
}

/** SDK callbacks of a real Colyseus room (the decoder lives on `room.serializer`). */
export function sdkStateCallbacks(room: RoomLike): ZoneStateCallbacks {
  // Boundary cast: the SDK types callbacks by the Schema class, which the client does not have.
  return Callbacks.get(room as never) as unknown as ZoneStateCallbacks;
}

export function snapshotOf(player: PlayerStateView): PlayerSnapshot {
  return {
    id: player.id,
    name: player.name,
    classId: player.classId,
    x: player.x,
    z: player.z,
    heading: player.heading,
    moving: player.moving,
    level: player.level,
    hpPct: player.hpPct,
    dead: player.dead,
    // Static per player (M4.3); a missing field (not decoded yet) reads as "class defaults".
    appearance: typeof player.appearance === 'string' ? player.appearance : '',
  };
}

export function mobSnapshotOf(mob: MobStateView): MobSnapshot {
  return {
    id: mob.id,
    templateId: mob.templateId,
    nameKey: mob.nameKey,
    level: mob.level,
    model: mob.model,
    color: mob.color,
    scale: mob.scale,
    x: mob.x,
    z: mob.z,
    heading: mob.heading,
    moving: mob.moving,
    hpPct: mob.hpPct,
    dead: mob.dead,
    // M4.5 (protocol v6); a field not decoded yet reads as "not aggressive" / "no target".
    aggressive: mob.aggressive === true,
    targetId: typeof mob.targetId === 'number' ? mob.targetId : 0,
  };
}

/**
 * Subscribes `listener` to player and mob additions, changes and removals (existing entries are
 * reported as added right away) and to `playerCount`. Returns a function that unsubscribes
 * everything.
 */
export function watchZoneState(
  room: RoomLike,
  listener: ZoneStateListener,
  getCallbacks: (room: RoomLike) => ZoneStateCallbacks = sdkStateCallbacks,
): Unsubscribe {
  const callbacks = getCallbacks(room);
  const perPlayer = new Map<string, Unsubscribe>();
  const perMob = new Map<string, Unsubscribe>();
  const unsubscribers: Unsubscribe[] = [];

  unsubscribers.push(
    callbacks.onAdd('players', (player, key) => {
      perPlayer.get(key)?.();
      listener.playerAdded(snapshotOf(player));
      perPlayer.set(
        key,
        callbacks.onChange(player, () => listener.playerChanged(snapshotOf(player))),
      );
    }),
    callbacks.onRemove('players', (_player, key) => {
      perPlayer.get(key)?.();
      perPlayer.delete(key);
      // The map key is `playerKey(entityId)`; the removed instance may already be detached.
      listener.playerRemoved(Number(key));
    }),
    callbacks.onAdd('mobs', (mob, key) => {
      perMob.get(key)?.();
      listener.mobAdded(mobSnapshotOf(mob));
      perMob.set(
        key,
        callbacks.onChange(mob, () => listener.mobChanged(mobSnapshotOf(mob))),
      );
    }),
    callbacks.onRemove('mobs', (_mob, key) => {
      perMob.get(key)?.();
      perMob.delete(key);
      // The map key is `mobKey(entityId)`.
      listener.mobRemoved(Number(key));
    }),
    callbacks.listen('playerCount', (count) => listener.playerCount(count)),
  );

  return () => {
    for (const unsubscribe of unsubscribers) unsubscribe();
    for (const unsubscribe of perPlayer.values()) unsubscribe();
    for (const unsubscribe of perMob.values()) unsubscribe();
    perPlayer.clear();
    perMob.clear();
  };
}
