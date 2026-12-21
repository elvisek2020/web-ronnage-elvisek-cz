/**
 * Movement and AOI invariants of the M2 sim-runner (docs/milestones/M2.md §8.1). Some keep state
 * between ticks (previous positions), so `createMovementInvariants` returns fresh instances: call
 * it once per run. They read only the public sim API.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  AoiObserver,
  AutoAttack,
  Dead,
  Experience,
  Health,
  InZone,
  Level,
  Mob,
  MovePath,
  MoveSpeed,
  Position,
  visibleTo,
  type EntityId,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import type { Invariant } from './index';
import { isWalkablePoint, scenarioGrid, type ScenarioGrid } from './nav';

/** Slack of `speed_bounded` for floating-point error (metres per tick). */
export const SPEED_EPSILON_M = 1e-6;

/** At most this many offenders are listed in one violation message. */
const MAX_LISTED = 5;

function listed(items: readonly string[]): string {
  const head = items.slice(0, MAX_LISTED).join('; ');
  return items.length > MAX_LISTED ? `${head}; … (${items.length} total)` : head;
}

const fmt = (value: number): string => (Number.isFinite(value) ? value.toFixed(3) : String(value));

/**
 * Every entity with Position + InZone stands inside its zone on a walkable cell of the zone's
 * compiled map (zones without a map are fully walkable).
 */
function positionsWalkable(content: ContentBundle): Invariant {
  const grids = new Map<string, ScenarioGrid>();
  const gridFor = (zoneId: string): ScenarioGrid => {
    let grid = grids.get(zoneId);
    if (!grid) {
      grid = scenarioGrid(content, zoneId);
      grids.set(zoneId, grid);
    }
    return grid;
  };
  return {
    id: 'positions_walkable',
    check({ world }) {
      const offenders: string[] = [];
      for (const entity of world.query(Position, InZone)) {
        const { x, z } = world.require(entity, Position);
        const { zoneId } = world.require(entity, InZone);
        if (!isWalkablePoint(gridFor(zoneId), x, z)) {
          offenders.push(`#${entity} at (${fmt(x)}, ${fmt(z)}) in ${zoneId}`);
        }
      }
      return offenders.length === 0 ? null : `not on a walkable cell: ${listed(offenders)}`;
    },
  };
}

/** Fastest legitimate speed of an entity now: its MovePath speed or its MoveSpeed (mobs). */
function ownSpeed(world: Simulation['world'], entity: EntityId): number {
  return Math.max(world.get(entity, MovePath)?.speed ?? 0, world.get(entity, MoveSpeed)?.mps ?? 0);
}

/** Entities teleported by `vitals.respawn` in this tick (exempt from `speed_bounded`). */
function respawnedIn(report: TickReport): Set<EntityId> {
  const respawned = new Set<EntityId>();
  for (const event of report.events) {
    if (event.type === 'vitals.respawned') respawned.add(event.payload.entity);
  }
  return respawned;
}

/**
 * Per-tick displacement <= speed * tickMs / 1000 (+ epsilon). Speed = the largest of
 * `balance.movement.player_speed_mps`, the entity's MovePath speed / MoveSpeed at the end of the
 * previous tick (paths are removed in the arrival tick) and now (paths planned in this tick). Entities seen for the first time are skipped, and
 * so are entities that `vitals.respawn` put back to the zone spawn point in this tick (M3).
 */
function speedBounded(content: ContentBundle): Invariant {
  let previous = new Map<EntityId, { x: number; z: number; speed: number }>();
  const baseSpeed = content.balance.movement.player_speed_mps;
  return {
    id: 'speed_bounded',
    check({ world, tickMs }: Simulation, report: TickReport) {
      const offenders: string[] = [];
      const next = new Map<EntityId, { x: number; z: number; speed: number }>();
      const respawned = respawnedIn(report);
      for (const entity of world.query(Position)) {
        const { x, z } = world.require(entity, Position);
        const before = respawned.has(entity) ? undefined : previous.get(entity);
        if (before) {
          const dx = x - before.x;
          const dz = z - before.z;
          const moved = Math.sqrt(dx * dx + dz * dz);
          // A path planned in this tick (ai/combat plan in pre_update, movement advances in
          // update) walks at its own speed already: include the current speed too.
          const speed = Math.max(baseSpeed, before.speed, ownSpeed(world, entity));
          const limit = (speed * tickMs) / 1000 + SPEED_EPSILON_M;
          if (!(moved <= limit)) {
            offenders.push(`#${entity} moved ${fmt(moved)} m > ${fmt(limit)} m`);
          }
        }
        next.set(entity, { x, z, speed: ownSpeed(world, entity) });
      }
      previous = next;
      return offenders.length === 0 ? null : `too fast: ${listed(offenders)}`;
    },
  };
}

/** Every observer sees itself (it is in its own cell). */
function aoiSelfVisible(): Invariant {
  return {
    id: 'aoi_self_visible',
    check({ world }) {
      const offenders = world
        .query(AoiObserver, Position)
        .filter((observer) => !visibleTo(world, observer).includes(observer))
        .map((observer) => `#${observer}`);
      return offenders.length === 0
        ? null
        : `observers not seeing themselves: ${listed(offenders)}`;
    },
  };
}

/** Observer a sees observer b exactly when b sees a (same cells and radius for everybody). */
function aoiSymmetric(): Invariant {
  return {
    id: 'aoi_symmetric',
    check({ world }) {
      const observers = world.query(AoiObserver);
      const sees = new Map<EntityId, ReadonlySet<EntityId>>();
      for (const observer of observers) sees.set(observer, new Set(visibleTo(world, observer)));
      const offenders: string[] = [];
      for (const a of observers) {
        for (const b of observers) {
          if (a < b && sees.get(a)?.has(b) !== sees.get(b)?.has(a)) {
            const [seer, unseen] = sees.get(a)?.has(b) ? [a, b] : [b, a];
            offenders.push(`#${seer} sees #${unseen} but not vice versa`);
          }
        }
      }
      return offenders.length === 0 ? null : `asymmetric visibility: ${listed(offenders)}`;
    },
  };
}

/** Fresh instances of the M2 invariants (one set per run: `speed_bounded` keeps state). */
export function createMovementInvariants(content: ContentBundle): Invariant[] {
  return [positionsWalkable(content), speedBounded(content), aoiSelfVisible(), aoiSymmetric()];
}

/**
 * `hp_valid` (M3.md §8): every Health has integer `hp` in 0..maxHp (maxHp a positive integer),
 * and `Dead` is present exactly when hp is 0.
 */
function hpValid(): Invariant {
  return {
    id: 'hp_valid',
    check({ world }) {
      const offenders: string[] = [];
      for (const entity of world.query(Health)) {
        const { hp, maxHp } = world.require(entity, Health);
        const dead = world.has(entity, Dead);
        if (!Number.isInteger(maxHp) || maxHp <= 0) {
          offenders.push(`#${entity} maxHp ${fmt(maxHp)}`);
        } else if (!Number.isInteger(hp) || hp < 0 || hp > maxHp) {
          offenders.push(`#${entity} hp ${fmt(hp)} of ${maxHp}`);
        } else if (dead !== (hp === 0)) {
          offenders.push(`#${entity} hp ${hp} but ${dead ? 'Dead' : 'not Dead'}`);
        }
      }
      for (const entity of world.query(Dead)) {
        if (!world.has(entity, Health)) offenders.push(`#${entity} Dead without Health`);
      }
      return offenders.length === 0 ? null : `invalid hit points: ${listed(offenders)}`;
    },
  };
}

/** Spawn slots of the content: the sum of `count` over every zone's `spawns`. */
export function slotCount(content: ContentBundle): number {
  let slots = 0;
  for (const zone of Object.values(content.zones)) {
    for (const spawn of zone.spawns) slots += spawn.count;
  }
  return slots;
}

/**
 * `mob_count_bounded`: living mobs (Mob without Dead) never outnumber the spawn slots of the
 * content (corpses are not counted: with `respawn_s < corpse_s` a corpse and its successor may
 * coexist for a moment).
 */
function mobCountBounded(content: ContentBundle): Invariant {
  const slots = slotCount(content);
  return {
    id: 'mob_count_bounded',
    check({ world }) {
      const alive = world.query(Mob).filter((entity) => !world.has(entity, Dead)).length;
      return alive <= slots ? null : `${alive} living mobs > ${slots} spawn slots`;
    },
  };
}

/**
 * `mobs_in_zone`: every mob has Position, InZone and Health and stands inside its zone on a
 * walkable cell (`positions_walkable` covers all entities; this one also catches a mob that lost
 * its Position/InZone).
 */
function mobsInZone(content: ContentBundle): Invariant {
  const grids = new Map<string, ScenarioGrid>();
  return {
    id: 'mobs_in_zone',
    check({ world }) {
      const offenders: string[] = [];
      for (const entity of world.query(Mob)) {
        const position = world.get(entity, Position);
        const inZone = world.get(entity, InZone);
        if (!position || !inZone || !world.has(entity, Health)) {
          offenders.push(`#${entity} lacks Position/InZone/Health`);
          continue;
        }
        let grid = grids.get(inZone.zoneId);
        if (!grid) {
          grid = scenarioGrid(content, inZone.zoneId);
          grids.set(inZone.zoneId, grid);
        }
        if (!isWalkablePoint(grid, position.x, position.z)) {
          offenders.push(`#${entity} at (${fmt(position.x)}, ${fmt(position.z)})`);
        }
      }
      return offenders.length === 0 ? null : `misplaced mobs: ${listed(offenders)}`;
    },
  };
}

/** `no_dead_attacker`: a dead entity never keeps an AutoAttack (combat stops it on death). */
function noDeadAttacker(): Invariant {
  return {
    id: 'no_dead_attacker',
    check({ world }) {
      const offenders = world.query(AutoAttack, Dead).map((entity) => `#${entity}`);
      return offenders.length === 0 ? null : `dead entities still attacking: ${listed(offenders)}`;
    },
  };
}

/** Fresh instances of the M3 combat invariants (docs/milestones/M3.md §8). */
export function createCombatInvariants(content: ContentBundle): Invariant[] {
  return [hpValid(), mobCountBounded(content), mobsInZone(content), noDeadAttacker()];
}

/**
 * `progression_valid` (M4.md §9): every player with `Level` has an integer level in
 * 1..`balance.xp_curve.max_level`, an `Experience` with integer `0 <= xp < xpToNext` (xp 0 at the
 * cap, where xpToNext is 0) and integer `sp >= 0`. `xpToNext` comes straight from
 * `balance.progression.xp_to_next` (no sim logic duplicated beyond the table lookup).
 */
function progressionValid(content: ContentBundle): Invariant {
  const maxLevel = content.balance.xp_curve.max_level;
  const table = content.balance.progression.xp_to_next;
  return {
    id: 'progression_valid',
    check({ world }) {
      const offenders: string[] = [];
      for (const entity of world.query(Level)) {
        const { level } = world.require(entity, Level);
        const experience = world.get(entity, Experience);
        if (!Number.isInteger(level) || level < 1 || level > maxLevel) {
          offenders.push(`#${entity} level ${fmt(level)} outside 1..${maxLevel}`);
          continue;
        }
        if (!experience) {
          offenders.push(`#${entity} Level without Experience`);
          continue;
        }
        const { xp, sp } = experience;
        const xpToNext = level >= maxLevel ? 0 : (table[level - 1] ?? 0);
        const xpOk =
          Number.isInteger(xp) && (level >= maxLevel ? xp === 0 : xp >= 0 && xp < xpToNext);
        if (!xpOk) offenders.push(`#${entity} xp ${fmt(xp)} of ${xpToNext} at level ${level}`);
        if (!Number.isInteger(sp) || sp < 0) offenders.push(`#${entity} sp ${fmt(sp)}`);
      }
      return offenders.length === 0 ? null : `invalid progression: ${listed(offenders)}`;
    },
  };
}

/** Fresh instances of the M4 progression invariants (docs/milestones/M4.md §9). */
export function createProgressionInvariants(content: ContentBundle): Invariant[] {
  return [progressionValid(content)];
}
