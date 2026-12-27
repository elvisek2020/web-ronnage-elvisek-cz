/**
 * Watches the zone room's Schema state through the SDK's callback API and forwards plain
 * snapshots of the players and mobs, so rendering never holds live Schema instances.
 * M5: also the ground drops (`state.loot`, optional listener methods `lootAdded/Changed/Removed`).
 */
import { Callbacks } from '@colyseus/sdk';
import type { LootStateView, MobStateView, PlayerStateView } from '@ronnage/protocol';
import type { BranchAnswer } from '@ronnage/content-schema';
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
  /** M4.8 (protocol v8): seated (`PlayerStateView.sitting`); the figure shows the seated pose. */
  sitting: boolean;
  /** M4.3: encoded appearance (`PlayerStateView.appearance`; decode with `decodeAppearance`). */
  appearance: string;
  /** M5: item id of the equipped weapon / off-hand item, '' = none (`PlayerStateView.weapon`). */
  weapon: string;
  offhand: string;
  /** M7 (protocol v9): skill id being cast, '' when none (`PlayerStateView.casting`). */
  casting: string;
  /** M7: full cast length in ms, 0 when not casting. */
  castMs: number;
  /** M7: the player's selected target, 0 = none (`/assist`, target of target). */
  targetId: number;
  /** M4.19: a bot of the server (`PlayerStateView.bot`). */
  bot?: boolean;
  /** M6.5: worn clothes (`encodeWorn`), '' = none; undefined = the server does not say (docs/modules/client-armour.md). */
  worn?: string;
  /** P1: the current of a gully carries the character (`PlayerStateView.ride`); absent = no. */
  ride?: true;
  /** V3: the steps of the seven buckles as `encodeBuckles` text (`PlayerStateView.buckles`); absent = none. */
  buckles?: string;
  /** R3: his answer (`PlayerStateView.answer`), also one that staff lent itself; absent = none. */
  answer?: BranchAnswer;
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
  /** M5: named rare mob (`MobStateView.rare`). */
  rare: boolean;
  /** M7 (protocol v9): skill id being cast, '' when none. */
  casting: string;
  /** M7: full cast length in ms, 0 when not casting. */
  castMs: number;
  /** M5.1 (protocol v9): town invasion mob (`MobStateView.eventMob`). */
  eventMob: boolean;
}

/** M5: copy of one `state.loot` entry (see `LootStateView`). */
export interface LootSnapshot {
  id: number;
  /** Item content id, or the currency id for money. */
  itemId: string;
  nameKey: string;
  rarity: string;
  qty: number;
  x: number;
  z: number;
  /** Owner's current entity id while protected (0 = the owner is not here, or anybody). */
  ownerId: number;
  /** Only the owner may pick it up now (M5 review correctness-3). */
  isProtected: boolean;
  /** M4.10 (protocol v10): the last `expiry_warning_s` seconds before the drop despawns. */
  expiring: boolean;
}

export interface ZoneStateListener {
  playerAdded(player: PlayerSnapshot): void;
  playerChanged(player: PlayerSnapshot): void;
  playerRemoved(id: number): void;
  /** Real players in the zone (the staff panel). */
  playerCount(count: number): void;
  /** All characters in the zone, bots included (the status panel). */
  characterCount?(count: number): void;
  mobAdded(mob: MobSnapshot): void;
  mobChanged(mob: MobSnapshot): void;
  mobRemoved(id: number): void;
  /** M5: a ground drop entered the area of interest (existing ones are reported right away). */
  lootAdded?(loot: LootSnapshot): void;
  /** M5: a drop changed (`ownerId` / `isProtected`: the protection ended, the owner relogged). */
  lootChanged?(loot: LootSnapshot): void;
  /** M5: a drop was picked up, despawned or left the area of interest. */
  lootRemoved?(id: number): void;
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
  onAdd(
    property: 'loot',
    handler: (loot: LootStateView, key: string) => void,
    immediate?: boolean,
  ): Unsubscribe;
  onRemove(property: 'loot', handler: (loot: LootStateView, key: string) => void): Unsubscribe;
  onChange(
    instance: PlayerStateView | MobStateView | LootStateView,
    handler: () => void,
  ): Unsubscribe;
  listen(
    property: 'playerCount' | 'characterCount',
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
    // M4.8: a state without the field (not decoded yet) reads as standing.
    sitting: player.sitting === true,
    // Static per player (M4.3); a missing field (not decoded yet) reads as "class defaults".
    appearance: typeof player.appearance === 'string' ? player.appearance : '',
    // M5 (protocol v9); a field not decoded yet reads as "nothing equipped".
    weapon: typeof player.weapon === 'string' ? player.weapon : '',
    offhand: typeof player.offhand === 'string' ? player.offhand : '',
    // M7 (protocol v9); fields not decoded yet read as "not casting" / "no target".
    casting: typeof player.casting === 'string' ? player.casting : '',
    castMs: typeof player.castMs === 'number' ? player.castMs : 0,
    targetId: typeof player.targetId === 'number' ? player.targetId : 0,
    ...(player.bot === true ? { bot: true } : {}),
    // M6.5: absent = a server that does not say, never „wears nothing“.
    ...(typeof player.worn === 'string' ? { worn: player.worn } : {}),
    ...(player.ride === true ? { ride: true as const } : {}),
    ...(typeof player.buckles === 'string' && player.buckles !== ''
      ? { buckles: player.buckles }
      : {}),
    ...(player.answer === 'stay' || player.answer === 'go' ? { answer: player.answer } : {}),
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
    // M5 (protocol v9).
    rare: mob.rare === true,
    // M7 (protocol v9).
    casting: typeof mob.casting === 'string' ? mob.casting : '',
    castMs: typeof mob.castMs === 'number' ? mob.castMs : 0,
    // M5.1 (protocol v9).
    eventMob: mob.eventMob === true,
  };
}

export function lootSnapshotOf(loot: LootStateView): LootSnapshot {
  return {
    id: loot.id,
    itemId: typeof loot.itemId === 'string' ? loot.itemId : '',
    nameKey: typeof loot.nameKey === 'string' ? loot.nameKey : '',
    rarity: typeof loot.rarity === 'string' ? loot.rarity : 'common',
    qty: typeof loot.qty === 'number' ? loot.qty : 1,
    x: loot.x,
    z: loot.z,
    ownerId: typeof loot.ownerId === 'number' ? loot.ownerId : 0,
    isProtected: loot.isProtected === true,
    expiring: loot.expiring === true,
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
  const perLoot = new Map<string, Unsubscribe>();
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
    callbacks.listen('characterCount', (count) => listener.characterCount?.(count)),
  );
  // M5: ground drops (only when the listener wants them; older listeners stay unchanged).
  if (listener.lootAdded || listener.lootChanged || listener.lootRemoved) {
    unsubscribers.push(
      callbacks.onAdd('loot', (loot, key) => {
        perLoot.get(key)?.();
        listener.lootAdded?.(lootSnapshotOf(loot));
        perLoot.set(
          key,
          callbacks.onChange(loot, () => listener.lootChanged?.(lootSnapshotOf(loot))),
        );
      }),
      callbacks.onRemove('loot', (_loot, key) => {
        perLoot.get(key)?.();
        perLoot.delete(key);
        // The map key is `lootKey(entityId)`.
        listener.lootRemoved?.(Number(key));
      }),
    );
  }

  return () => {
    for (const unsubscribe of unsubscribers) unsubscribe();
    for (const unsubscribe of perPlayer.values()) unsubscribe();
    for (const unsubscribe of perMob.values()) unsubscribe();
    for (const unsubscribe of perLoot.values()) unsubscribe();
    perPlayer.clear();
    perMob.clear();
    perLoot.clear();
  };
}
