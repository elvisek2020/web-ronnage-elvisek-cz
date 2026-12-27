import {
  CONTENT_FORMAT_VERSION,
  type ContentBundle,
  encodeBlockedRuns,
  encodeGroundRuns,
  GROUND_TYPES,
  MAP_CELL_SIZE_M,
  type MovementRules,
  SCENE_GROUND_CELL_SIZE_M,
  type ZoneMap,
} from '@ronnage/content-schema';
import { GAME_MODULES } from '@ronnage/sim';
import { pino } from 'pino';
import type { GameServerDeps } from '../src/app';
import { createEmailVerificationGate } from '../src/auth/email-verification';
import { CharacterSaveBarrier } from '../src/characters/save-barrier';
import { createMetrics } from '../src/metrics';
import { inventoryRulesOf } from '../src/inventory';
import { createMemoryEventRepository } from '../src/persistence/memory-events';
import { createMemoryInventoryRepository } from '../src/persistence/memory-inventory';
import { createMemoryModerationRepository } from '../src/persistence/memory-moderation';

/** Balance used by server tests (M2: `movement` and `aoi` are read by the sim modules). */
export const TEST_BALANCE: ContentBundle['balance'] = {
  xp_curve: { base: 100, exponent: 2, max_level: 10 },
  // M5: bag of 20 places; loot rules as content/balance.yaml at M5 design time.
  inventory: { slots: 20, max_stack: 999, use_cooldown_s: 10 },
  loot: {
    protect_s: 30,
    despawn_s: 120,
    pickup_range_m: 2.5,
    approach_max_m: 30,
    nearest_radius_m: 12,
    scatter_radius_m: 0.9,
    max_ground_items: 400,
    // M4.10 (ADR 0035): as in content/balance.yaml (protect_s/despawn_s stay at the M5 values here).
    auto_pickup_radius_m: 3.5,
    expiry_warning_s: 5,
  },
  currency: { id: 'currency.test_coin', name_key: 'currency.test_coin.name' },
  character: { max_per_account: 1, name: { min_length: 3, max_length: 16 }, reserved_names: [] },
  movement: {
    player_speed_mps: 5,
    max_target_distance_m: 80,
    max_path_length_m: 160,
    // M4.2: equal to max_path_length_m, so fixtures never produce partial paths unless a test raises it.
    max_detour_path_length_m: 160,
    snap_radius_m: 2,
    max_search_nodes: 100000,
    search_credit_per_s: 25000,
    search_budget_per_tick: 120000,
    search_nodes_when_busy: 2000,
    max_waypoints: 48,
    // M4.5 (ADR 0016): running at the M4.5 design value; tests pin it on purpose and do not follow
    // content/balance.yaml (M4.8.1 raised the real run_factor to 1.8).
    run_factor: 1.4,
    run_combat_lockout_s: 4,
    // M4.6 (ADR 0022): keyboard steering timeout, as in content/balance.yaml.
    steer_timeout_s: 0.6,
  },
  aoi: { cell_size_m: 32, radius_cells: 1, hysteresis_m: 2 },
  // M3 (combat, vitals, spawn, ai); same numbers as content/balance.yaml at design time.
  combat: {
    range_tolerance_m: 0.5,
    miss_chance: 0.05,
    crit_chance: 0.08,
    crit_multiplier: 1.75,
    damage_variance: 0.15,
    defense_constant: 50,
    min_damage: 1,
    approach_margin_m: 0.3,
    max_target_distance_m: 40,
    repath_interval_ms: 500,
    repath_min_shift_m: 1,
    max_chase_path_m: 60,
    logout_linger_max_s: 30,
  },
  regen: {
    out_of_combat_s: 8,
    player_hp_pct_per_s: 0.02,
    player_mp_pct_per_s: 0.02,
    mob_hp_pct_per_s: 0.1,
    sit_factor: 3,
  },
  spawn: { corpse_s: 4, spawn_attempts: 20 },
  ai: {
    think_interval_ms: 500,
    wander_radius_m: 6,
    wander_pause_s: { min: 4, max: 10 },
    wander_speed_factor: 0.4,
    chase: { provoked_s: 4, max_leash_factor: 1.5, evade_after_s: 4, evade_level_gap: 3 },
  },
  // M4: xp_to_next = round(100 * L^2) for max_level 10; neutral attributes = class base numbers.
  progression: {
    xp_to_next: [100, 400, 900, 1600, 2500, 3600, 4900, 6400, 8100],
    level_diff_xp: { free_levels: 2, penalty_per_level: 0.25, min_factor: 0.1 },
    death_xp_penalty_pct: 0,
  },
  stats: {
    attribute_base: 10,
    hp_per_con: 0.015,
    pdef_per_con: 0.01,
    mp_per_will: 0.015,
    mdef_per_will: 0.01,
    patk_per_str: 0.02,
    matk_per_int: 0.02,
    atk_speed_per_dex: 0.01,
    min_atk_speed: 0.1,
    crit_per_dex: 0.004,
    crit_max: 0.35,
  },
  // M4.5: difficulty colour bands (client presentation; the server only validates them).
  ui: {
    con_bands: { trivial_max: -5, easy_max: -2, even_max: 1, hard_max: 3 },
    rarity_colors: { common: '#d9d4c7', uncommon: '#62c556', rare: '#4f95e8', epic: '#b06ae6' },
    rare_mob_color: '#e8c04a',
    loot_label_radius_m: 6,
  },
  // M7 (ADR 0031): as in content/balance.yaml at design time.
  skills: {
    gcd_s: 1,
    range_tolerance_m: 0.5,
    miss_chance: 0.03,
    magic_crit_chance: 0.05,
    heal_variance: 0.1,
    max_effects_per_entity: 12,
    mob_use_chance: 0.35,
    interrupt_on_damage: false,
    hotbar_slots: 5,
  },
  // M6 (ADR 0049, ADR 0050): as in content/balance.yaml at design time.
  npc: { talk_range_m: 2.5, approach_max_m: 40, leave_range_m: 6, prompt_range_m: 5 },
  shop: {
    sell_factor: { material: 1, weapon: 0.2, armor: 0.2, consumable: 0.25 },
    max_buy_qty: 99,
    buyback_slots: 10,
    buyback_keep_s: 900,
    confirm_price_share: 0.5,
  },
};

/**
 * M4.3: minimal appearance/assets/visuals parts (schema-valid; asset ids need not exist). One
 * `body` slot with one option; tests of the customisation build a richer catalog.
 */
export const TEST_APPEARANCE: ContentBundle['appearance'] = {
  slots: [{ id: 'body', kind: 'body', name_key: 'ui.appearance.slot.body' }],
  options: {
    body: [
      { id: 'base', name_key: 'appearance.body.base', model: 'asset.test_body', deprecated: false },
    ],
  },
  outfits: { ranger: { parts_by_body: { base: ['asset.test_outfit'] } } },
};
/**
 * M4.3: a richer customisation catalog for the appearance tests (not the real content): a body
 * slot, a tint with a deprecated option and a part with a warden-only option.
 */
export const RICH_APPEARANCE: ContentBundle['appearance'] = {
  slots: [
    { id: 'body', kind: 'body', name_key: 'ui.appearance.slot.body' },
    { id: 'skin', kind: 'tint', target: 'skin', name_key: 'ui.appearance.slot.skin' },
    { id: 'hair', kind: 'part', name_key: 'ui.appearance.slot.hair' },
  ],
  options: {
    body: [
      { id: 'sturdy', name_key: 'appearance.body.sturdy', model: 'asset.b1', deprecated: false },
      { id: 'slender', name_key: 'appearance.body.slender', model: 'asset.b2', deprecated: false },
    ],
    skin: [
      { id: 'fair', name_key: 'appearance.skin.fair', color: '#ecc7ab', deprecated: false },
      { id: 'tan', name_key: 'appearance.skin.tan', color: '#ad7c55', deprecated: false },
      { id: 'ashen', name_key: 'appearance.skin.ashen', color: '#999999', deprecated: true },
    ],
    hair: [
      { id: 'none', name_key: 'appearance.hair.none', deprecated: false },
      { id: 'long', name_key: 'appearance.hair.long', parts: ['asset.h1'], deprecated: false },
      {
        id: 'crest',
        name_key: 'appearance.hair.crest',
        parts: ['asset.h2'],
        classes: ['class.warden'],
        deprecated: false,
      },
    ],
  },
  outfits: {
    ranger: { parts_by_body: { sturdy: ['asset.o1'], slender: ['asset.o2'] } },
    peasant: { parts_by_body: { sturdy: ['asset.o3'], slender: ['asset.o4'] } },
  },
};

/** Class defaults matching RICH_APPEARANCE (warden, rune mage and the room tests' fighter). */
export const RICH_DEFAULTS = {
  'class.warden': { body: 'sturdy', skin: 'fair', hair: 'crest' },
  'class.rune_mage': { body: 'slender', skin: 'tan', hair: 'long' },
  'class.test_fighter': { body: 'slender', skin: 'tan', hair: 'none' },
} as const satisfies Record<string, Record<string, string>>;

/** `content` with RICH_APPEARANCE and RICH_DEFAULTS on the classes it has. */
export function withRichAppearance(content: ContentBundle): ContentBundle {
  const classes = Object.fromEntries(
    Object.entries(content.classes).map(([id, value]) => [
      id,
      {
        ...value,
        appearance: {
          ...value.appearance,
          defaults: { ...(RICH_DEFAULTS as Record<string, Record<string, string>>)[id] },
        },
      },
    ]),
  );
  return { ...content, appearance: RICH_APPEARANCE, classes };
}

export const TEST_ASSETS: ContentBundle['assets'] = {
  budget: { total_bytes: 1, first_entry_bytes: 1 },
  packs: {},
  files: {},
};
const TEST_CLIP = { asset: 'asset.test_anim', clip: 'Idle' } as const;
export const TEST_VISUALS: ContentBundle['visuals'] = {
  characters: {
    animations: {
      idle: TEST_CLIP,
      walk: TEST_CLIP,
      run: TEST_CLIP,
      attack_melee: TEST_CLIP,
      attack_cast: TEST_CLIP,
      hit: TEST_CLIP,
      death: TEST_CLIP,
    },
    gear: {},
    creatures: {},
    rules: {
      run_speed_mps: 3,
      idle_speed_mps: 0.2,
      crossfade_s: 0.2,
      attack_max_speedup: 2,
      character_height_m: 1.8,
    },
  },
  world: {
    terrain: { tile_m: 4, layers: {}, outer: 'asset.test_texture' },
    water: { texture: 'asset.test_texture', flow_mps: 0, color: '#336699', opacity: 0.8 },
    props: {},
  },
};

/**
 * M4.7: chat and moderation rules for server tests (same numbers as content/moderation.yaml at
 * design time, tiny word lists: `zlobr*` blocked, `bubak*` profanity, `bubakov` allowed).
 */
export const TEST_MODERATION: NonNullable<ContentBundle['moderation']> = {
  chat: {
    say_radius_m: 30,
    rate: { per_s: 1, burst: 3 },
    zone_rate: { per_s: 0.2, burst: 2 },
    new_character: {
      age_minutes: 30,
      rate: { per_s: 0.25, burst: 2 },
      zone_rate: { per_s: 0.05, burst: 1 },
    },
    repeat: { window_s: 30, max_same: 2 },
    max_repeated_chars: 5,
    ring_buffer_lines: 500,
  },
  reports: { context_lines: 20, context_max_age_s: 900, max_per_hour: 5 },
  blocks: { max_per_account: 100 },
  gm: { context_mute_minutes: 15 },
  filter: {
    leet: { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' },
    blocked: ['zlobr*'],
    profanity: ['bubak*'],
    allow: ['bubakov'],
    links: { block: true, tlds: ['cz', 'com', 'net', 'org'] },
  },
};

/**
 * Empty content so server tests do not depend on the real content set (or on content:build
 * having run).
 */
export function emptyContent(): ContentBundle {
  return {
    format_version: CONTENT_FORMAT_VERSION,
    mobs: {},
    items: {},
    skills: {},
    drop_tables: {},
    zones: {},
    classes: {},
    shops: {},
    npcs: {},
    dialogues: {},
    maps: {},
    balance: TEST_BALANCE,
    appearance: TEST_APPEARANCE,
    assets: TEST_ASSETS,
    visuals: TEST_VISUALS,
    // M4.6: the first-steps guide (client only; schema-valid minimum).
    tutorial: {
      version: 1,
      auto_start_max_level: 3,
      steps: [
        {
          id: 'move',
          title_key: 'ui.tutorial.step.move.title',
          text_key: 'ui.tutorial.step.move.text',
          trigger: { type: 'move', distance_m: 8 },
        },
      ],
    },
    moderation: TEST_MODERATION,
    i18n: { cs: {} },
  };
}

/** Small zone used by room tests (not the real content). */
export const TEST_ZONE: ContentBundle['zones'][string] = {
  id: 'zone.test_meadow',
  name_key: 'zone.test_meadow.name',
  size: { width: 100, depth: 100 },
  spawn_point: { x: 50, z: 50 },
  spawns: [],
  npcs: [],
  areas: [],
};

/** Class used by room tests (presence only checks that the class exists). */
export const TEST_CLASS: ContentBundle['classes'][string] = {
  id: 'class.test_fighter',
  name_key: 'class.test_fighter.name',
  description_key: 'class.test_fighter.description',
  appearance: { color: '#808080', outfit: 'ranger', attack_anim: 'melee', defaults: {} },
  attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, will: 10 },
  base_hp: 100,
  base_mp: 50,
  hp_per_level: 10,
  mp_per_level: 5,
  combat: { patk: 15, pdef: 10, matk: 0, mdef: 0, atk_speed: 1, attack_range: 2 },
  growth: { patk: 0, pdef: 0, matk: 0, mdef: 0 },
  starting_zone: TEST_ZONE.id,
  starting_items: [],
  // M7: skill tests pass their own class (`skills` content of M7.md §8.6).
  skills: [],
};

/** Content with TEST_ZONE and TEST_CLASS (what the real GAME_MODULES need to run). */
export function testContent(): ContentBundle {
  return {
    ...emptyContent(),
    zones: { [TEST_ZONE.id]: TEST_ZONE },
    classes: { [TEST_CLASS.id]: TEST_CLASS },
  };
}

/** TEST_BALANCE with some movement rules replaced (e.g. a higher speed keeps room tests short). */
export function testBalance(movement: Partial<MovementRules> = {}): ContentBundle['balance'] {
  return { ...TEST_BALANCE, movement: { ...TEST_BALANCE.movement, ...movement } };
}

/** Axis-aligned blocked rectangle of a test map in metres: x in [x0, x1), z in [z0, z1). */
export interface BlockedRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/**
 * A compiled map (what content-build produces from a .tmj) of `width` x `depth` metres: all grass
 * and walkable except the blocked rectangles (cells whose centre lies inside one).
 */
export function compiledTestMap(
  id: ZoneMap['id'],
  width: number,
  depth: number,
  blocked: readonly BlockedRect[],
): ZoneMap {
  const cols = Math.round(width / MAP_CELL_SIZE_M);
  const rows = Math.round(depth / MAP_CELL_SIZE_M);
  const cells = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    const z = (row + 0.5) * MAP_CELL_SIZE_M;
    for (let col = 0; col < cols; col++) {
      const x = (col + 0.5) * MAP_CELL_SIZE_M;
      if (blocked.some((r) => x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1)) {
        cells[row * cols + col] = 1;
      }
    }
  }
  const groundCols = Math.round(width / SCENE_GROUND_CELL_SIZE_M);
  const groundRows = Math.round(depth / SCENE_GROUND_CELL_SIZE_M);
  return {
    id,
    source: `${id.slice('map.'.length)}.tmj`,
    width_m: width,
    depth_m: depth,
    nav: { cell_size_m: MAP_CELL_SIZE_M, cols, rows, blocked_runs: encodeBlockedRuns(cells) },
    ground: {
      cell_size_m: SCENE_GROUND_CELL_SIZE_M,
      cols: groundCols,
      rows: groundRows,
      palette: [...GROUND_TYPES],
      runs: encodeGroundRuns(new Uint8Array(groundCols * groundRows)),
    },
    spawns: [],
    areas: [],
    props: [],
  };
}

/**
 * Small walled test zone for movement tests (M2.md §6.7): 120 x 120 m with a compiled map whose
 * only obstacle is a 10 x 10 m "house" at x in [60, 70), z in [20, 30). Its centre (65, 25) is
 * 5 m from the nearest walkable cell, beyond `snap_radius_m`, so a move there is `blocked`.
 */
export const WALLED_HOUSE: BlockedRect = { x0: 60, x1: 70, z0: 20, z1: 30 };
export const WALLED_MAP: ZoneMap = compiledTestMap('map.test_walled', 120, 120, [WALLED_HOUSE]);
export const WALLED_ZONE: ContentBundle['zones'][string] = {
  id: 'zone.test_walled',
  name_key: 'zone.test_walled.name',
  size: { width: 120, depth: 120 },
  spawn_point: { x: 20, z: 60 },
  map: WALLED_MAP.id,
  spawns: [],
  npcs: [],
  areas: [],
};

/** Large open test zone without a map (all walkable) for AOI tests: 300 x 300 m = 10 x 10 cells of 32 m. */
export const OPEN_ZONE: ContentBundle['zones'][string] = {
  id: 'zone.test_plain',
  name_key: 'zone.test_plain.name',
  size: { width: 300, depth: 300 },
  spawn_point: { x: 150, z: 150 },
  spawns: [],
  npcs: [],
  areas: [],
};

/** Content with one zone (and its map, if any) plus TEST_CLASS. */
export function zoneContent(
  zone: ContentBundle['zones'][string],
  options: { maps?: readonly ZoneMap[]; balance?: ContentBundle['balance'] } = {},
): ContentBundle {
  return {
    ...emptyContent(),
    zones: { [zone.id]: zone },
    classes: { [TEST_CLASS.id]: { ...TEST_CLASS, starting_zone: zone.id } },
    maps: Object.fromEntries((options.maps ?? []).map((map) => [map.id, map])),
    balance: options.balance ?? TEST_BALANCE,
  };
}

/**
 * Game server deps for tests: the real GAME_MODULES on test content, and placeholder token
 * verifier / character repository that reject every join (room tests pass fakes from
 * `support-room.ts`, HTTP tests pass `api`) through `overrides`.
 */
export function testDeps(overrides: Partial<GameServerDeps> = {}): GameServerDeps {
  return {
    zoneId: TEST_ZONE.id,
    content: testContent(),
    modules: GAME_MODULES,
    tokens: { verify: () => Promise.resolve(null) },
    characters: {
      listByAccount: () => Promise.resolve([]),
      findOwned: () => Promise.resolve(null),
      create: () => Promise.reject(new Error('not used in room tests')),
      saveState: () => Promise.resolve({ ok: false, reason: 'not_found' }),
      firstCharacterIdOfAccount: () => Promise.resolve(null),
      softDelete: () => Promise.resolve({ ok: false, reason: 'not_found' }),
      chooseName: () => Promise.resolve({ ok: false, reason: 'not_found' }),
    },
    // Verification off (answers `verified`, never touches the repository); zone-join-email tests
    // pass their own gate.
    emailGate: createEmailVerificationGate(
      { findById: () => Promise.reject(new Error('not used: verification is off')) },
      false,
    ),
    reconnectWindowS: 0,
    autosaveIntervalS: 0,
    saveBarrier: new CharacterSaveBarrier(),
    // M4.7: every account is a player without sanctions unless a test sets otherwise.
    moderation: createMemoryModerationRepository(),
    moderationPollIntervalS: 0,
    // M5: in-memory InventoryService on the test content (room tests may pass their own).
    inventory: createMemoryInventoryRepository(inventoryRulesOf(testContent())),
    // M5.1: in-memory event history and CLI queue (room tests may pass their own).
    events: createMemoryEventRepository(),
    tickRateHz: 10,
    serverVersion: '20260101.0000',
    logger: pino({ level: 'silent' }),
    metrics: createMetrics(),
    seed: 1,
    pingDb: () => Promise.resolve(true),
    gracefulShutdown: false,
    ...overrides,
  };
}

/** A test mob template (M3) with hand-made numbers; override per scenario. */
export function testMob(
  id: `mob.${string}`,
  overrides: {
    stats?: Partial<ContentBundle['mobs'][string]['stats']>;
    ai?: Partial<ContentBundle['mobs'][string]['ai']>;
    respawnS?: number;
    level?: number;
  } = {},
): ContentBundle['mobs'][string] {
  return {
    id,
    name_key: `${id}.name`,
    level: overrides.level ?? 1,
    rank: 'normal',
    appearance: { model: 'boar', color: '#7a5230', scale: 1.25 },
    stats: {
      hp: 50,
      mp: 0,
      patk: 8,
      pdef: 5,
      matk: 0,
      mdef: 0,
      atk_speed: 1,
      move_speed: 4,
      attack_range: 1.5,
      ...overrides.stats,
    },
    ai: { type: 'passive', aggro_range: 0, leash_range: 20, ...overrides.ai },
    xp: 10,
    sp: 1,
    respawn_s: overrides.respawnS ?? 10,
    skills: [],
  };
}

/**
 * Combat room tests (M3.md §6): a weak passive mob that dies in a few hits and respawns quickly,
 * and a strong aggressive mob that kills a test character with one hit. Both spawn exactly at
 * the centre of their circle (radius 0) so positions are known.
 */
export const WEAK_MOB = testMob('mob.test_vole', {
  level: 2,
  stats: { hp: 25, patk: 1, pdef: 0, atk_speed: 0.5 },
  respawnS: 2,
});
export const STRONG_MOB = testMob('mob.test_brute', {
  level: 9,
  stats: { hp: 5000, patk: 900, pdef: 50, atk_speed: 2, move_speed: 3, attack_range: 2 },
  ai: { type: 'aggressive', aggro_range: 6, leash_range: 20 },
  respawnS: 300,
});
export const WEAK_MOB_AT = { x: 60, z: 60 } as const;
export const STRONG_MOB_AT = { x: 240, z: 240 } as const;

/**
 * 300 x 300 m open zone (no map) for combat tests; the town spawn point (150, 150) lies in an AOI
 * cell (32 m) that sees neither mob.
 */
export const COMBAT_ZONE: ContentBundle['zones'][string] = {
  id: 'zone.test_arena',
  name_key: 'zone.test_arena.name',
  size: { width: 300, depth: 300 },
  spawn_point: { x: 150, z: 150 },
  spawns: [
    { mob: WEAK_MOB.id, count: 1, center: WEAK_MOB_AT, radius: 0 },
    { mob: STRONG_MOB.id, count: 1, center: STRONG_MOB_AT, radius: 0 },
  ],
  npcs: [],
  areas: [],
};

/** Content of the combat zone: both test mobs, TEST_CLASS, a short corpse time. */
export function combatContent(): ContentBundle {
  const content = zoneContent(COMBAT_ZONE, {
    balance: {
      ...TEST_BALANCE,
      spawn: { ...TEST_BALANCE.spawn, corpse_s: 1 },
      // Twice the real value: a leave right after a kill still lingers for sure.
      regen: { ...TEST_BALANCE.regen, fight_over_s: 3 },
    },
  });
  return { ...content, mobs: { [WEAK_MOB.id]: WEAK_MOB, [STRONG_MOB.id]: STRONG_MOB } };
}
