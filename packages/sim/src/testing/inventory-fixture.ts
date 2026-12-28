/**
 * M5 scenario fixture shared by the `inventory` and `loot` tests (docs/milestones/M5.md §12.1):
 * an open test zone, two test classes, a handful of invented test items, deterministic drop tables
 * and passive test mobs. Never the real game content. Internal to the sim package's tests.
 */
import type {
  ContentBundle,
  DropTable,
  Item,
  Mob as MobTemplate,
  Zone,
  ZoneMap,
} from '@ronnage/content-schema';
import type { InventorySnapshot } from '@ronnage/shared';
import type {
  EmittedEvent,
  EntityId,
  GameModule,
  SimEvents,
  SimEventType,
  Simulation,
} from '../core';
import { combatModule } from '../modules/combat';
import { inventoryModule } from '../modules/inventory';
import { AutoLoot, lootModule } from '../modules/loot';
import { movementModule } from '../modules/movement';
import { partyModule } from '../modules/party';
import {
  findPlayerEntity,
  PRESENCE_COMMANDS,
  presenceModule,
  type SpawnPayload,
} from '../modules/presence';
import { progressionModule } from '../modules/progression';
import { spatialModule } from '../modules/spatial';
import { SPAWN_COMMANDS, spawnModule } from '../modules/spawn';
import { vitalsModule } from '../modules/vitals';
import {
  createTestClass,
  createTestContent,
  createTestMob,
  createTestSimulation,
  createTestZone,
} from './index';
import { autoCommitInventory, type AutoCommitInventory, type AutoCommitOptions } from './inventory';

/** Every module the M5 scenarios need (no `ai`: test mobs stand still and never fight back). */
export const M5_MODULES: readonly GameModule[] = [
  spatialModule,
  movementModule,
  presenceModule,
  vitalsModule,
  combatModule,
  spawnModule,
  progressionModule,
  partyModule, // D1: progression asks it
  inventoryModule,
  lootModule,
];

export const M5_ZONE_ID = 'zone.test_loot';
export const FIGHTER = 'class.test_fighter';
export const MAGE = 'class.test_mage';

function item(partial: Partial<Item> & Pick<Item, 'id' | 'type'>): Item {
  return {
    name_key: `${partial.id}.name`,
    grade: 'none',
    rarity: 'common',
    icon: 'junk',
    req_level: 1,
    price: 10,
    stackable: false,
    enchantable: false,
    ...partial,
  };
}

/** Test items: weapons, armour, consumables and a material. */
export const M5_ITEMS: Record<string, Item> = Object.fromEntries(
  [
    item({
      id: 'item.test_sword',
      type: 'weapon',
      slot: 'right_hand',
      icon: 'sword',
      classes: [FIGHTER],
      stats: { patk: 5 },
    }),
    item({
      id: 'item.test_blade',
      type: 'weapon',
      slot: 'right_hand',
      icon: 'sword',
      rarity: 'rare',
      classes: [FIGHTER],
      req_level: 3,
      stats: { patk: 9, atk_speed_pct: 10 },
    }),
    item({
      id: 'item.test_staff',
      type: 'weapon',
      slot: 'right_hand',
      icon: 'staff',
      classes: [MAGE],
      stats: { matk: 6 },
    }),
    item({
      id: 'item.test_shield',
      type: 'armor',
      slot: 'left_hand',
      icon: 'shield',
      stats: { pdef: 4, max_hp: 20 },
    }),
    item({
      id: 'item.test_cap',
      type: 'armor',
      slot: 'head',
      icon: 'helmet',
      stats: { pdef: 1 },
    }),
    item({
      id: 'item.test_draught',
      type: 'consumable',
      icon: 'potion_red',
      use: { kind: 'restore_hp', amount: 30 },
      stackable: true,
    }),
    item({
      id: 'item.test_tonic',
      type: 'consumable',
      icon: 'potion_blue',
      use: { kind: 'restore_mp', amount: 20 },
      stackable: true,
    }),
    item({
      id: 'item.test_elixir',
      type: 'consumable',
      icon: 'potion_red',
      req_level: 3,
      use: { kind: 'restore_hp', amount: 60 },
      stackable: true,
    }),
    item({ id: 'item.test_fur', type: 'material', icon: 'hide', price: 1, stackable: true }),
  ].map((i) => [i.id, i]),
);

/** Always exactly: 5 coins, 2 furs, 1 sword (every chance 1, min = max). */
export const RICH_TABLE: DropTable = {
  id: 'drop.test_rich',
  currency: { min: 5, max: 5, chance: 1 },
  groups: [
    { chance: 1, items: [{ item: 'item.test_fur', min: 2, max: 2, weight: 1 }] },
    { chance: 1, items: [{ item: 'item.test_sword', min: 1, max: 1, weight: 1 }] },
  ],
};

/** A table that really rolls (seed tests). */
export const CHANCE_TABLE: DropTable = {
  id: 'drop.test_chance',
  currency: { min: 1, max: 9, chance: 0.5 },
  groups: [
    {
      chance: 0.5,
      items: [
        { item: 'item.test_fur', min: 1, max: 3, weight: 3 },
        { item: 'item.test_draught', min: 1, max: 2, weight: 1 },
      ],
    },
    {
      chance: 0.3,
      items: [
        { item: 'item.test_cap', min: 1, max: 1, weight: 1 },
        { item: 'item.test_shield', min: 1, max: 1, weight: 1 },
      ],
    },
  ],
};

/** A single coin pile of 3 (one drop). */
export const COIN_TABLE: DropTable = {
  id: 'drop.test_coin',
  currency: { min: 3, max: 3, chance: 1 },
  groups: [],
};

const passive = { type: 'passive' as const, aggro_range: 0 };

export function m5Mob(
  id: `mob.${string}`,
  dropTable: string | undefined,
  options: { hp?: number; rank?: MobTemplate['rank'] } = {},
): MobTemplate {
  return createTestMob({
    id,
    ai: passive,
    respawnS: 10_000,
    stats: { hp: options.hp ?? 20, pdef: 0 },
    ...(options.rank ? { rank: options.rank } : {}),
    ...(dropTable ? { dropTable: dropTable as MobTemplate['drop_table'] } : {}),
  });
}

export interface M5ContentOptions {
  /** Mob spawns of the zone (default: none). */
  spawns?: Zone['spawns'];
  mobs?: MobTemplate[];
  /** Bag places (default 20) and max stack (default 999). */
  bagSlots?: number;
  maxStack?: number;
  loot?: Partial<ContentBundle['balance']['loot']>;
  map?: ZoneMap;
  /** Zone spawn point (default 50, 50; give one inside a small test map). */
  spawn?: { x: number; z: number };
}

export function m5Content(options: M5ContentOptions = {}): ContentBundle {
  const base = createTestContent();
  const zone: Zone = {
    ...createTestZone({
      id: M5_ZONE_ID,
      spawn: options.spawn ?? { x: 50, z: 50 },
      size: { width: 200, depth: 200 },
      ...(options.map ? { map: options.map } : {}),
    }),
    spawns: options.spawns ?? [],
  };
  const fighter = createTestClass({ id: FIGHTER, zoneId: M5_ZONE_ID, baseHp: 100, baseMp: 50 });
  const mage = createTestClass({ id: MAGE, zoneId: M5_ZONE_ID, baseHp: 80, baseMp: 100 });
  const mobs = options.mobs ?? [];
  return createTestContent({
    zones: { [zone.id]: zone },
    ...(options.map ? { maps: { [options.map.id]: options.map } } : {}),
    classes: { [FIGHTER]: fighter, [MAGE]: mage },
    items: M5_ITEMS,
    mobs: Object.fromEntries(mobs.map((m) => [m.id, m])),
    drop_tables: {
      [RICH_TABLE.id]: RICH_TABLE,
      [CHANCE_TABLE.id]: CHANCE_TABLE,
      [COIN_TABLE.id]: COIN_TABLE,
    },
    balance: {
      ...base.balance,
      inventory: {
        slots: options.bagSlots ?? 20,
        max_stack: options.maxStack ?? 999,
        use_cooldown_s: 10,
      },
      loot: { ...base.balance.loot, ...options.loot },
    },
  });
}

export interface M5World {
  sim: Simulation;
  db: AutoCommitInventory;
  log: EmittedEvent[];
}

/** A simulation with the M5 modules, the fake InventoryService and an event log. */
export function m5World(
  options: M5ContentOptions & { seed?: number; commit?: AutoCommitOptions } = {},
): M5World {
  const sim = createTestSimulation({
    modules: M5_MODULES,
    seed: options.seed ?? 42,
    content: m5Content(options),
  });
  const db = autoCommitInventory(sim, options.commit);
  const log: EmittedEvent[] = [];
  sim.bus.onAny((event) => log.push(event));
  if ((options.spawns ?? []).length > 0) {
    sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: M5_ZONE_ID } });
    sim.step();
  }
  return { sim, db, log };
}

/** Spawns a player (one step) and returns its entity (M4.10: `autoLoot: false` = manual looting). */
export function spawnPlayer(
  world: M5World,
  characterId: string,
  options: {
    classId?: string;
    x?: number;
    z?: number;
    inventory?: InventorySnapshot;
    level?: number;
    /**
     * M4.10: false = automatic loot pickup off (as after `loot.set_auto {on: false}`, set without
     * an extra step), for scenarios that exercise the manual pickup. Default: on (no component).
     */
    autoLoot?: boolean;
    /** M4.19: a bot of the server. */
    bot?: boolean;
  } = {},
): EntityId {
  const payload: SpawnPayload = {
    characterId,
    name: characterId,
    classId: options.classId ?? FIGHTER,
    zoneId: M5_ZONE_ID,
    position: { x: options.x ?? 50, z: options.z ?? 50, heading: 0 },
    ...(options.level ? { progress: { level: options.level, xp: 0, sp: 0 } } : {}),
    ...(options.inventory ? { inventory: options.inventory } : {}),
    ...(options.bot ? { bot: true } : {}),
  };
  world.sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload });
  const report = world.sim.step();
  const outcome = report.commands.find((c) => c.command.type === PRESENCE_COMMANDS.spawn);
  if (!outcome?.result.ok) throw new Error(`spawn of ${characterId} failed`);
  const entity = findPlayerEntity(world.sim.world, characterId);
  if (entity === undefined) throw new Error(`no entity for ${characterId}`);
  if (options.autoLoot === false) world.sim.world.add(entity, AutoLoot, { on: false });
  return entity;
}

/** Events of one type from a log. */
export function eventsOf<K extends SimEventType>(
  events: readonly EmittedEvent[],
  type: K,
): Array<SimEvents[K]> {
  return events.filter((e) => e.type === type).map((e) => e.payload as SimEvents[K]);
}

/** A test inventory snapshot from `[slot, itemId, qty?]` rows (instance ids `inst-<n>`). */
export function testInventory(
  rows: ReadonlyArray<readonly [string, string, number?]>,
  currency = 0,
  revision = 1,
): InventorySnapshot {
  return {
    revision,
    currency,
    items: rows.map(([slot, itemId, qty], i) => ({
      slot,
      instanceId: `inst-${i + 1}`,
      itemId,
      qty: qty ?? 1,
    })),
  };
}
