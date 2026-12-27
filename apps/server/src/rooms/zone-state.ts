import { schema, t, type SchemaType } from '@colyseus/schema';
import {
  STATE_POSITION_MAX_M,
  type LootStateView,
  type MobStateView,
  type PlayerStateView,
  type ZoneStateView,
} from '@ronnage/protocol';

/**
 * Positions travel as 16-bit quantised floats (~3.1 cm steps over 0..2048 m). NOTE: a quantised field reads back the
 * dequantised value, so compare against the last projected SIM value, never against the field.
 */
const position = () => t.quantized({ min: 0, max: STATE_POSITION_MAX_M, bits: 16 });

/** A visible player character: projection of the sim's `presence.player` + `spatial.position`. */
export const PlayerState = schema(
  {
    /** Sim entity id (also the map key, as a string). */
    id: t.uint32(),
    name: t.string(),
    classId: t.string(),
    x: position(),
    z: position(),
    /** Radians, wrapped into [0, 2π) on the wire (16-bit). */
    heading: t.angle(),
    /** `movement` has an active path for the entity (walk animation on clients). */
    moving: t.boolean(),
    /** Character level (M3: from the DB record). */
    level: t.uint8(),
    /** `hpPercent(hp, maxHp)` of `vitals` (exact HP goes to the owner in `vitals`). */
    hpPct: t.uint8(),
    /** `vitals.dead` present. */
    dead: t.boolean(),
    /**
     * M4.8 (protocol v8, ADR 0025): `rest.Sitting` present (`isSitting`); projected by ZoneRoom
     * (writer W2), false until then.
     */
    sitting: t.boolean(),
    /**
     * M4.3 (protocol v5): resolved appearance as `encodeAppearance` string; static, set once in
     * `onPlayerEntered` from the character record (the sim does not know appearance).
     */
    appearance: t.string(),
    /**
     * M5 (protocol v9): item id in `equip:right_hand` ('' = none), from
     * `inventory.equipment_changed` / the spawn inventory (zone-inventory.ts, writer W2).
     */
    weapon: t.string(),
    /** M5: item id in `equip:left_hand` ('' = none). */
    offhand: t.string(),
    /**
     * M7 (protocol v9, ADR 0031): skill id being cast (`skills.castingOf`), '' when none;
     * projected by ZoneRoom (writer W2), '' until then.
     */
    casting: t.string(),
    /** M7: full cast length in ms (0 when not casting); max 65 s fits (casts are <= 10 s). */
    castMs: t.uint16(),
    /** M7: selected target (`combat.Target`), 0 = none; projected by ZoneRoom (W2). */
    targetId: t.uint32(),
    /** M4.19 (additive): a bot of the server (`account.kind`); static, set in `onPlayerEntered`. */
    bot: t.boolean(),
    /**
     * M6.5 (additive; ADR 0084): the clothes others see (`encodeWorn`), '' = none. Written by the feature `worn`,
     * hence the default.
     */
    worn: t.string().default(''),
    /** R3 (additive; ADR 0093): the answer others see, '' = none. Written by the feature `answers`. */
    answer: t.string().default(''),
    /** P1 (additive; ADR 0095): the current of a gully carries it, absent = no. Written by the feature `tide`. */
    ride: t.boolean().optional(),
    /**
     * V3 (additive, keep LAST; ADR 0097): the buckles others see (`encodeBuckles`), absent or '' = none. Written by the feature `buckles` only for
     * whoever has one.
     */
    buckles: t.string().optional(),
  },
  'PlayerState',
);
export type PlayerState = SchemaType<typeof PlayerState>;

/**
 * A visible mob (M3): projection of `spawn.mob` + `spatial.position` + `vitals.health`. Static
 * fields come from the content template when the mob spawns and never change.
 */
export const MobState = schema(
  {
    id: t.uint32(),
    templateId: t.string(),
    nameKey: t.string(),
    level: t.uint8(),
    model: t.string(),
    color: t.string(),
    scale: t.float32(),
    x: position(),
    z: position(),
    heading: t.angle(),
    moving: t.boolean(),
    hpPct: t.uint8(),
    dead: t.boolean(),
    /** M4.5 (protocol v6): content `ai.type === 'aggressive'`; static. */
    aggressive: t.boolean(),
    /**
     * M4.5 (protocol v6): entity the mob auto-attacks (`autoAttackTargetOf`), 0 = none. Projected
     * every step like `moving` (owner: writer W2). R2.1: while it casts, whom it goes on attacking (`features/fights/zone-aims.ts`).
     */
    targetId: t.uint32(),
    /** M5 (protocol v9): template `rank === 'rare'`; static. */
    rare: t.boolean(),
    /** M7 (protocol v9): skill id being cast, '' when none (mob skills are instant in M7). */
    casting: t.string(),
    /** M7: full cast length in ms (0 when not casting). */
    castMs: t.uint16(),
    /**
     * M5.1 (protocol v9, ADR 0033): spawned by a town invasion (sim `events.mob_spawned`); set by
     * ZoneEvents right after the mob was projected, static afterwards.
     */
    eventMob: t.boolean(),
  },
  'MobState',
);
export type MobState = SchemaType<typeof MobState>;

/**
 * M5 (protocol v9): a ground drop (sim `loot.loot` + `spatial.position`), keyed by
 * `lootKey(entityId)`. Created on `loot.dropped`, `ownerId` follows `loot.owner_changed`, `ownerId`
 * 0 and `isProtected` false on `loot.unprotected`, deleted
 * on `loot.removed` (zone-inventory.ts, writer W2). Same AOI views as players and mobs.
 */
export const LootState = schema(
  {
    id: t.uint32(),
    itemId: t.string(),
    nameKey: t.string(),
    rarity: t.string(),
    qty: t.uint32(),
    x: position(),
    z: position(),
    ownerId: t.uint32(),
    isProtected: t.boolean(),
    /** M4.10 (protocol v10): true from `loot.expiring` on (last `expiry_warning_s` seconds). */
    expiring: t.boolean(),
  },
  'LootState',
);
export type LootState = SchemaType<typeof LootState>;

/**
 * Root state of a ZoneRoom: a projection of the sim, never the source of truth.
 * `players` is keyed by `playerKey(entityId)` (@ronnage/protocol).
 * Changing fields is a protocol change: bump PROTOCOL_VERSION and update `ZoneStateView`.
 *
 * `players` is tagged with `.view()` (AOI, M2.md §6.2): the server-side map holds every player of
 * the zone, but each client only receives the entries its `client.view` (StateView) contains.
 * ZoneRoom mirrors the sim's `aoi.entered` / `aoi.left` into `view.add` / `view.remove`; deleting
 * an entry removes it from every view. `playerCount` counts all players, visible or not, without the bots of the
 * server; `characterCount` counts them too.
 */
export const ZoneState = schema(
  {
    zoneId: t.string(),
    /** Sim tick of the last projected step. */
    tick: t.uint32(),
    playerCount: t.uint16(),
    players: t.map(PlayerState).view(),
    /** AOI-filtered like `players` (M3); keyed by `mobKey(entityId)`. */
    mobs: t.map(MobState).view(),
    /** M5: AOI-filtered like `players`; keyed by `lootKey(entityId)`. */
    loot: t.map(LootState).view(),
    /** All characters in the zone, bots of the server included („Ve hře je # postav“). */
    characterCount: t.uint16(),
  },
  'ZoneState',
);
export type ZoneState = SchemaType<typeof ZoneState>;

// Compile-time guard: the Schema must stay readable through the protocol's view interfaces.
type Assignable<T, U extends T> = U;
export type _PlayerStateMatchesView = Assignable<PlayerStateView, PlayerState>;
export type _MobStateMatchesView = Assignable<MobStateView, MobState>;
export type _LootStateMatchesView = Assignable<LootStateView, LootState>;
export type _ZoneStateMatchesView = Assignable<ZoneStateView, ZoneState>;
