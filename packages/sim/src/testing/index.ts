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
  type Skill,
  type SkillEffect,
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
import { createWorldFixture } from './world-fixture';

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

/**
 * M4.15 (ADR 0048): long walks as in content/balance.yaml at design time. NOT part of
 * `createTestContent` (absent = the length limits of before M4.15); tests add it on purpose.
 */
export const TEST_ROUTE_RULES: NonNullable<Balance['movement']['route']> = {
  tile_m: 8,
  direct_length_m: 110,
  max_length_m: 4000,
  leg_min_m: 64,
  leg_s: 7,
  refill_min_m: 24,
  refill_s: 2.5,
  overlap_m: 6,
};

/** M5 loot rules of `createTestContent` (= content/balance.yaml at M5 design time). */
export const TEST_LOOT_RULES: Balance['loot'] = {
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
/** M7 skill rules of `createTestContent` (= content/balance.yaml `skills` at M7 design time). */
export const TEST_SKILL_RULES: ContentBundle['balance']['skills'] = {
  gcd_s: 1,
  range_tolerance_m: 0.5,
  miss_chance: 0.03,
  magic_crit_chance: 0.05,
  heal_variance: 0.1,
  max_effects_per_entity: 12,
  mob_use_chance: 0.35,
  interrupt_on_damage: false,
  hotbar_slots: 5,
};

/** R2.1: `balance.marks` as in content/balance.yaml; content with a mark sets it together with `hazards`. */
export const TEST_MARK_RULES: NonNullable<Balance['marks']> = {
  grace_m: 0.3,
  network_ms: 200,
  tick_ms: 100,
  reaction_ms: 600,
  reserve_ms: 200,
  min_warn_s: 1.5,
  min_warn_plain_s: 2,
  max_way_out_m: 8,
};
/** M4.18. Give every world its own copy: `hazardGridFor` remembers the ground by this object. */
export const TEST_HAZARD_RULES: NonNullable<Balance['hazards']> = {
  interval_ms: 500,
  release_ms: 900,
  regen_pause_s: 3,
  grace_s: 30,
  grounds: { ember: { hp_pct_per_s: 0.1, path_cost_m: 6 } },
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
    npcs: {},
    dialogues: {},
    maps: {},
    balance: {
      xp_curve: { base: 100, exponent: 2, max_level: 10 },
      // M5: bag of 20 places; loot rules = content/balance.yaml at M5 design time.
      inventory: { slots: 20, max_stack: 999, use_cooldown_s: 10 },
      loot: TEST_LOOT_RULES,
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
        // M4.5 (ADR 0016): running at the M4.5 design value; tests pin it on purpose and do not
        // follow content/balance.yaml (M4.8.1 raised the real run_factor to 1.8).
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
        // M4.8 (ADR 0025): regeneration multiplier while sitting, as in content/balance.yaml.
        sit_factor: 3,
      },
      spawn: { corpse_s: 4, spawn_attempts: 20 },
      ai: {
        think_interval_ms: 500,
        wander_radius_m: 6,
        wander_pause_s: { min: 4, max: 10 },
        wander_speed_factor: 0.4,
        // M4.13: as in content/balance.yaml at design time.
        chase: { provoked_s: 4, max_leash_factor: 1.5, evade_after_s: 4, evade_level_gap: 3 },
      },
      progression: TEST_PROGRESSION_RULES,
      stats: TEST_STAT_RULES,
      ui: {
        con_bands: { trivial_max: -5, easy_max: -2, even_max: 1, hard_max: 3 },
        rarity_colors: { common: '#d9d4c7', uncommon: '#62c556', rare: '#4f95e8', epic: '#b06ae6' },
        rare_mob_color: '#e8c04a',
        loot_label_radius_m: 6,
      },
      // M7 (ADR 0031): as in content/balance.yaml at design time.
      skills: TEST_SKILL_RULES,
      // M6 (ADR 0049, ADR 0050): as in content/balance.yaml at design time.
      npc: { talk_range_m: 2.5, approach_max_m: 40, leave_range_m: 6, prompt_range_m: 5 },
      shop: {
        sell_factor: { material: 1, weapon: 0.2, armor: 0.2, consumable: 0.25 },
        max_buy_qty: 99,
        buyback_slots: 10,
        buyback_keep_s: 900,
        confirm_price_share: 0.5,
      },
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

/** Runs of the ground of a test map: `~` = palette 1, everything else 0. */
function groundRuns(cells: string): number[] {
  return (cells.match(/~+|[^~]+/g) ?? []).flatMap((run) => [run.length, run[0] === '~' ? 1 : 0]);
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
      // M4.18: `~` = an open cell of `ember` ground.
      palette: ['grass', 'ember'],
      runs: groundRuns(rows.join('')),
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
  /** M7: skill ids of the class (skill book order). */
  skills?: CharacterClass['skills'];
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
    // M7: no skills unless a test passes them.
    skills: options.skills ?? [],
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
  /** M5: rank (default normal) and drop table (default none). */
  rank?: MobTemplate['rank'];
  dropTable?: MobTemplate['drop_table'];
  /** M7: skill ids the mob's AI may use. */
  skills?: MobTemplate['skills'];
}): MobTemplate {
  return {
    id: options.id,
    name_key: `${options.id}.name`,
    level: options.level ?? 1,
    rank: options.rank ?? 'normal',
    ...(options.dropTable ? { drop_table: options.dropTable } : {}),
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
    // M7: mob skills (template `skills`); none unless a test passes them.
    skills: options.skills ?? [],
  };
}

// M5: fake InventoryService for scenario tests and the sim-runner (docs/milestones/M5.md §4.6).
export {
  autoCommitInventory,
  fakeInstanceId,
  type AutoCommitInventory,
  type AutoCommitOptions,
  type FakeLedgerRow,
} from './inventory';

/**
 * M7: test skill (output shape of `SkillSchema`: defaults filled in). Defaults: an instant enemy
 * skill, level 1, 0 MP, no cooldown, range 2 m, icon `strike`; pass `effects` (see
 * `testEffect`). Never use real game content in sim tests.
 */
export function createTestSkill(options: {
  id: `skill.${string}`;
  effects: SkillEffect[];
  target?: Skill['target'];
  levelRequired?: number;
  mpCost?: number;
  cooldownS?: number;
  castTimeS?: number;
  /** Default 0 for `self`, else 2. */
  rangeM?: number;
  /** R2.1: lands on the ground. */
  ground?: Skill['ground'];
  /** R2.1: an `interrupt` breaks its cast. */
  interruptible?: boolean;
  /** R2.2: works on a weakened target only. */
  onlyIf?: Skill['only_if'];
}): Skill {
  const target = options.target ?? 'enemy';
  return {
    id: options.id,
    name_key: `${options.id}.name`,
    desc_key: `${options.id}.desc`,
    icon: 'strike',
    vfx: 'physical',
    level_required: options.levelRequired ?? 1,
    mp_cost: options.mpCost ?? 0,
    cooldown_s: options.cooldownS ?? 0,
    cast_time_s: options.castTimeS ?? 0,
    range_m: options.rangeM ?? (target === 'self' ? 0 : 2),
    target,
    ...(options.ground ? { ground: options.ground } : {}),
    ...(options.interruptible ? { interruptible: true } : {}),
    ...(options.onlyIf ? { only_if: options.onlyIf } : {}),
    effects: options.effects,
  };
}

/**
 * M7: skill effects in the output shape of `SkillEffectSchema` (`on` defaults to `target`,
 * debuff `modifiers`/`root` filled in).
 */
export const testEffect = {
  damage: (power: number, scaling = 0, school: 'physical' | 'magic' = 'physical'): SkillEffect => ({
    kind: 'damage',
    on: 'target',
    school,
    power,
    scaling,
  }),
  heal: (power: number, scaling = 0): SkillEffect => ({
    kind: 'heal',
    on: 'target',
    power,
    scaling,
  }),
  buff: (
    modifiers: { stat: SkillModifier['stat']; factor: number }[],
    durationS: number,
    on: 'target' | 'self' = 'target',
  ): SkillEffect => ({ kind: 'buff', on, modifiers, duration_s: durationS }),
  debuff: (
    modifiers: { stat: SkillModifier['stat']; factor: number }[],
    durationS: number,
    root = false,
  ): SkillEffect => ({ kind: 'debuff', on: 'target', modifiers, root, duration_s: durationS }),
  dot: (power: number, ticks: number, intervalS: number, scaling = 0): SkillEffect => ({
    kind: 'dot',
    on: 'target',
    school: 'physical',
    power,
    scaling,
    ticks,
    interval_s: intervalS,
  }),
  hot: (power: number, ticks: number, intervalS: number, scaling = 0): SkillEffect => ({
    kind: 'hot',
    on: 'target',
    power,
    scaling,
    ticks,
    interval_s: intervalS,
  }),
  taunt: (radiusM: number, maxTargets: number): SkillEffect => ({
    kind: 'taunt',
    on: 'target',
    radius_m: radiusM,
    max_targets: maxTargets,
  }),
};
type SkillModifier = Extract<SkillEffect, { kind: 'buff' }>['modifiers'][number];

// M6.2: world fixture (waystones, respawn points, discoverable areas) of the discovery / travel
// tests and the sim-runner `world` scenario tests (built from the helpers above, no import cycle).
export const {
  createWorldTestZone,
  createWorldTestContent,
  createWorldTestSimulation,
  spawnWorldPlayer,
} = createWorldFixture({
  createTestClass,
  createTestContent,
  createTestMob,
  createTestSimulation,
  createTestZone,
});
export {
  TEST_WORLD_RULES,
  WORLD_TEST_CLASS_ID,
  WORLD_TEST_MODULES,
  WORLD_TEST_SPAWN,
  WORLD_TEST_ZONE_ID,
  type WorldTestOptions,
} from './world-fixture';

// M6: people, dialogues and a shop for the `npc` / `shop` scenarios and the server room tests.
export {
  TEST_DIALOGUES,
  TEST_KEEPER_AT,
  TEST_KEEPER_ID,
  TEST_NPCS,
  TEST_SHOP,
  TEST_SHOP_ID,
  TEST_TRADE_ITEMS,
  TEST_TRADER_AT,
  TEST_TRADER_ID,
  TEST_CHEST_RULES,
  testBuckleRules,
  withTestBuckles,
  withTestChests,
  TEST_WALK_PLAN,
  TEST_WALK_RULES,
  TEST_WALK_STOPS,
  TEST_WALKER_ID,
  withTestPeople,
  withTestWalker,
  type TestPeopleOptions,
} from './npc-fixture';
// M6.1: quests of those people.
export {
  TEST_QUEST_AREA,
  TEST_QUEST_OBJECT,
  TEST_QUEST_RULES,
  testQuests,
  testQuestsContent,
  withTestQuests,
} from './quest-fixture';
// R2.4: a private fight and portals.
export {
  TEST_ARENA_M,
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_QUEST_ID,
  TEST_ENCOUNTER_SKILLS,
  TEST_GUARDIAN_HP,
  TEST_GUARDIAN_ID,
  TEST_PORTAL_DOWN,
  TEST_PORTAL_UP,
  testEncounter,
  testPortals,
  withTestEncounter,
  withTestPortals,
  // V1: a fight that sleeps, with crusts and floods.
  TEST_CRUST_RULES,
  TEST_DREAM_ID,
  TEST_DREAM_SKILLS,
  TEST_DREAMER_ID,
  TEST_GLOW,
  TEST_HARDENS,
  testDream,
  withTestDream,
  // HN, PV1: a fight that sleeps, with a skin, a hush, ropes, marks out of the walls, counted draughts and the level of the caller.
  TEST_LISTENER_ID,
  TEST_ROPES,
  TEST_TRIAL_HP,
  TEST_TRIAL_ID,
  TEST_TRIAL_SKILLS,
  testTrial,
  withTestTrial,
} from './encounter-fixture';
// R2.3: a chain of events with a step of every kind.
export {
  TEST_CHAIN_BAND,
  TEST_CHAIN_CAMPER,
  TEST_CHAIN_DRILL_ID,
  TEST_CHAIN_FIRE,
  TEST_CHAIN_GUARD,
  TEST_CHAIN_ID,
  TEST_CHAIN_LEVEL,
  TEST_CHAIN_MASTER,
  testChain,
  testChainDrill,
  testChainPlaces,
  withTestChain,
  type TestChainOptions,
} from './chain-fixture';
// R3: answers for every class of a test content.
export {
  TEST_BRANCH_LEVEL,
  TEST_BRANCH_PRICES,
  TEST_DEEPER_LEVELS,
  TEST_DEEPER_PRICES,
  TEST_TEACHER_ID,
  type TestRules,
  testFormOf,
  withTestBranches,
  withTestDeeper,
  withTestQuestion,
  withTestTeacher,
} from './branch-fixture';
// P1 (ADR 0095): a sea that comes and goes.
export {
  TEST_GULLY,
  TEST_TIDE,
  TEST_TIDE_MS,
  TEST_TIDE_RULES,
  testTideKind,
  testTideLayer,
  withTestTide,
} from './tide-fixture';
export {
  TEST_COMPANION_ID,
  TEST_COMPANION_QUEST_ID,
  TEST_COMPANION_RULES,
  TEST_FOOD_RULES,
  TEST_FRIEND_AT,
  TEST_FRIEND_ID,
  testCompanion,
  withCompanionsAwake,
  withTestCompanion,
} from './companion-fixture';
