/**
 * Movement and AOI invariants of the M2 sim-runner (docs/milestones/M2.md §8.1). Some keep state
 * between ticks (previous positions), so `createMovementInvariants` returns fresh instances: call
 * it once per run. They read only the public sim API.
 */
import { chainOf, invasionOf, type ContentBundle } from '@ronnage/content-schema';
import {
  ActiveEffects,
  AoiObserver,
  AutoAttack,
  Casting,
  Dead,
  effectsOf,
  Inventory,
  inventorySnapshotOf,
  isInventoryBusy,
  Loot,
  pendingMutations,
  Experience,
  GroundMark,
  HazardCrust,
  HazardPatch,
  Health,
  Immobile,
  InZone,
  Level,
  Mana,
  Mob,
  chainRunOf,
  chainStateOf,
  EventMob,
  eventRunOf,
  MoveHold,
  MovePath,
  MoveSpeed,
  Player,
  Position,
  REST_HOLD,
  Run,
  runStateOf,
  Shield,
  Sitting,
  SkillApproach,
  Steer,
  steerStateOf,
  visibleTo,
  type EntityId,
  type Simulation,
  type TickReport,
  type ComponentDef,
} from '@ronnage/sim';
import {
  ledgerTotals,
  snapshotTotals,
  STEER_UNITS_PER_M,
  totalsEqual,
  type InventorySnapshot,
} from '@ronnage/shared';
import type { AutoCommitInventory } from '@ronnage/sim/testing';
import type { Invariant } from './index';
import { isWalkablePoint, scenarioGrid, type ScenarioGrid } from './nav';

/** Slack of `speed_bounded` for floating-point error (metres per tick). */
export const SPEED_EPSILON_M = 1e-6;

/**
 * M4.6: extra slack of `speed_bounded` for a steering step (metres per tick): the step length is
 * rounded to whole 1/1024 m units, the direction table is ±4/16384 off unit length and the first
 * step rounds a path position to the unit grid (docs/milestones/M4.6.md §9.1).
 */
export const STEER_SPEED_SLACK_M = 2 / STEER_UNITS_PER_M;

/** At most this many offenders are listed in one violation message. */
const MAX_LISTED = 5;

function listed(items: readonly string[]): string {
  const head = items.slice(0, MAX_LISTED).join('; ');
  return items.length > MAX_LISTED ? `${head}; … (${items.length} total)` : head;
}

const fmt = (value: number): string => (Number.isFinite(value) ? value.toFixed(3) : String(value));

/** Decoded walkability grids of the content's zones, each decoded once. */
function gridsOf(content: ContentBundle): (zoneId: string) => ScenarioGrid {
  const grids = new Map<string, ScenarioGrid>();
  return (zoneId) => {
    let grid = grids.get(zoneId);
    if (!grid) {
      grid = scenarioGrid(content, zoneId);
      grids.set(zoneId, grid);
    }
    return grid;
  };
}

/**
 * Every entity with Position + InZone stands inside its zone on a walkable cell of the zone's
 * compiled map (zones without a map are fully walkable).
 */
function positionsWalkable(content: ContentBundle): Invariant {
  const gridFor = gridsOf(content);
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

/**
 * True when the world knows the M4.6 `Steer` component (the real `movement` module registers it;
 * the stand-in modules of the tests do not, and an unregistered component throws on access).
 */
export function steerRegistered(world: Simulation['world']): boolean {
  try {
    world.query(Steer);
    return true;
  } catch {
    return false;
  }
}

/**
 * Steering speed (m/s) an entity used in tick `tick`: `Steer.speed` while the intent is active or
 * when its last step or end happened in that tick; 0 otherwise (M4.6).
 */
function steerSpeed(world: Simulation['world'], entity: EntityId, tick: number): number {
  if (!steerRegistered(world)) return 0;
  const steer = steerStateOf(world, entity);
  if (!steer) return 0;
  return steer.active || steer.tick === tick ? steer.speed : 0;
}

/**
 * Fastest legitimate speed of an entity now: its MovePath speed, its MoveSpeed (mobs) or (M4.6)
 * the speed of its steering step in `tick`.
 */
function ownSpeed(world: Simulation['world'], entity: EntityId, tick: number): number {
  return Math.max(
    world.get(entity, MovePath)?.speed ?? 0,
    world.get(entity, MoveSpeed)?.mps ?? 0,
    steerSpeed(world, entity, tick),
  );
}

/**
 * Entities teleported by `vitals.respawn` in this tick (exempt from `speed_bounded`); M6.2: also
 * `movement.teleported` (waystone jump, respawn point) and `gm.teleported`.
 */
function respawnedIn(report: TickReport): Set<EntityId> {
  const respawned = new Set<EntityId>();
  for (const event of report.events) {
    if (
      event.type === 'vitals.respawned' ||
      event.type === 'movement.teleported' ||
      event.type === 'gm.teleported'
    ) {
      respawned.add(event.payload.entity);
    }
  }
  return respawned;
}

/**
 * M4.5: fastest speed each entity's path was re-timed to in this tick (`movement.retimed`). A
 * re-time in pre_update (`locomotion.unlock`) speeds up the walk of this tick, and the path may
 * be gone at the end of it (arrival) or slowed down again (a new lock in `combat.update`).
 * M7: the start speed of a path planned in this tick (`movement.started`) counts too: a running
 * path planned by a command walks its first step at the running speed in `movement.advance`,
 * and a hit later in the same tick (combat lock) re-times it down to walking before the check.
 */
function retimedIn(report: TickReport): Map<EntityId, number> {
  const retimed = new Map<EntityId, number>();
  for (const event of report.events) {
    // M5: a path planned AND ended in the same tick (a loot approach that arrives within one step,
    // `loot.approach` stops it) is gone at the end of the tick: its planned speed counts too.
    if (event.type !== 'movement.retimed' && event.type !== 'movement.started') continue;
    const { entity, speed } = event.payload;
    retimed.set(entity, Math.max(retimed.get(entity) ?? 0, speed));
  }
  return retimed;
}

/**
 * Per-tick displacement <= speed * tickMs / 1000 (+ epsilon). Speed = the largest of
 * `balance.movement.player_speed_mps`, the entity's MovePath speed / MoveSpeed at the end of the
 * previous tick (paths are removed in the arrival tick), now (paths planned in this tick) and any
 * `movement.retimed` (M4.5) or `movement.started` (M7) speed of this tick. Entities seen for the first time are skipped, and
 * so are entities that `vitals.respawn` put back to the zone spawn point in this tick (M3).
 * M4.6: the speed of a steering step in this tick counts too, and an entity with a `Steer`
 * component gets `STEER_SPEED_SLACK_M` on top.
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
      const retimed = retimedIn(report);
      const steering = steerRegistered(world);
      for (const entity of world.query(Position)) {
        const { x, z } = world.require(entity, Position);
        const before = respawned.has(entity) ? undefined : previous.get(entity);
        if (before) {
          const dx = x - before.x;
          const dz = z - before.z;
          const moved = Math.sqrt(dx * dx + dz * dz);
          // A path planned in this tick (ai/combat plan in pre_update, movement advances in
          // update) walks at its own speed already: include the current speed too.
          const speed = Math.max(
            baseSpeed,
            before.speed,
            ownSpeed(world, entity, report.tick),
            retimed.get(entity) ?? 0,
          );
          const slack = steering && world.has(entity, Steer) ? STEER_SPEED_SLACK_M : 0;
          const limit = (speed * tickMs) / 1000 + SPEED_EPSILON_M + slack;
          if (!(moved <= limit)) {
            offenders.push(`#${entity} moved ${fmt(moved)} m > ${fmt(limit)} m`);
          }
        }
        next.set(entity, { x, z, speed: ownSpeed(world, entity, report.tick) });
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

/**
 * `route_state_valid` (M4.15, ADR 0048): a long walk belongs to an own `move_to` (no `by`), its
 * destination is walkable, `next` points into the coarse route and the remaining estimate is a
 * finite length; every path keeps at least one waypoint and at most `max_waypoints` (P1: a ride follows
 * the whole line of its gully, nobody searched for it).
 */
function routeStateValid(content: ContentBundle): Invariant {
  const maxWaypoints = content.balance.movement.max_waypoints;
  const gridFor = gridsOf(content);
  return {
    id: 'route_state_valid',
    check({ world }) {
      const offenders: string[] = [];
      for (const entity of world.query(MovePath, InZone)) {
        const { route, waypoints, by, ride } = world.require(entity, MovePath);
        if (waypoints.length < 1 || (waypoints.length > maxWaypoints && !ride)) {
          offenders.push(`#${entity} has ${waypoints.length} waypoints`);
        }
        if (!route) continue;
        const { goal, nodes, next, remainingM } = route;
        const { zoneId } = world.require(entity, InZone);
        if (by !== undefined) offenders.push(`#${entity} has a route planned by ${by}`);
        if (!isWalkablePoint(gridFor(zoneId), goal.x, goal.z)) {
          offenders.push(`#${entity} goes to a blocked (${fmt(goal.x)}, ${fmt(goal.z)})`);
        }
        if (!(next >= 1 && next < nodes.length)) {
          offenders.push(`#${entity} route index ${next} of ${nodes.length}`);
        }
        if (!Number.isFinite(remainingM) || remainingM < 0) {
          offenders.push(`#${entity} remaining ${remainingM}`);
        }
      }
      return offenders.length === 0 ? null : `invalid route: ${listed(offenders)}`;
    },
  };
}

/** Fresh instances of the M2 invariants (one set per run: `speed_bounded` keeps state). */
export function createMovementInvariants(content: ContentBundle): Invariant[] {
  return [
    positionsWalkable(content),
    speedBounded(content),
    aoiSelfVisible(),
    aoiSymmetric(),
    routeStateValid(content),
  ];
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
 * `mob_count_bounded`: living slot mobs (Mob without Dead) never outnumber the spawn slots of the
 * content (corpses are not counted: with `respawn_s < corpse_s` a corpse and its successor may
 * coexist for a moment). M5.1: slot-less mobs (`spawnMobAt`, `Mob.slot` -1: invasions) are bounded
 * by `event_mobs_bounded` instead.
 */
function mobCountBounded(content: ContentBundle): Invariant {
  const slots = slotCount(content);
  return {
    id: 'mob_count_bounded',
    check({ world }) {
      const alive = world
        .query(Mob)
        .filter(
          (entity) => !world.has(entity, Dead) && world.require(entity, Mob).slot >= 0,
        ).length;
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

/** Slack of `run_lockout` for floating-point error (m/s). */
export const RUN_SPEED_EPSILON = 1e-9;

/**
 * `run_lockout` (M4.5.md §6.5, ADR 0016): an entity whose combat lockout is on
 * (`runStateOf(...).locked`) never walks a path planned without an explicit speed (no
 * `fixedSpeed`) faster than `balance.movement.player_speed_mps`.
 */
function runLockout(content: ContentBundle): Invariant {
  const walkSpeed = content.balance.movement.player_speed_mps;
  return {
    id: 'run_lockout',
    check({ world, clock }) {
      const offenders: string[] = [];
      for (const entity of world.query(Run, MovePath)) {
        if (runStateOf(world, clock.nowMs, entity)?.locked !== true) continue;
        const path = world.require(entity, MovePath);
        if (path.fixedSpeed === true) continue;
        if (!(path.speed <= walkSpeed + RUN_SPEED_EPSILON)) {
          offenders.push(`#${entity} at ${fmt(path.speed)} m/s > ${fmt(walkSpeed)} m/s`);
        }
      }
      return offenders.length === 0 ? null : `running while locked: ${listed(offenders)}`;
    },
  };
}

/** Fresh instances of the M4.5 locomotion invariants (docs/milestones/M4.5.md §6.5). */
export function createLocomotionInvariants(content: ContentBundle): Invariant[] {
  return [runLockout(content)];
}

/**
 * `steer_state_valid` (M4.6.md §9.1): an active steering intent has an angle, its entity is not
 * `Immobile` and walks no `MovePath` (a path or death ends steering); once an active intent took a
 * step (`steps > 0`) the position lies on the 1/1024 m steering grid (`x·1024`, `z·1024` integers).
 * Death happens after the steering system of a tick (combat), and the steering system ends the
 * intent with `immobile` at the start of the next one (M4.6.md §4.4), so an entity that died in
 * this tick may still be active while `Immobile`.
 */
function steerStateValid(): Invariant {
  return {
    id: 'steer_state_valid',
    check({ world }, report) {
      if (!steerRegistered(world)) return null;
      const diedNow = new Set<EntityId>();
      for (const event of report.events) {
        if (event.type === 'vitals.died') diedNow.add(event.payload.entity);
      }
      const offenders: string[] = [];
      for (const entity of world.query(Steer)) {
        const steer = steerStateOf(world, entity);
        if (!steer?.active) continue;
        if (steer.angle === null) offenders.push(`#${entity} active without an angle`);
        if (world.has(entity, Immobile) && !diedNow.has(entity)) {
          offenders.push(`#${entity} steering while Immobile`);
        }
        if (world.has(entity, MovePath)) offenders.push(`#${entity} steering with a MovePath`);
        const position = world.get(entity, Position);
        if (steer.steps > 0 && position) {
          const { x, z } = position;
          if (
            !Number.isInteger(x * STEER_UNITS_PER_M) ||
            !Number.isInteger(z * STEER_UNITS_PER_M)
          ) {
            offenders.push(`#${entity} at (${x}, ${z}) off the 1/1024 m grid`);
          }
        }
      }
      return offenders.length === 0 ? null : `invalid steering state: ${listed(offenders)}`;
    },
  };
}

/** Fresh instances of the M4.6 steering invariants (docs/milestones/M4.6.md §9.1). */
export function createSteerInvariants(): Invariant[] {
  return [steerStateValid()];
}

/**
 * True when the world knows the M4.8 `Sitting` component (the real `rest` module registers it; a
 * module list without `rest` does not, and an unregistered component throws on access).
 */
export function sittingRegistered(world: Simulation['world']): boolean {
  try {
    world.query(Sitting);
    return true;
  } catch {
    return false;
  }
}

/**
 * `sit_consistent` (M4.8.md §5.6, ADR 0025): a seated entity (`Sitting`) is never `Dead`, never
 * walks a `MovePath` and never steers actively (sitting stops all three, death stands the
 * character up in the same tick). M4.9 (stand up first, M4.9.md §4.7): a seated entity is held in
 * place (`MoveHold` contains the `rest` holder), and a `rest` hold without `Sitting` is an orphan
 * (every stand-up lifts it).
 */
function sitConsistent(): Invariant {
  return {
    id: 'sit_consistent',
    check({ world }) {
      if (!sittingRegistered(world)) return null;
      const steering = steerRegistered(world);
      // M4.9: a stand-in movement module may not register `MoveHold`.
      const holding = registered(world, MoveHold);
      const offenders: string[] = [];
      for (const entity of world.query(Sitting)) {
        if (world.has(entity, Dead)) offenders.push(`#${entity} seated while Dead`);
        if (world.has(entity, MovePath)) offenders.push(`#${entity} seated with a MovePath`);
        if (steering && steerStateOf(world, entity)?.active === true) {
          offenders.push(`#${entity} seated while steering`);
        }
        if (holding && !(world.get(entity, MoveHold)?.by.includes(REST_HOLD) ?? false)) {
          offenders.push(`#${entity} seated without the rest hold`);
        }
      }
      for (const entity of holding ? world.query(MoveHold) : []) {
        if (world.require(entity, MoveHold).by.includes(REST_HOLD) && !world.has(entity, Sitting)) {
          offenders.push(`#${entity} rest hold while standing`);
        }
      }
      return offenders.length === 0 ? null : `inconsistent sitting: ${listed(offenders)}`;
    },
  };
}

/** Fresh instances of the M4.8 rest invariants (docs/milestones/M4.8.md §5.6). */
export function createRestInvariants(): Invariant[] {
  return [sitConsistent()];
}

/** M5: claimed drops older than this many ticks without a commit are a bug (M5.md §7). */
export const MAX_CLAIM_AGE_TICKS = 50;

/** Item and currency totals as a short text (violation messages). */
function totalsText(snapshot: Pick<InventorySnapshot, 'items' | 'currency'>): string {
  const totals = snapshotTotals(snapshot);
  const items = [...totals.items.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, qty]) => `${id}×${qty}`);
  return `[${items.join(', ')}] + ${totals.currency}`;
}

/**
 * `ledger_matches_inventory` (M5.md §7, ADR 0027): for every character the fake DB knows, the sum
 * of its ledger rows equals its DB holdings (`totalsEqual`), and the sim view of a present player
 * without a pending mutation equals the DB row (revision, money, every item and place).
 */
function ledgerMatchesInventory(service: { get(): AutoCommitInventory | undefined }): Invariant {
  return {
    id: 'ledger_matches_inventory',
    check({ world }) {
      const db = service.get();
      if (!db) return null;
      const offenders: string[] = [];
      for (const entity of world.query(Inventory)) {
        const { characterId } = world.require(entity, Inventory);
        const stored = db.snapshotOf(characterId);
        if (!stored) continue;
        const ledger = ledgerTotals(db.ledgerOf(characterId));
        if (!totalsEqual(ledger, snapshotTotals(stored))) {
          offenders.push(`${characterId}: ledger != DB ${totalsText(stored)}`);
          continue;
        }
        if (isInventoryBusy(world, entity)) continue;
        const view = inventorySnapshotOf(world, entity);
        if (!view) continue;
        if (JSON.stringify(view) !== JSON.stringify(stored)) {
          offenders.push(
            `${characterId}: sim r${view.revision} ${totalsText(view)} != DB r${stored.revision} ${totalsText(stored)}`,
          );
        }
      }
      return offenders.length === 0 ? null : `inventory mismatch: ${listed(offenders)}`;
    },
  };
}

/**
 * `loot_committed_once` (M5.md §7, ADR 0028): no drop is committed twice – neither as a DB loot key
 * nor as an applied or not applied `inventory.committed` of a loot mutation.
 */
function lootCommittedOnce(service: { get(): AutoCommitInventory | undefined }): Invariant {
  const committed = new Set<number>();
  return {
    id: 'loot_committed_once',
    check(_sim, report) {
      const offenders: string[] = [];
      for (const event of report.events) {
        if (event.type !== 'inventory.committed' || !event.payload.mutation.loot) continue;
        const { lootId } = event.payload.mutation.loot;
        if (committed.has(lootId)) offenders.push(`drop #${lootId} committed again`);
        committed.add(lootId);
      }
      const keys = service.get()?.lootKeys() ?? [];
      if (new Set(keys).size !== keys.length) offenders.push('a DB loot key appears twice');
      return offenders.length === 0 ? null : `duplicated loot: ${listed(offenders)}`;
    },
  };
}

/**
 * `no_stale_claim` (M5.md §7): a claimed drop belongs to a pending mutation and waits at most
 * MAX_CLAIM_AGE_TICKS for its commit.
 */
function noStaleClaim(): Invariant {
  const claimedAt = new Map<EntityId, number>();
  return {
    id: 'no_stale_claim',
    check({ world }, report) {
      for (const event of report.events) {
        if (event.type === 'loot.claimed') claimedAt.set(event.payload.entity, report.tick);
        if (event.type === 'entity.destroyed') claimedAt.delete(event.payload.entity);
      }
      const pending = new Set(pendingMutations(world).map((m) => m.mutationId));
      const offenders: string[] = [];
      for (const entity of world.query(Loot)) {
        const { claimMutationId } = world.require(entity, Loot);
        if (claimMutationId === null) {
          claimedAt.delete(entity);
          continue;
        }
        if (!pending.has(claimMutationId)) {
          offenders.push(`#${entity} claimed by settled mutation ${claimMutationId}`);
        }
        const since = claimedAt.get(entity);
        if (since !== undefined && report.tick - since > MAX_CLAIM_AGE_TICKS) {
          offenders.push(`#${entity} claimed for ${report.tick - since} ticks`);
        }
      }
      return offenders.length === 0 ? null : `stale loot claims: ${listed(offenders)}`;
    },
  };
}

/**
 * `loot_lifetime` (M4.10, ADR 0035, docs/milestones/M4.10.md §4.6): at the end of a tick no
 * unclaimed drop exists at or past its `despawnAtMs` (a claimed one waits for its commit), and
 * every drop inside its last `balance.loot.expiry_warning_s` was warned (`expiryWarned`, event
 * `loot.expiring`).
 */
function lootLifetime(): Invariant {
  return {
    id: 'loot_lifetime',
    check({ world, clock, content }) {
      const now = clock.nowMs;
      const warningMs = content.balance.loot.expiry_warning_s * 1000;
      const offenders: string[] = [];
      for (const entity of world.query(Loot)) {
        const loot = world.require(entity, Loot);
        if (loot.claimMutationId === null && now >= loot.despawnAtMs) {
          offenders.push(`#${entity} ${now - loot.despawnAtMs} ms past its despawn time`);
        }
        if (!loot.expiryWarned && now >= loot.despawnAtMs - warningMs) {
          offenders.push(`#${entity} not flagged expiring`);
        }
      }
      return offenders.length === 0 ? null : `loot lifetime: ${listed(offenders)}`;
    },
  };
}

/**
 * Fresh instances of the M5 inventory invariants (docs/milestones/M5.md §7) and the M4.10
 * `loot_lifetime`. `service` gives the fake InventoryService once the scenario attached it
 * (undefined before: the checks pass).
 */
export function createInventoryInvariants(service: {
  get(): AutoCommitInventory | undefined;
}): Invariant[] {
  return [
    ledgerMatchesInventory(service),
    lootCommittedOnce(service),
    noStaleClaim(),
    lootLifetime(),
  ];
}

/**
 * True when the world knows `component` (its module is registered); querying an unregistered
 * component throws, and the stand-in module lists of some tests leave M7 modules out.
 */
function registered(world: Simulation['world'], component: ComponentDef): boolean {
  try {
    world.query(component);
    return true;
  } catch {
    return false;
  }
}

/** `mp_non_negative` (M7.md §7.4): every Mana has a finite `mp` in 0..maxMp. */
function mpNonNegative(): Invariant {
  return {
    id: 'mp_non_negative',
    check({ world }) {
      const offenders: string[] = [];
      for (const entity of world.query(Mana)) {
        const { mp, maxMp } = world.require(entity, Mana);
        if (!(Number.isFinite(mp) && mp >= 0 && mp <= maxMp)) {
          offenders.push(`#${entity} mp ${fmt(mp)} of ${fmt(maxMp)}`);
        }
      }
      return offenders.length === 0 ? null : `invalid mana: ${listed(offenders)}`;
    },
  };
}

/**
 * `cooldown_respected` (M7.md §7.4, ADR 0031): no `skills.used` of an entity earlier than
 * `cooldown_s` after its previous `skills.used` of the same skill, and no skill start (a
 * `skills.cast_started`, or the `skills.used` of an instant skill) earlier than
 * `balance.skills.gcd_s` after the entity's previous start. Times are `report.nowMs`; the history
 * of an entity is dropped when it is destroyed. Unknown skill ids are ignored (no content to
 * compare with). R3: `skills.readied` names buttons whose cooldown is over at once, so whatever was used there may be used again.
 */
function cooldownRespected(content: ContentBundle): Invariant {
  const gcdMs = content.balance.skills.gcd_s * 1000;
  /** entity -> skill id -> `nowMs` of its last `skills.used`. */
  const lastUsed = new Map<EntityId, Map<string, number>>();
  /** entity -> `nowMs` of its last skill start. */
  const lastStart = new Map<EntityId, number>();
  const ranks = Object.values(content.branches?.classes ?? {})
    .flatMap(({ stay, go }) => [stay, go])
    .flatMap((branch) => branch.ranks);
  /** Everything that may lie on the button `place`. */
  const formsAt = (place: string): string[] => [
    place,
    ...ranks.filter((rank) => rank.place === place).map(({ form }) => form),
  ];
  return {
    id: 'cooldown_respected',
    check(_sim, report) {
      const offenders: string[] = [];
      const now = report.nowMs;
      const start = (entity: EntityId, skillId: string): void => {
        const previous = lastStart.get(entity);
        if (previous !== undefined && now - previous < gcdMs) {
          offenders.push(
            `#${entity} started ${skillId} ${now - previous} ms after its last start (gcd ${gcdMs} ms)`,
          );
        }
        lastStart.set(entity, now);
      };
      for (const event of report.events) {
        switch (event.type) {
          case 'skills.cast_started':
            start(event.payload.entity, event.payload.skillId);
            break;
          case 'skills.used': {
            const { entity, skillId } = event.payload;
            const skill = content.skills[skillId];
            if (!skill) break;
            if (skill.cast_time_s === 0) start(entity, skillId);
            let used = lastUsed.get(entity);
            if (!used) {
              used = new Map();
              lastUsed.set(entity, used);
            }
            const previous = used.get(skillId);
            const cooldownMs = skill.cooldown_s * 1000;
            if (previous !== undefined && now - previous < cooldownMs) {
              offenders.push(
                `#${entity} used ${skillId} ${now - previous} ms after the last use (cooldown ${cooldownMs} ms)`,
              );
            }
            used.set(skillId, now);
            break;
          }
          case 'skills.readied':
            for (const place of event.payload.skillIds) {
              for (const id of formsAt(place)) lastUsed.get(event.payload.entity)?.delete(id);
            }
            break;
          case 'entity.destroyed':
            lastUsed.delete(event.payload.entity);
            lastStart.delete(event.payload.entity);
            break;
          default:
            break;
        }
      }
      return offenders.length === 0 ? null : `cooldown broken: ${listed(offenders)}`;
    },
  };
}

/** `effects_capped` (M7.md §7.4): no entity carries more than `max_effects_per_entity` effects. */
function effectsCapped(content: ContentBundle): Invariant {
  const max = content.balance.skills.max_effects_per_entity;
  return {
    id: 'effects_capped',
    check({ world }) {
      if (!registered(world, ActiveEffects)) return null;
      const offenders: string[] = [];
      for (const entity of world.query(ActiveEffects)) {
        const { list } = world.require(entity, ActiveEffects);
        if (list.length > max) offenders.push(`#${entity} has ${list.length} effects`);
      }
      return offenders.length === 0 ? null : `more than ${max} effects: ${listed(offenders)}`;
    },
  };
}

/**
 * `cast_not_moving` (M7.md §7.4): an entity with `Casting` walks no `MovePath` and does not steer
 * actively (a cast stops both when it starts, and an own move or steering intent interrupts it).
 */
function castNotMoving(): Invariant {
  return {
    id: 'cast_not_moving',
    check({ world }) {
      if (!registered(world, Casting)) return null;
      const steering = steerRegistered(world);
      const offenders: string[] = [];
      for (const entity of world.query(Casting)) {
        if (world.has(entity, MovePath)) offenders.push(`#${entity} casting with a MovePath`);
        if (steering && steerStateOf(world, entity)?.active === true) {
          offenders.push(`#${entity} casting while steering`);
        }
      }
      return offenders.length === 0 ? null : `moving while casting: ${listed(offenders)}`;
    },
  };
}

/**
 * `skill_approach_valid` (M4.16, ADR 0031 addendum): who walks into the range of a skill is a living
 * player that neither casts, attacks, steers nor sits, its target lives in the same zone, the walk is
 * not over time and its planned path is its own.
 */
function skillApproachValid(): Invariant {
  return {
    id: 'skill_approach_valid',
    check({ world }, report) {
      if (!registered(world, SkillApproach)) return null;
      const offenders: string[] = [];
      for (const entity of world.query(SkillApproach)) {
        const { target, untilMs, goal } = world.require(entity, SkillApproach);
        const bad = (what: string): void => void offenders.push(`#${entity} ${what}`);
        if (!world.has(entity, Player) || world.has(entity, Dead)) bad('is no living player');
        if (world.has(entity, Casting)) bad('casts');
        if (world.has(entity, AutoAttack)) bad('attacks');
        if (world.has(entity, MoveHold)) bad('is seated');
        if (steerStateOf(world, entity)?.active === true) bad('steers');
        if (
          !world.exists(target) ||
          world.has(target, Dead) ||
          world.get(target, InZone)?.zoneId !== world.get(entity, InZone)?.zoneId
        ) {
          bad(`has no living target #${target}`);
        }
        if (report.nowMs > untilMs) bad(`is ${report.nowMs - untilMs} ms over time`);
        const by = world.get(entity, MovePath)?.by;
        if (goal !== null && world.has(entity, MovePath) && by !== 'skills') {
          bad(`walks a path of ${by ?? 'move_to'}`);
        }
      }
      return offenders.length === 0 ? null : `walk to a skill: ${listed(offenders)}`;
    },
  };
}

/**
 * `mark_still` (R2.1, ADR 0088): a mark on the ground never moves, belongs to the running cast of its creature and is gone
 * when its time is over; so is a burning patch and (V1) a crust.
 */
function markStill(): Invariant {
  const seen = new Map<EntityId, { x: number; z: number }>();
  return {
    id: 'mark_still',
    check({ world }, report) {
      if (!registered(world, GroundMark)) return null;
      const offenders: string[] = [];
      for (const id of seen.keys()) if (!world.exists(id)) seen.delete(id);
      const lying = [GroundMark, HazardPatch, HazardCrust].flatMap((def) => world.query(def));
      for (const id of lying) {
        const { x, z } = world.require(id, Position);
        const first = seen.get(id) ?? { x, z };
        seen.set(id, first);
        if (first.x !== x || first.z !== z)
          offenders.push(`#${id} moved to (${fmt(x)}, ${fmt(z)})`);
        const mark = world.get(id, GroundMark);
        // A trap waits by itself, a mark strikes again by itself (R2.2) or comes out of a wall (HN), but not without the owner.
        if (mark && (mark.armsMs !== undefined || mark.pulses || mark.loose)) {
          const hasOwner = world.exists(mark.source) && !world.has(mark.source, Dead);
          if (!hasOwner) offenders.push(`#${id} without its owner #${mark.source}`);
        } else if (mark && world.get(mark.source, Casting)?.mark !== id) {
          offenders.push(`#${id} without the cast of #${mark.source}`);
        }
        const { untilMs = 0 } =
          (mark && { untilMs: mark.landsMs }) ??
          world.get(id, HazardPatch) ??
          world.get(id, HazardCrust) ??
          {};
        if (untilMs <= report.nowMs) offenders.push(`#${id} is over since ${untilMs}`);
      }
      return offenders.length === 0 ? null : `marks on the ground: ${listed(offenders)}`;
    },
  };
}

/** `shield_non_negative` (R2.1): a shield is a whole number above nothing, on somebody alive, and gone when its time is over. */
function shieldNonNegative(): Invariant {
  return {
    id: 'shield_non_negative',
    check({ world }, report) {
      if (!registered(world, Shield)) return null;
      const offenders = world.query(Shield).filter((entity) => {
        const { points, untilMs } = world.require(entity, Shield);
        const isWhole = Number.isInteger(points) && points > 0;
        return !isWhole || world.has(entity, Dead) || untilMs <= report.nowMs;
      });
      return offenders.length === 0 ? null : `shields: ${listed(offenders.map((id) => `#${id}`))}`;
    },
  };
}

/**
 * `stagger_bounded` (R2.1): whoever is staggered neither walks, casts nor strikes, and nobody is staggered again within
 * `balance.skills.stagger_immune_s` after the last time (but a `sure` one, R3: a guardian kneels for his broken cast).
 */
function staggerBounded(content: ContentBundle): Invariant {
  const restMs = (content.balance.skills.stagger_immune_s ?? 0) * 1000;
  /** Until when, and when it began, by entity. */
  const last = new Map<EntityId, { fromMs: number; untilMs: number }>();
  return {
    id: 'stagger_bounded',
    check({ world }, report) {
      if (!registered(world, ActiveEffects)) return null;
      const offenders: string[] = [];
      const held = new Set<EntityId>();
      for (const id of last.keys()) if (!world.exists(id)) last.delete(id);
      for (const entity of world.query(ActiveEffects)) {
        const effects = effectsOf(world, entity);
        const stagger = effects.find((effect) => effect.stagger === true);
        // D2: a pebble stops like a stagger, but it has no rest and begins none.
        const stop = stagger ?? effects.find((effect) => effect.halts === true);
        if (!stop) continue;
        if (world.has(entity, MovePath)) offenders.push(`#${entity} walks`);
        if (world.has(entity, Casting)) offenders.push(`#${entity} casts`);
        if (!stagger) continue;
        held.add(entity);
        const before = last.get(entity);
        if (before && before.fromMs !== stagger.appliedAtMs && stagger.sure !== true) {
          const restedMs = stagger.appliedAtMs - before.untilMs;
          if (restedMs < restMs) offenders.push(`#${entity} again after ${restedMs} ms`);
        }
        last.set(entity, { fromMs: stagger.appliedAtMs, untilMs: stagger.expiresAtMs });
      }
      for (const event of report.events) {
        if (event.type !== 'combat.attack_resolved' || !held.has(event.payload.src)) continue;
        const from = last.get(event.payload.src)?.fromMs ?? 0;
        // A blow of the tick in which the stagger came may have been struck before it.
        if (from < report.nowMs) offenders.push(`#${event.payload.src} strikes`);
      }
      return offenders.length === 0 ? null : `staggered: ${listed(offenders)}`;
    },
  };
}

/** Fresh instances of the skill invariants (docs/milestones/M7.md §7.4, M4.16.md §3). */
export function createSkillInvariants(content: ContentBundle): Invariant[] {
  return [
    mpNonNegative(),
    cooldownRespected(content),
    effectsCapped(content),
    castNotMoving(),
    skillApproachValid(),
    markStill(),
    shieldNonNegative(),
    staggerBounded(content),
  ];
}

/**
 * `event_mobs_bounded` (M5.1, docs/milestones/M5.1.md §6.6): living mobs of an event never outnumber
 * the `max_alive` of their run and never have a spawn slot. R2.3: an invasion and a step of a chain may run at once; mobs
 * without a run are the patrol of an aftermath, as many as the content says at most. No-op when the events
 * module is not registered.
 */
function eventMobsBounded(content: ContentBundle): Invariant {
  return {
    id: 'event_mobs_bounded',
    check({ world }) {
      if (!registered(world, EventMob)) return null;
      const living = world.query(EventMob).filter((entity) => !world.has(entity, Dead));
      const offenders: string[] = [];
      for (const entity of living) {
        if ((world.get(entity, Mob)?.slot ?? -1) >= 0)
          offenders.push(`#${entity} has a spawn slot`);
      }
      let left = living;
      for (const run of [eventRunOf(world), chainRunOf(world)]) {
        if (!run) continue;
        const event =
          invasionOf(content.events, run.eventId) ?? chainOf(content.events, run.eventId);
        const max = event?.max_alive ?? 0;
        const own = left.filter((e) => world.get(e, EventMob)?.runId === run.runId);
        if (own.length > max) offenders.push(`${own.length} living event mobs > max_alive ${max}`);
        left = left.filter((e) => !own.includes(e));
      }
      const patrols = (content.events?.chains ?? []).reduce((sum, chain) => {
        const { id = '' } = chainStateOf(world, chain.id)?.aftermath ?? {};
        const groups = chain.aftermaths[id]?.patrols ?? [];
        return sum + groups.flatMap(({ mobs }) => mobs).reduce((all, { count }) => all + count, 0);
      }, 0);
      if (left.length > patrols) offenders.push(`${left.length} living event mobs without a run`);
      return offenders.length === 0 ? null : `event mobs: ${listed(offenders)}`;
    },
  };
}

/**
 * `event_rewards_once` (M5.1, ADR 0033): every `events.reward_delivered` / `reward_forfeited`
 * belongs to a planned reward of its run (`events.rewards_planned`) and each planned reward ends at
 * most once (delivered XOR forfeited, never twice).
 */
function eventRewardsOnce(): Invariant {
  const planned = new Set<string>();
  const finished = new Set<string>();
  return {
    id: 'event_rewards_once',
    check(_sim, report) {
      const offenders: string[] = [];
      for (const event of report.events) {
        if (event.type === 'events.rewards_planned') {
          for (const reward of event.payload.rewards) {
            planned.add(`${reward.runId}:${reward.characterId}`);
          }
        } else if (
          event.type === 'events.reward_delivered' ||
          event.type === 'events.reward_forfeited'
        ) {
          const key = `${event.payload.runId}:${event.payload.characterId}`;
          if (!planned.has(key)) offenders.push(`${key} ended without a plan`);
          if (finished.has(key)) offenders.push(`${key} ended twice`);
          finished.add(key);
        }
      }
      return offenders.length === 0 ? null : `event rewards: ${listed(offenders)}`;
    },
  };
}

/** Fresh instances of the M5.1 event invariants (active only with the events module). */
export function createEventInvariants(content: ContentBundle): Invariant[] {
  return [eventMobsBounded(content), eventRewardsOnce()];
}
