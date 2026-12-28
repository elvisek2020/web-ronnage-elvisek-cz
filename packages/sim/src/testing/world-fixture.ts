/**
 * M6.2 test fixture (docs/milestones/M6.2.md §6): a small open test zone with waystones, respawn
 * points and discoverable areas for the `discovery` / `travel` scenario tests. Never uses real
 * game content. Exported through `@ronnage/sim/testing` (index.ts builds it from the base helpers).
 */
import type {
  Balance,
  CharacterClass,
  ContentBundle,
  Mob as MobTemplate,
  Zone,
  ZoneMap,
} from '@ronnage/content-schema';
import type { Command, EntityId, GameModule, Simulation } from '../core';
import { branchesModule } from '../modules/branches';
import { combatModule } from '../modules/combat';
import { discoveryModule } from '../modules/discovery';
import { effectsModule } from '../modules/effects';
import { gmModule } from '../modules/gm';
import { locomotionModule } from '../modules/locomotion';
import { movementModule } from '../modules/movement';
import { partyModule } from '../modules/party';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../modules/presence';
import { progressionModule } from '../modules/progression';
import { restModule } from '../modules/rest';
import { hazardsModule } from '../modules/hazards';
import { marksModule } from '../modules/marks';
import { skillsModule } from '../modules/skills';
import { spatialModule } from '../modules/spatial';
import { spawnModule } from '../modules/spawn';
import { travelModule } from '../modules/travel';
import { vitalsModule } from '../modules/vitals';
import { aiModule } from '../modules/ai';
import { lampsModule } from '../modules/lamps';
/** The base helpers of `./index` (passed in, so this file never imports it: no cycle). */
export interface WorldFixtureHelpers {
  createTestClass: (options: {
    id: `class.${string}`;
    zoneId: `zone.${string}`;
    baseHp?: number;
  }) => CharacterClass;
  createTestContent: (overrides?: Partial<ContentBundle>) => ContentBundle;
  createTestMob: (options: {
    id: `mob.${string}`;
    stats?: Partial<MobTemplate['stats']>;
    ai?: Partial<MobTemplate['ai']>;
  }) => MobTemplate;
  createTestSimulation: (options: {
    modules: readonly GameModule[];
    seed?: number;
    content?: ContentBundle;
  }) => Simulation;
  createTestZone: (options: {
    id: `zone.${string}`;
    spawn: { x: number; z: number };
    size?: { width: number; depth: number };
    map?: ZoneMap;
  }) => Zone;
}

export const WORLD_TEST_ZONE_ID = 'zone.test_world';
export const WORLD_TEST_CLASS_ID = 'class.test_wanderer';
export const WORLD_TEST_SPAWN = { x: 20, z: 30 };

/** Modules of the world scenarios (ai/spawn only for tests that need a mob). */
export const WORLD_TEST_MODULES: readonly GameModule[] = [
  spatialModule,
  presenceModule,
  movementModule,
  vitalsModule,
  combatModule,
  spawnModule,
  effectsModule,
  progressionModule,
  partyModule, // D1: progression asks it
  branchesModule,
  skillsModule,
  hazardsModule,
  marksModule,
  lampsModule,
  aiModule,
  locomotionModule,
  restModule,
  gmModule,
  discoveryModule,
  travelModule,
];

/** `balance.world` of the fixture (= content/balance.yaml at M6.2 design time). */
export const TEST_WORLD_RULES: NonNullable<Balance['world']> = {
  waystone_discover_radius_m: 8,
  waystone_use_radius_m: 5,
  waystone_channel_s: 4,
  waystone_cooldown_s: 60,
  waystone_fee_gold: 0,
  waystone_arrival_ring_m: { min: 2, max: 4 },
  discovery_check_interval_ticks: 5,
};

export interface WorldTestOptions {
  map?: ZoneMap;
  world?: Balance['world'] | null;
  respawnPoints?: boolean;
  /** A strong aggressive test mob at this point (none by default). */
  mobAt?: { x: number; z: number };
  seed?: number;
}

/**
 * Builds the fixture functions on top of the base helpers (`testing/index.ts` re-exports them as
 * `createWorldTestZone`, `createWorldTestContent`, `createWorldTestSimulation`,
 * `spawnWorldPlayer`).
 */
export function createWorldFixture(helpers: WorldFixtureHelpers) {
  const {
    createTestClass,
    createTestContent,
    createTestMob,
    createTestSimulation,
    createTestZone,
  } = helpers;
  /**
   * Zone 200 × 200 m: stones `home` (20, 20, known by default), `east` (150, 20), `south`
   * (20, 150); towns `town` (home) and `east_town`; respawn points `home` (20, 30) and `east`
   * (150, 30); landmark `hidden` (discover 50 XP, 100–110 × 100–110), vista `view` (60–80 × 60–80)
   * overlapping the discoverable `nook` (70–74 × 70–74, 20 XP), and a plain wild area `wilds`.
   */
  function createWorldTestZone(options: { map?: ZoneMap; respawnPoints?: boolean } = {}): Zone {
    const base = createTestZone({
      id: WORLD_TEST_ZONE_ID,
      spawn: WORLD_TEST_SPAWN,
      ...(options.map ? { map: options.map } : { size: { width: 200, depth: 200 } }),
    });
    return {
      ...base,
      areas: [
        {
          id: 'town',
          name_key: 'area.t.town',
          kind: 'town',
          rect: { x: 0, z: 0, width: 40, depth: 40 },
        },
        {
          id: 'east_town',
          name_key: 'area.t.east_town',
          kind: 'town',
          rect: { x: 130, z: 0, width: 40, depth: 40 },
        },
        {
          id: 'hidden',
          name_key: 'area.t.hidden',
          kind: 'landmark',
          rect: { x: 100, z: 100, width: 10, depth: 10 },
          discover: { xp: 50 },
        },
        {
          id: 'nook',
          name_key: 'area.t.nook',
          kind: 'landmark',
          rect: { x: 70, z: 70, width: 4, depth: 4 },
          discover: { xp: 20 },
        },
        {
          id: 'view',
          name_key: 'area.t.view',
          kind: 'landmark',
          rect: { x: 60, z: 60, width: 20, depth: 20 },
          vista: { yaw_deg: 90, tilt_deg: 20, distance_m: 50 },
        },
        {
          id: 'wilds',
          name_key: 'area.t.wilds',
          kind: 'wild',
          level_range: { min: 1, max: 5 },
          rect: { x: 0, z: 0, width: 200, depth: 200 },
        },
      ],
      waystones: [
        { id: 'home', name_key: 'waystone.home.name', x: 20, z: 20, known_by_default: true },
        { id: 'east', name_key: 'waystone.east.name', x: 150, z: 20, known_by_default: false },
        { id: 'south', name_key: 'waystone.south.name', x: 20, z: 150, known_by_default: false },
      ],
      ...(options.respawnPoints === false
        ? {}
        : {
            respawn_points: [
              { id: 'home', area: 'town', point: { x: 20, z: 30 }, waystone: 'home' },
              { id: 'east', area: 'east_town', point: { x: 150, z: 30 }, waystone: 'east' },
            ],
          }),
    };
  }

  /** Content of the world scenarios. */
  function createWorldTestContent(options: WorldTestOptions = {}): ContentBundle {
    const base = createTestContent();
    const zone = createWorldTestZone({
      ...(options.map ? { map: options.map } : {}),
      ...(options.respawnPoints === false ? { respawnPoints: false } : {}),
    });
    const cls = createTestClass({
      id: WORLD_TEST_CLASS_ID,
      zoneId: WORLD_TEST_ZONE_ID,
      baseHp: 200,
    });
    const mob = createTestMob({
      id: 'mob.test_brute',
      stats: { patk: 400, hp: 5000 },
      ai: { type: 'aggressive', aggro_range: 6, leash_range: 40 },
    });
    const zoneWithMob: Zone = options.mobAt
      ? { ...zone, spawns: [{ mob: mob.id, count: 1, center: options.mobAt, radius: 0 }] }
      : zone;
    const world = options.world === undefined ? TEST_WORLD_RULES : options.world;
    return createTestContent({
      zones: { [zone.id]: zoneWithMob },
      classes: { [cls.id]: cls },
      mobs: { [mob.id]: mob },
      ...(options.map ? { maps: { [options.map.id]: options.map } } : {}),
      balance: world === null ? base.balance : { ...base.balance, world },
    });
  }

  function createWorldTestSimulation(options: WorldTestOptions = {}): Simulation {
    return createTestSimulation({
      modules: WORLD_TEST_MODULES,
      seed: options.seed ?? 42,
      content: createWorldTestContent(options),
    });
  }

  /** `presence.spawn` of a test character at (x, z). */
  function spawnWorldPlayer(
    sim: Simulation,
    characterId: string,
    at: { x: number; z: number },
  ): EntityId {
    const command: Command = {
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId,
        name: `Poutnik${characterId.length}`,
        classId: WORLD_TEST_CLASS_ID,
        zoneId: WORLD_TEST_ZONE_ID,
        position: { x: at.x, z: at.z, heading: 0 },
      },
    };
    sim.enqueue(command);
    sim.step();
    const entity = findPlayerEntity(sim.world, characterId);
    if (entity === undefined) throw new Error(`spawnWorldPlayer: ${characterId} did not spawn`);
    return entity;
  }
  return {
    createWorldTestZone,
    createWorldTestContent,
    createWorldTestSimulation,
    spawnWorldPlayer,
  };
}
