/**
 * sim-runner scenario `combat` (docs/milestones/M3.md §8): the walkers scenario where every 2nd
 * walker is a fighter. Fighters start inside the zone's mob areas, send `combat.attack` on the
 * nearest living mob every 2 s (or walk towards it when it is out of reach) and `vitals.respawn`
 * when they are dead. Pure and deterministic like the walkers scenario (tick-based time, the
 * scenario PRNG; never the sim's Rng).
 */
import type { ContentBundle, MapArea } from '@ronnage/content-schema';
import {
  COMBAT_COMMANDS,
  createRng,
  Dead,
  findPlayerEntity,
  InZone,
  isMoving,
  Mob,
  MOVEMENT_COMMANDS,
  Position,
  VITALS_COMMANDS,
  type AttackPayload,
  type EntityId,
  type MoveToPayload,
  type RespawnPayload,
  type Simulation,
  type World,
} from '@ronnage/sim';
import { cellIndexAt, reachableFrom, scenarioGrid } from './nav';
import {
  createWalkersScenario,
  pickScenarioZone,
  SCENARIO_SEED_SALT,
  WALKER_DEFAULTS,
  type CombatStats,
  type Scenario,
  type WalkerHooks,
  type WalkersOptions,
} from './scenario';

export type { CombatStats } from './scenario';

export const COMBAT_DEFAULTS = {
  /** A fighter decides every this many ms (M3.md §8: attack every 2 s). */
  decisionIntervalMs: 2_000,
  /** Every `fighterEvery`-th walker (index % n === n - 1) is a fighter. */
  fighterEvery: 2,
  /** Longest straight step of a fighter walking towards an out-of-reach mob (< move_to limit). */
  approachStepM: 60,
} as const;

/** Salt of the combat scenario's own PRNG (separate from the walkers' stream). */
const COMBAT_SEED_SALT = 0x27d4eb2f;

/**
 * M4.8: plain walkers (not fighters) whose index has this remainder modulo 10 sit down at their idle
 * pauses in the combat scenario (with the default `every` 2 the fighters are the odd indices).
 */
export const COMBAT_SITTER_REMAINDER = 4;

interface Fighter {
  readonly characterId: string;
  /** Next tick of a decision (staggered so not every fighter acts in the same tick). */
  nextTick: number;
  seq: number;
}

const bump = (record: Record<string, number>, key: string): void => {
  record[key] = (record[key] ?? 0) + 1;
};

/** Nearest living mob in `zoneId` to (x, z); ties: lower entity id (ascending query). */
export function nearestLivingMob(
  world: World,
  zoneId: string,
  x: number,
  z: number,
): { entity: EntityId; distance: number; x: number; z: number } | null {
  let best: { entity: EntityId; distance: number; x: number; z: number } | null = null;
  for (const entity of world.query(Mob, Position, InZone)) {
    if (world.has(entity, Dead) || world.require(entity, InZone).zoneId !== zoneId) continue;
    const p = world.require(entity, Position);
    const d = Math.sqrt((p.x - x) ** 2 + (p.z - z) ** 2);
    if (best === null || d < best.distance) best = { entity, distance: d, x: p.x, z: p.z };
  }
  return best;
}

/** Mob areas (map rectangles) referenced by the zone's spawns, in spawn order. */
function spawnAreas(content: ContentBundle, zoneId: string): MapArea[] {
  const zone = content.zones[zoneId];
  if (!zone?.map) return [];
  const map = content.maps[zone.map];
  const areas: MapArea[] = [];
  for (const spawn of zone.spawns) {
    if (!('area' in spawn)) continue;
    const area = map?.areas.find((a) => a.name === spawn.area);
    if (area && !areas.includes(area)) areas.push(area);
  }
  return areas;
}

/** True when walker `index` is a fighter of the combat scenario (every `fighterEvery`-th). */
export function isCombatFighter(index: number): boolean {
  const every = COMBAT_DEFAULTS.fighterEvery;
  return index % every === every - 1;
}

/** Hooks of the `loot` (M5) and `skills` (M7) scenarios into the combat scenario (internal). */
export interface CombatHooks extends Pick<WalkerHooks, 'inventory'> {
  /** Class of fighter number `ordinal` (0-based among the fighters; undefined = default class). */
  fighterClass?: (ordinal: number) => string | undefined;
  /**
   * While this returns true for a living fighter, its decision (attack / approach) waits for the
   * next tick (e.g. during a cast, which an attack or a move would interrupt).
   */
  holdDecision?: (sim: Simulation, entity: EntityId) => boolean;
}

export function createCombatScenario(options: WalkersOptions, hooks: CombatHooks = {}): Scenario {
  const { content } = options;
  const count = options.walkers ?? WALKER_DEFAULTS.walkers;
  const zoneId = pickScenarioZone(content);
  const zone = content.zones[zoneId];
  const rules = content.balance.combat;
  const every = COMBAT_DEFAULTS.fighterEvery;
  const isFighter = isCombatFighter;

  const rng = createRng(options.seed ^ SCENARIO_SEED_SALT ^ COMBAT_SEED_SALT);
  const grid = scenarioGrid(content, zoneId);
  const reachable = zone ? reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z) : undefined;
  const areas = spawnAreas(content, zoneId);

  /** Random reachable point inside a random mob area of the zone, or null. */
  const pickAreaStart = (): { x: number; z: number; heading: number } | null => {
    if (areas.length === 0 || !reachable) return null;
    for (let attempt = 0; attempt < 64; attempt++) {
      const area = areas[rng.int(0, areas.length - 1)] as MapArea;
      const x = rng.float(area.x, area.x + area.width);
      const z = rng.float(area.z, area.z + area.depth);
      const index = cellIndexAt(grid, x, z);
      if (index >= 0 && reachable[index] === 1) return { x, z, heading: 0 };
    }
    return null;
  };

  const walkers = createWalkersScenario(options, {
    // M5: the loot scenario's starter kits.
    ...(hooks.inventory ? { inventory: hooks.inventory } : {}),
    noWalk: isFighter,
    // M4.5: the fighters run too (combat locks them), besides the default even-index runners.
    run: (index) => index % 2 === 0 || isFighter(index),
    // M4.8: fighters never take idle pauses, so a deterministic 10 % of the plain walkers sits
    // instead (the default `isSitter` indices are fighters here).
    sit: (index) => !isFighter(index) && index % 10 === COMBAT_SITTER_REMAINDER,
    // M7: the skills scenario picks the fighters' classes.
    classOf: (index) =>
      isFighter(index) ? hooks.fighterClass?.((index - (every - 1)) / every) : undefined,
    // Fighters start in the hunting areas (zones without mob areas: the default pick).
    start: (index, pick) => {
      if (!isFighter(index)) return undefined;
      return pickAreaStart() ?? pick();
    },
  });

  const intervalTicks = (tickMs: number): number =>
    Math.max(1, Math.round(COMBAT_DEFAULTS.decisionIntervalMs / tickMs));
  const fighters: Fighter[] = [];
  for (let i = 0; i < count; i++) {
    if (isFighter(i)) fighters.push({ characterId: `walker-${i}`, nextTick: 0, seq: 1_000_000 });
  }
  const fighterEntities = new Set<EntityId>();
  const stats: CombatStats = {
    fighters: fighters.length,
    attacks: { issued: 0, accepted: 0, rejected: {} },
    respawns: { issued: 0, accepted: 0, rejected: {} },
    approaches: 0,
    kills: 0,
    killsByFighters: 0,
    playerDeaths: 0,
    mobDeaths: 0,
    swings: 0,
    respawned: 0,
    xpGained: 0,
    spGained: 0,
    levelUps: 0,
    highestLevel: 1,
  };

  return {
    name: 'combat',
    invariants: walkers.invariants,

    beforeTick(sim, tick) {
      walkers.beforeTick(sim, tick);
      if (tick === 1) {
        const interval = intervalTicks(sim.tickMs);
        // First decision 1..interval ticks after the spawn, staggered by the scenario PRNG.
        for (const fighter of fighters) fighter.nextTick = 2 + rng.int(0, interval - 1);
        return;
      }
      for (const fighter of fighters) {
        if (tick < fighter.nextTick) continue;
        fighter.nextTick = tick + intervalTicks(sim.tickMs);
        const entity = findPlayerEntity(sim.world, fighter.characterId);
        if (entity === undefined) continue;
        fighterEntities.add(entity);
        if (sim.world.has(entity, Dead)) {
          const payload: RespawnPayload = {};
          sim.enqueue({ type: VITALS_COMMANDS.respawn, actor: entity, payload });
          continue;
        }
        if (hooks.holdDecision?.(sim, entity)) {
          fighter.nextTick = tick + 1;
          continue;
        }
        const own = sim.world.require(entity, Position);
        const mob = nearestLivingMob(sim.world, zoneId, own.x, own.z);
        if (mob === null) continue;
        fighter.seq = (fighter.seq + 1) >>> 0;
        if (mob.distance <= rules.max_target_distance_m) {
          const payload: AttackPayload = { entityId: mob.entity, seq: fighter.seq };
          sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: entity, payload });
          continue;
        }
        if (isMoving(sim.world, entity)) continue;
        // Out of reach: walk (at most approachStepM) towards the mob, then attack next time.
        const k = Math.min(1, COMBAT_DEFAULTS.approachStepM / mob.distance);
        const payload: MoveToPayload = {
          x: own.x + (mob.x - own.x) * k,
          z: own.z + (mob.z - own.z) * k,
          seq: fighter.seq,
        };
        sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: entity, payload });
        stats.approaches++;
      }
    },

    afterTick(sim, report) {
      walkers.afterTick(sim, report);
      for (const { command, result } of report.commands) {
        if (command.actor === null || !fighterEntities.has(command.actor)) continue;
        const bucket =
          command.type === COMBAT_COMMANDS.attack
            ? stats.attacks
            : command.type === VITALS_COMMANDS.respawn
              ? stats.respawns
              : undefined;
        if (!bucket) continue;
        bucket.issued++;
        if (result.ok) bucket.accepted++;
        else bump(bucket.rejected, result.reason);
      }
      for (const event of report.events) {
        switch (event.type) {
          case 'spawn.mob_killed':
            stats.kills++;
            if (event.payload.killer !== null && fighterEntities.has(event.payload.killer)) {
              stats.killsByFighters++;
            }
            break;
          case 'vitals.died':
            if (sim.world.has(event.payload.entity, Mob)) stats.mobDeaths++;
            else stats.playerDeaths++;
            break;
          case 'combat.attack_resolved':
            stats.swings++;
            break;
          case 'vitals.respawned':
            stats.respawned++;
            break;
          case 'progression.xp_gained':
            stats.xpGained += event.payload.xp;
            stats.spGained += event.payload.sp;
            break;
          case 'progression.leveled_up':
            stats.levelUps++;
            stats.highestLevel = Math.max(stats.highestLevel, event.payload.level);
            break;
          default:
            break;
        }
      }
    },

    summary: () => ({
      ...walkers.summary(),
      scenario: 'combat',
      combat: {
        ...stats,
        attacks: { ...stats.attacks, rejected: { ...stats.attacks.rejected } },
        respawns: { ...stats.respawns, rejected: { ...stats.respawns.rejected } },
      },
    }),
  };
}

/** One line of combat statistics for the CLI. */
export function formatCombatStats(stats: CombatStats): string {
  const reasons = (record: Record<string, number>): string => {
    const entries = Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return entries.length === 0 ? '' : ` (${entries.map(([r, n]) => `${r} ${n}`).join(', ')})`;
  };
  const { attacks, respawns } = stats;
  return (
    `fighters ${stats.fighters}: attacks ${attacks.issued} (accepted ${attacks.accepted}` +
    `${reasons(attacks.rejected)}), approaches ${stats.approaches}, swings ${stats.swings}, ` +
    `kills ${stats.kills} (by fighters ${stats.killsByFighters}), deaths: players ${stats.playerDeaths}` +
    `, mobs ${stats.mobDeaths}; respawns ${respawns.issued} (accepted ${respawns.accepted}` +
    `${reasons(respawns.rejected)}), respawned ${stats.respawned}; xp ${stats.xpGained}, ` +
    `sp ${stats.spGained}, level-ups ${stats.levelUps} (highest level ${stats.highestLevel})`
  );
}
