/**
 * Fixtures of the sim-runner tests (never imported by the CLI): small zones, a hand-made compiled
 * map and a straight-line stand-in for the `movement` module, so the scenario logic is tested
 * independently of the real pathfinding.
 */
import {
  encodeBlockedRuns,
  type CharacterClass,
  type ContentBundle,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import {
  GAME_MODULES,
  Immobile,
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  MoveHold,
  MovePath,
  MoveSpeed,
  Position,
  SpeedFactor,
  speedFactorOf,
  SpeedSources,
  Steer,
  type CommandHandler,
  type GameModule,
  type MoveToPayload,
} from '@ronnage/sim';
import { createTestContent, TEST_CLASS_APPEARANCE } from '@ronnage/sim/testing';

export const TEST_CLASS: CharacterClass = {
  id: 'class.test_walker',
  name_key: 'class.test_walker.name',
  description_key: 'class.test_walker.description',
  appearance: { ...TEST_CLASS_APPEARANCE, color: '#336699' },
  attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, will: 10 },
  base_hp: 100,
  base_mp: 10,
  hp_per_level: 10,
  mp_per_level: 1,
  combat: { patk: 10, pdef: 10, matk: 0, mdef: 0, atk_speed: 1, attack_range: 2 },
  growth: { patk: 0, pdef: 0, matk: 0, mdef: 0 },
  starting_zone: 'zone.test_field',
  starting_items: [],
  skills: [],
};

/** Open zone without a map (fully walkable). */
export const OPEN_ZONE: Zone = {
  id: 'zone.test_field',
  name_key: 'zone.test_field.name',
  size: { width: 200, depth: 200 },
  spawn_point: { x: 100, z: 100 },
  spawns: [],
  npcs: [],
  areas: [],
};

/**
 * 10 x 10 m map (20 x 20 cells of 0.5 m): border ring blocked, a wall at col 10 (x in [5, 5.5))
 * with a gap at rows 2..3 (z in [1, 2)), and a ring of blocked cells (cols/rows 15..17) whose
 * inside cell (16, 16) (x, z in [8, 8.5)) is walkable but unreachable from the spawn (2, 2).
 */
export function testMap(): { map: ZoneMap; blocked: Uint8Array } {
  const cols = 20;
  const rows = 20;
  const blocked = new Uint8Array(cols * rows);
  const block = (col: number, row: number) => (blocked[row * cols + col] = 1);
  for (let i = 0; i < cols; i++) {
    block(i, 0);
    block(i, rows - 1);
    block(0, i);
    block(cols - 1, i);
  }
  for (let row = 0; row < rows; row++) if (row !== 2 && row !== 3) block(10, row);
  for (let i = 15; i <= 17; i++) {
    block(i, 15);
    block(i, 17);
    block(15, i);
    block(17, i);
  }
  const map: ZoneMap = {
    id: 'map.test_maze',
    source: 'test_maze.tmj',
    width_m: 10,
    depth_m: 10,
    nav: { cell_size_m: 0.5, cols, rows, blocked_runs: encodeBlockedRuns(blocked) },
    ground: { cell_size_m: 1, cols: 10, rows: 10, palette: ['grass'], runs: [100, 0] },
    spawns: [{ kind: 'player_spawn', name: 'spawn', x: 2, z: 2 }],
    areas: [],
    props: [],
  };
  return { map, blocked };
}

export const MAZE_ZONE: Zone = {
  id: 'zone.test_maze',
  name_key: 'zone.test_maze.name',
  map: 'map.test_maze',
  size: { width: 10, depth: 10 },
  spawn_point: { x: 2, z: 2 },
  spawns: [],
  npcs: [],
  areas: [],
};

/** Content with OPEN_ZONE and TEST_CLASS (+ MAZE_ZONE and its map when `withMap`). */
export function testContent(withMap = false): ContentBundle {
  const zones: Record<string, Zone> = { [OPEN_ZONE.id]: OPEN_ZONE };
  const maps: Record<string, ZoneMap> = {};
  if (withMap) {
    zones[MAZE_ZONE.id] = MAZE_ZONE;
    maps['map.test_maze'] = testMap().map;
  }
  return createTestContent({ zones, maps, classes: { [TEST_CLASS.id]: TEST_CLASS } });
}

/** Max straight-line distance the stand-in accepts (farther targets: `too_far`). */
export const FAKE_MAX_DISTANCE_M = 40;

/**
 * Stand-in for `movement`: walks straight to the target at `player_speed_mps` (x the M4.5
 * `SpeedFactor`), rejects targets
 * farther than FAKE_MAX_DISTANCE_M with `too_far` (M4.9: and held entities with `held`). Registers the real MovePath component, so
 * `isMoving` works as with the real module, and emits `movement.started` for an accepted move.
 */
export function fakeMovementModule(): GameModule {
  const moveTo: CommandHandler<MoveToPayload> = {
    type: MOVEMENT_COMMANDS.moveTo,
    handle({ actor, payload }, { world, content, bus, clock }) {
      if (actor === null || !world.has(actor, Position))
        return { ok: false, reason: 'invalid_actor' };
      // M4.9: like the real module (step 2c), a seated walker is held in place.
      if (world.has(actor, MoveHold)) return { ok: false, reason: MOVEMENT_ERRORS.held };
      const { x, z } = world.require(actor, Position);
      const d = Math.sqrt((payload.x - x) ** 2 + (payload.z - z) ** 2);
      if (d > FAKE_MAX_DISTANCE_M) return { ok: false, reason: 'too_far' };
      // M4.5: honours the running factor like the real module (no re-timing needed here).
      const speed = content.balance.movement.player_speed_mps * speedFactorOf(world, actor);
      const seq = payload.seq ?? 0;
      world.add(actor, MovePath, { waypoints: [{ x: payload.x, z: payload.z }], speed, seq });
      // M4.8: like the real module, so listeners (combat cancel, rest stand-up) see the new path.
      bus.emit('movement.started', {
        entity: actor,
        seq,
        points: [
          { x, z },
          { x: payload.x, z: payload.z },
        ],
        speed,
        tick: clock.tick,
        searchNodes: 0,
      });
      return { ok: true };
    },
  };
  return {
    id: 'movement',
    dependsOn: ['spatial'],
    // M4.6: `combat` reads `Steer` (steerVelocityOf), so the stand-ins register it too.
    // M4.9: `rest` writes `MoveHold` (setMoveHold), so they register it as well.
    components: [MovePath, MoveSpeed, Immobile, SpeedFactor, SpeedSources, Steer, MoveHold],
    commands: [moveTo],
    systems: [
      {
        id: 'movement.fake_advance',
        phase: 'update',
        run({ world, tickMs }) {
          for (const entity of world.query(MovePath, Position)) {
            const path = world.require(entity, MovePath);
            const pos = world.require(entity, Position);
            const target = path.waypoints[0];
            if (!target) {
              world.remove(entity, MovePath);
              continue;
            }
            const dx = target.x - pos.x;
            const dz = target.z - pos.z;
            const d = Math.sqrt(dx * dx + dz * dz);
            const step = (path.speed * tickMs) / 1000;
            if (d <= step) {
              world.add(entity, Position, { x: target.x, z: target.z, heading: pos.heading });
              world.remove(entity, MovePath);
            } else {
              const k = step / d;
              world.add(entity, Position, {
                x: pos.x + dx * k,
                z: pos.z + dz * k,
                heading: Math.atan2(dx, dz),
              });
            }
          }
        },
      },
    ],
  };
}

/** GAME_MODULES with `movement` replaced by the stand-in. */
export function modulesWithFakeMovement(): GameModule[] {
  return [...GAME_MODULES.filter((m) => m.id !== 'movement'), fakeMovementModule()];
}

/** GAME_MODULES with a `movement` whose move_to always answers `not_implemented` (skeleton). */
export function modulesWithSkeletonMovement(): GameModule[] {
  return [
    ...GAME_MODULES.filter((m) => m.id !== 'movement'),
    {
      id: 'movement',
      dependsOn: ['spatial'],
      // M4.6: `combat` reads `Steer` (steerVelocityOf), so the stand-ins register it too.
      // M4.9: `rest` writes `MoveHold` (setMoveHold), so they register it as well.
      components: [MovePath, MoveSpeed, Immobile, SpeedFactor, SpeedSources, Steer, MoveHold],
      commands: [
        {
          type: MOVEMENT_COMMANDS.moveTo,
          handle: () => ({ ok: false, reason: 'not_implemented' }),
        },
      ],
    },
  ];
}
