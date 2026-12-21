/**
 * Read-only view of the zone room's Colyseus Schema state (server: apps/server/src/rooms/zone-state.ts,
 * which must stay assignable to these interfaces). The protocol package cannot import
 * @colyseus/schema, so the client types `room.state` with these views.
 * Changing fields is a protocol change: bump PROTOCOL_VERSION.
 */

/**
 * Wire range of state positions: `x` and `z` are 16-bit quantised floats over
 * `[0, STATE_POSITION_MAX_M]` (~1.6 cm steps), `heading` a 16-bit angle in `[0, 2π)`. Must equal
 * `MAX_ZONE_EXTENT_M` of @ronnage/content-schema (content-build checks it).
 */
export const STATE_POSITION_MAX_M = 1024;

/**
 * One player character in the client's area of interest (M2: the server's AOI puts only nearby
 * players into each client's `players`, always including the client's own character).
 */
export interface PlayerStateView {
  /** Sim entity id (same value as the map key, as a number). */
  readonly id: number;
  /** Character name as created (display only; uniqueness is case-insensitive). */
  readonly name: string;
  /** Content class id, e.g. `class.warden`. */
  readonly classId: string;
  /** World position in metres (0..zone width / depth), quantised (see STATE_POSITION_MAX_M). */
  readonly x: number;
  readonly z: number;
  /**
   * Facing in radians around +Y, three.js convention: 0 faces +Z, PI/2 faces +X. Quantised and
   * wrapped into [0, 2π): interpolate it along the shortest arc.
   */
  readonly heading: number;
  /** True while the character walks along a path (drives the walk animation). */
  readonly moving: boolean;
  /** Character level (M3: from the DB record; M4 changes it). */
  readonly level: number;
  /** HP in percent 0..100, rounded up (0 only when dead). Exact numbers: `vitals` (own only). */
  readonly hpPct: number;
  /** Dead and waiting for `respawn`. */
  readonly dead: boolean;
  /**
   * M4.3 (protocol v5): the character's resolved appearance as `encodeAppearance` string
   * (`slot=option;…` in catalog slot order). Static: set when the player enters, never changed.
   * Decode with `decodeAppearance`, then `resolveAppearance` (@ronnage/shared) against the class.
   */
  readonly appearance: string;
}

/**
 * One mob in the client's area of interest (M3). Static fields (template, name, level,
 * appearance) arrive once when the mob enters the view.
 */
export interface MobStateView {
  /** Sim entity id (same value as the map key). */
  readonly id: number;
  /** Content id, e.g. `mob.grey_wolf`. */
  readonly templateId: string;
  /** i18n key of the name (content `name_key`). */
  readonly nameKey: string;
  readonly level: number;
  /**
   * Creature model id (content `appearance.model`, `MOB_MODELS`); the client maps it to a model in
   * `visuals.characters.creatures` (M4.3) or its procedural fallback.
   */
  readonly model: string;
  /** Tint `#rrggbb` (content `appearance.color`). */
  readonly color: string;
  /** Uniform scale (content `appearance.scale`). */
  readonly scale: number;
  /** Quantised like players (see STATE_POSITION_MAX_M). */
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly moving: boolean;
  /** HP in percent 0..100, rounded up (0 only when dead). */
  readonly hpPct: number;
  /** Dead: the corpse stays for `balance.spawn.corpse_s`, then the entry is removed. */
  readonly dead: boolean;
  /**
   * M4.5 (protocol v6): the mob attacks players on sight (content `ai.type === 'aggressive'`).
   * Static. Nameplates show an aggression marker (shape + colour).
   */
  readonly aggressive: boolean;
  /**
   * M4.5 (protocol v6): entity id the mob is auto-attacking (or approaching to attack), 0 = none
   * (entity ids start at 1). Target-of-target in the client's target frame; the entity may be
   * outside this client's AOI (then the client shows no name).
   */
  readonly targetId: number;
}

/** Minimal map interface shared by Colyseus `MapSchema` and `Map`. */
export interface ReadonlyStateMap<V> {
  get(key: string): V | undefined;
  forEach(callback: (value: V, key: string) => void): void;
  readonly size: number;
}

export interface ZoneStateView {
  /** Content zone id, e.g. `zone.greenhollow`. */
  readonly zoneId: string;
  /** Sim tick of the last projected step. */
  readonly tick: number;
  /** All player characters in the zone (not only the visible ones in `players`). */
  readonly playerCount: number;
  /** Players in this client's area of interest, incl. its own character; keyed by `playerKey(entityId)`. */
  readonly players: ReadonlyStateMap<PlayerStateView>;
  /** Mobs in this client's area of interest (M3); keyed by `mobKey(entityId)`. */
  readonly mobs: ReadonlyStateMap<MobStateView>;
}

/** Map key of a mob in `ZoneStateView.mobs` (entity ids are unique across players and mobs). */
export function mobKey(entityId: number): string {
  return String(entityId);
}

/** Map key of a player in `ZoneStateView.players`. */
export function playerKey(entityId: number): string {
  return String(entityId);
}
