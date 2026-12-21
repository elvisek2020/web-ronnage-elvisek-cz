/**
 * Test helpers for scenario tests (`@ronnage/sim/testing`). Pure, like the rest of sim;
 * never imported by production code.
 */
import {
  CONTENT_FORMAT_VERSION,
  encodeBlockedRuns,
  MAP_CELL_SIZE_M,
  type Balance,
  type CharacterClass,
  type CombatRules,
  type ContentBundle,
  type Mob as MobTemplate,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import type {
  EmittedEvent,
  GameModule,
  SimContext,
  SimProfiler,
  Simulation,
  TickReport,
} from '../core';
import { createSimulation } from '../core';

/** Combat rules of `createTestContent` (= content/balance.yaml at M3 design time). */
export const TEST_COMBAT_RULES: CombatRules = {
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
};

/** Test progression rules (M4): xp_to_next = round(100 * L^2) for max_level 10. */
export const TEST_PROGRESSION_RULES: Balance['progression'] = {
  xp_to_next: [100, 400, 900, 1600, 2500, 3600, 4900, 6400, 8100],
  level_diff_xp: { free_levels: 2, penalty_per_level: 0.25, min_factor: 0.1 },
  death_xp_penalty_pct: 0,
};

/** Test stat rules (M4); with attributes at 10 a level-1 character has its class base numbers. */
export const TEST_STAT_RULES: Balance['stats'] = {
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
};

/**
 * M4.3 parts (the sim never reads them): the smallest schema-valid customisation catalog, licence
 * manifest and render mapping. Asset ids need not exist here (content-build checks references).
 */
export const TEST_APPEARANCE_CATALOG: ContentBundle['appearance'] = {
  slots: [{ id: 'body', kind: 'body', name_key: 'ui.appearance.slot.body' }],
  options: {
    body: [
      { id: 'base', name_key: 'appearance.body.base', model: 'asset.test_body', deprecated: false },
    ],
  },
  outfits: { test: { parts_by_body: { base: ['asset.test_outfit'] } } },
};
export const TEST_ASSET_MANIFEST: ContentBundle['assets'] = {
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
/** Class visuals of test classes (M4.3 shape). */
export const TEST_CLASS_APPEARANCE: CharacterClass['appearance'] = {
  color: '#808080',
  outfit: 'test',
  attack_anim: 'melee',
  defaults: { body: 'base' },
};

/**
 * Smallest valid content bundle; scenario tests override only the sections they need.
 * Must track ContentBundleSchema (testing/fixtures.test.ts parses it to catch drift).
 */
export function createTestContent(overrides: Partial<ContentBundle> = {}): ContentBundle {
  return {
    format_version: CONTENT_FORMAT_VERSION,
    mobs: {},
    items: {},
    skills: {},
    drop_tables: {},
    zones: {},
    classes: {},
    shops: {},
    maps: {},
    balance: {
      xp_curve: { base: 100, exponent: 2, max_level: 10 },
      inventory: { slots: 20 },
      currency: { id: 'currency.test_coin', name_key: 'currency.test_coin.name' },
      character: {
        max_per_account: 1,
        name: { min_length: 3, max_length: 16 },
        reserved_names: [],
      },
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
        // M4.5 (ADR 0016): running, same numbers as content/balance.yaml at design time.
        run_factor: 1.4,
        run_combat_lockout_s: 4,
        // M4.6 (ADR 0022): keyboard steering timeout, as in content/balance.yaml.
        steer_timeout_s: 0.6,
      },
      aoi: { cell_size_m: 32, radius_cells: 1, hysteresis_m: 2 },
      combat: TEST_COMBAT_RULES,
      regen: {
        out_of_combat_s: 8,
        player_hp_pct_per_s: 0.02,
        player_mp_pct_per_s: 0.02,
        mob_hp_pct_per_s: 0.1,
      },
      spawn: { corpse_s: 4, spawn_attempts: 20 },
      ai: {
        think_interval_ms: 500,
        wander_radius_m: 6,
        wander_pause_s: { min: 4, max: 10 },
        wander_speed_factor: 0.4,
      },
      progression: TEST_PROGRESSION_RULES,
      stats: TEST_STAT_RULES,
      ui: { con_bands: { trivial_max: -5, easy_max: -2, even_max: 1, hard_max: 3 } },
    },
    appearance: TEST_APPEARANCE_CATALOG,
    assets: TEST_ASSET_MANIFEST,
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
    i18n: { cs: {} },
    ...overrides,
  };
}

export interface TestSimulationOptions {
  modules: readonly GameModule[];
  seed?: number;
  tickMs?: number;
  content?: ContentBundle;
  /** Optional timing hook (see `SimProfiler`). */
  profiler?: SimProfiler;
}

/** `createSimulation` with test defaults: seed 42, 100 ms ticks, `createTestContent()`. */
export function createTestSimulation(options: TestSimulationOptions): Simulation {
  return createSimulation({
    modules: options.modules,
    seed: options.seed ?? 42,
    tickMs: options.tickMs ?? 100,
    content: options.content ?? createTestContent(),
    ...(options.profiler ? { profiler: options.profiler } : {}),
  });
}

/**
 * A SimContext over the simulation's own world, bus, rng, clock and content (M3), so tests can call
 * module APIs such as `planMove` or `applyDamage` between steps. Events emitted through it show up
 * in the next step's report; rng draws advance the simulation's stream.
 */
export function contextOf(sim: Simulation): SimContext {
  return {
    world: sim.world,
    bus: sim.bus,
    rng: sim.rng,
    clock: sim.clock,
    content: sim.content,
    tickMs: sim.tickMs,
  };
}

/** Steps `ticks` times and returns the reports. */
export function runTicks(sim: Simulation, ticks: number): TickReport[] {
  return Array.from({ length: ticks }, () => sim.step());
}

/** Flattened event log of the given reports, in emission order. */
export function eventLog(reports: readonly TickReport[]): EmittedEvent[] {
  return reports.flatMap((r) => r.events);
}

/**
 * Small compiled map for scenario tests (M2), drawn as ASCII: one string per row (row 0 = north,
 * z = 0), one character per MAP_CELL_SIZE_M cell, `#` = blocked, anything else walkable. All
 * rows must have the same length. Ground is a single `grass` grid at the nav resolution, so the
 * result validates with ZoneMapSchema. Never use the real game map in sim tests.
 */
export function createTestMap(id: `map.${string}`, rows: readonly string[]): ZoneMap {
  const cols = rows[0]?.length ?? 0;
  if (cols === 0 || rows.some((row) => row.length !== cols)) {
    throw new Error('createTestMap: rows must be non-empty and of equal length');
  }
  const cells = rows.flatMap((row) => [...row].map((ch) => (ch === '#' ? 1 : 0)));
  return {
    id,
    source: `${id.replace(/^map\./, '')}.tmj`,
    width_m: cols * MAP_CELL_SIZE_M,
    depth_m: rows.length * MAP_CELL_SIZE_M,
    nav: {
      cell_size_m: MAP_CELL_SIZE_M,
      cols,
      rows: rows.length,
      blocked_runs: encodeBlockedRuns(cells),
    },
    ground: {
      cell_size_m: MAP_CELL_SIZE_M,
      cols,
      rows: rows.length,
      palette: ['grass'],
      runs: [cols * rows.length, 0],
    },
    spawns: [],
    areas: [],
    props: [],
  };
}

/**
 * Test zone (no mobs, no NPCs). With `map`, the size is taken from the map and `zone.map`
 * references it; without, the zone is an open (all-walkable) rectangle of `size`.
 */
export function createTestZone(options: {
  id: `zone.${string}`;
  spawn: { x: number; z: number };
  size?: { width: number; depth: number };
  map?: ZoneMap;
}): Zone {
  const { id, spawn, map } = options;
  const size = map
    ? { width: map.width_m, depth: map.depth_m }
    : (options.size ?? { width: 100, depth: 100 });
  return {
    id,
    name_key: `${id}.name`,
    ...(map ? { map: map.id } : {}),
    size,
    spawn_point: { x: spawn.x, z: spawn.z },
    spawns: [],
    npcs: [],
    areas: [],
  };
}

/**
 * Test class (M3) with the given combat numbers; HP/MP from `base_hp`/`base_mp`. Never use real
 * game content in sim tests.
 */
export function createTestClass(options: {
  id: `class.${string}`;
  zoneId: `zone.${string}`;
  baseHp?: number;
  baseMp?: number;
  combat?: Partial<CharacterClass['combat']>;
  /** M4: per-level growth (default all 0) and attributes (default all 10 = neutral). */
  growth?: Partial<CharacterClass['growth']>;
  attributes?: Partial<CharacterClass['attributes']>;
}): CharacterClass {
  return {
    id: options.id,
    name_key: `${options.id}.name`,
    description_key: `${options.id}.description`,
    appearance: TEST_CLASS_APPEARANCE,
    attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, will: 10, ...options.attributes },
    base_hp: options.baseHp ?? 100,
    base_mp: options.baseMp ?? 50,
    hp_per_level: 10,
    mp_per_level: 5,
    combat: {
      patk: 15,
      pdef: 10,
      matk: 0,
      mdef: 0,
      atk_speed: 1,
      attack_range: 2,
      ...options.combat,
    },
    growth: { patk: 0, pdef: 0, matk: 0, mdef: 0, ...options.growth },
    starting_zone: options.zoneId,
    starting_items: [],
  };
}

/** Test mob template (M3); override stats/ai/respawn per scenario. */
export function createTestMob(options: {
  id: `mob.${string}`;
  level?: number;
  stats?: Partial<MobTemplate['stats']>;
  ai?: Partial<MobTemplate['ai']>;
  respawnS?: number;
  /** M4: kill reward (defaults 10 XP / 1 SP). */
  xp?: number;
  sp?: number;
}): MobTemplate {
  return {
    id: options.id,
    name_key: `${options.id}.name`,
    level: options.level ?? 1,
    appearance: { model: 'wolf', color: '#808080', scale: 1 },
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
      ...options.stats,
    },
    ai: { type: 'aggressive', aggro_range: 6, leash_range: 20, ...options.ai },
    xp: options.xp ?? 10,
    sp: options.sp ?? 1,
    respawn_s: options.respawnS ?? 10,
  };
}
