/**
 * M6.2 (docs/milestones/M6.2.md §13.1): the `world` scenario. Walkers spread over the road graph
 * of the big open zone (src/world-routes.ts) and run along it hop by hop (`movement.move_to`,
 * at most `WORLD_DEFAULTS.hopM` per hop), so the whole map, all its mobs (565 since M4.13) and their dormancy are
 * exercised; every `travellerEvery`-th walker starts next to a waystone and, whenever it stands
 * near a discovered stone with the cooldown over, channels a jump to another discovered stone
 * (`travel.start`). Dead walkers respawn (respawn points). Invariants: `discovery_monotonic`,
 * `travel_consistent`, `dormant_mob_idle`. The CLI reports tick p50/p99, the dormant share,
 * discoveries, travels and memory.
 *
 * Deterministic like the other scenarios: a scenario PRNG seeded from the run seed (never the
 * sim's Rng) and the tick number as time.
 */
import type { ContentBundle, Waystone, Zone } from '@ronnage/content-schema';
import {
  autoAttackTargetOf,
  createRng,
  Dead,
  Discoveries,
  discoveriesOf,
  findPlayerEntity,
  isDormant,
  isMoving,
  isSitting,
  LOCOMOTION_COMMANDS,
  Mob,
  MOVEMENT_COMMANDS,
  Position,
  PRESENCE_COMMANDS,
  TRAVEL_COMMANDS,
  TravelChannel,
  travelStateOf,
  VITALS_COMMANDS,
  type EntityId,
  type MoveToPayload,
  type RespawnPayload,
  type SetRunPayload,
  type Simulation,
  type SpawnPayload,
  type TickReport,
  type TravelStartPayload,
} from '@ronnage/sim';
import type { Invariant } from './index';
import { cellIndexAt, reachableFrom, ScenarioError, scenarioGrid, type ScenarioGrid } from './nav';
import {
  pickScenarioZone,
  populateTracker,
  SCENARIO_SEED_SALT,
  scenarioInvariants,
  type MoveStats,
  type Scenario,
  type ScenarioSummary,
  type WalkersOptions,
  type WorldStats,
} from './scenario';
import { GREENHOLLOW_ROUTES, type RoutePoint, type WorldRoute } from './world-routes';

export const WORLD_DEFAULTS = {
  /** Walkers when `--walkers` is not given (bible §13: about 300 bots over all regions). */
  walkers: 300,
  /** Longest hop of one `move_to` (m): below `max_target_distance_m` 80. */
  hopM: 70,
  /** A waypoint counts as reached within this distance (m). */
  arriveM: 4,
  /** Route points are snapped to a reachable walkable cell within this distance (m). */
  snapM: 8,
  /** Every n-th walker (index % n === 0) is a traveller. */
  travellerEvery: 3,
  /** A traveller detours to a discovered stone within this distance (m) to use it. */
  detourM: 14,
  /** Idle ticks after a refused move (then the next waypoint is tried). */
  retryTicks: 10,
  /** Ticks a dead walker waits before `vitals.respawn`. */
  respawnTicks: 30,
  /** Ticks between two samples of the dormant share. */
  sampleEvery: 10,
} as const;

type WorldOptions = WalkersOptions & {
  /** Road waypoints (default: the greenhollow road graph, falling back to a waystone tour). */
  routes?: readonly WorldRoute[];
};

interface Walker {
  readonly characterId: string;
  /** The walker's entity once spawned (stable: respawns keep the entity). */
  entity: EntityId | undefined;
  readonly traveller: boolean;
  route: RoutePoint[];
  index: number;
  direction: 1 | -1;
  walking: boolean;
  idleUntil: number;
  seq: number;
  failures: number;
  /** Stone the traveller walks to before it travels (null = following its route). */
  stone: Waystone | null;
}

const distance = (a: RoutePoint, b: RoutePoint) => Math.hypot(a.x - b.x, a.z - b.z);

/** Nearest reachable walkable cell centre within `radius` of (x, z), or null (ring search). */
function snapReachable(
  grid: ScenarioGrid,
  reachable: Uint8Array,
  x: number,
  z: number,
  radius: number,
): RoutePoint | null {
  const size = grid.cellSize;
  const col0 = Math.floor(x / size);
  const row0 = Math.floor(z / size);
  const maxRing = Math.ceil(radius / size);
  let best: RoutePoint | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (let ring = 0; ring <= maxRing; ring++) {
    for (let row = row0 - ring; row <= row0 + ring; row++) {
      for (let col = col0 - ring; col <= col0 + ring; col++) {
        if (Math.max(Math.abs(row - row0), Math.abs(col - col0)) !== ring) continue;
        if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) continue;
        if (reachable[row * grid.cols + col] !== 1) continue;
        const c = { x: (col + 0.5) * size, z: (row + 0.5) * size };
        const d = distance(c, { x, z });
        if (d <= radius && d < bestD) {
          best = c;
          bestD = d;
        }
      }
    }
    // Cells of a farther ring are at least (ring) cells away: stop once something closer is known.
    if (best && bestD <= ring * size) break;
  }
  return best;
}

/** Usable routes on this map: points snapped to reachable cells, routes with >= 2 points. */
function usableRoutes(
  zone: Zone,
  grid: ScenarioGrid,
  reachable: Uint8Array,
  routes: readonly WorldRoute[],
): RoutePoint[][] {
  const result: RoutePoint[][] = [];
  for (const route of routes) {
    const points: RoutePoint[] = [];
    for (const point of route.points) {
      if (point.x < 0 || point.z < 0 || point.x > zone.size.width || point.z > zone.size.depth) {
        continue;
      }
      const snapped = snapReachable(grid, reachable, point.x, point.z, WORLD_DEFAULTS.snapM);
      if (snapped) points.push(snapped);
    }
    if (points.length >= 2) result.push(points);
  }
  return result;
}

/**
 * `discovery_monotonic`: a player's discoveries (`discoveriesOf`) never lose an id during a run.
 * `travel_consistent`: a channel exists only on living, standing characters; an arrival lands on
 * a walkable cell in the arrival ring of its target stone (or, when the ring is full, within the
 * snap radius of the stone). `dormant_mob_idle`: a dormant mob has no auto-attack target and no
 * path. Fresh instances per call.
 */
export function createWorldInvariants(content: ContentBundle, zoneId: string): Invariant[] {
  const zone = content.zones[zoneId];
  const grid = scenarioGrid(content, zoneId);
  const known = new Map<EntityId, Set<string>>();
  const ring = content.balance.world?.waystone_arrival_ring_m;
  const snap = content.balance.movement.snap_radius_m;
  const stones = new Map((zone?.waystones ?? []).map((s) => [s.id, s]));
  return [
    {
      id: 'discovery_monotonic',
      check(sim) {
        const problems: string[] = [];
        const seen = new Set<EntityId>();
        for (const entity of sim.world.query(Discoveries)) {
          const state = discoveriesOf(sim.world, sim.content, entity);
          const ids = [
            ...state.waystones.map((id) => `w:${id}`),
            ...state.landmarks.map((id) => `l:${id}`),
          ];
          seen.add(entity);
          const now = new Set(ids);
          const before = known.get(entity);
          if (before) {
            for (const id of before) if (!now.has(id)) problems.push(`#${entity} lost ${id}`);
          }
          known.set(entity, now);
        }
        for (const entity of known.keys()) if (!seen.has(entity)) known.delete(entity);
        return problems.length === 0 ? null : problems.slice(0, 5).join('; ');
      },
    },
    {
      id: 'travel_consistent',
      check(sim, report: TickReport) {
        const problems: string[] = [];
        for (const entity of sim.world.query(TravelChannel)) {
          if (sim.world.has(entity, Dead)) problems.push(`#${entity} channels while dead`);
          if (isSitting(sim.world, entity)) problems.push(`#${entity} channels while seated`);
        }
        const landings = new Map<EntityId, RoutePoint>();
        for (const event of report.events) {
          if (event.type === 'movement.teleported' && event.payload.reason === 'travel') {
            landings.set(event.payload.entity, { x: event.payload.x, z: event.payload.z });
          }
        }
        for (const event of report.events) {
          if (event.type !== 'travel.ended' || event.payload.reason !== 'arrived') continue;
          const { entity, to } = event.payload;
          const at = landings.get(entity);
          const stone = stones.get(to);
          if (!at || !stone) {
            problems.push(`#${entity} arrived at ${to} without a travel teleport`);
            continue;
          }
          const index = cellIndexAt(grid, at.x, at.z);
          if (index < 0 || grid.blocked[index] !== 0) {
            problems.push(`#${entity} landed on a blocked cell (${at.x}, ${at.z})`);
          }
          const d = distance(at, stone);
          const inRing = ring !== undefined && d >= ring.min - 1e-6 && d <= ring.max + 1e-6;
          if (!inRing && d > snap + 1e-6) {
            problems.push(`#${entity} landed ${d.toFixed(2)} m from ${to}`);
          }
        }
        return problems.length === 0 ? null : problems.slice(0, 5).join('; ');
      },
    },
    {
      id: 'dormant_mob_idle',
      check(sim) {
        const problems: string[] = [];
        for (const mob of sim.world.query(Mob)) {
          if (!isDormant(sim.world, mob)) continue;
          if (autoAttackTargetOf(sim.world, mob) !== null) problems.push(`#${mob} has a target`);
          if (isMoving(sim.world, mob)) problems.push(`#${mob} walks`);
        }
        return problems.length === 0 ? null : problems.slice(0, 5).join('; ');
      },
    },
  ];
}

export function createWorldScenario(options: WorldOptions): Scenario {
  const { content } = options;
  const count = options.walkers ?? WORLD_DEFAULTS.walkers;
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new ScenarioError(`walkers must be a non-negative integer, got ${count}`);
  }
  const zoneId = pickScenarioZone(content);
  const zone = content.zones[zoneId];
  if (!zone) throw new ScenarioError(`unknown zone ${zoneId}`);
  const stones = zone.waystones ?? [];
  if (stones.length === 0 || !content.balance.world) {
    throw new ScenarioError(
      `zone ${zoneId} has no waystones or balance.world (M6.2 content needed)`,
    );
  }
  const classId = Object.keys(content.classes).sort()[0];
  if (classId === undefined) throw new ScenarioError('the content bundle has no classes');
  const rules = content.balance.world;

  const grid = scenarioGrid(content, zoneId);
  const reachable = reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z);
  let routes = usableRoutes(zone, grid, reachable, options.routes ?? GREENHOLLOW_ROUTES);
  if (routes.length === 0) {
    // Another map (a test map): a tour over the reachable stones in content order.
    const tour = stones
      .map((s) => snapReachable(grid, reachable, s.x, s.z, WORLD_DEFAULTS.snapM))
      .filter((s): s is RoutePoint => s !== null);
    if (tour.length >= 2) routes = [tour];
  }
  if (routes.length === 0) throw new ScenarioError(`no usable route in zone ${zoneId}`);

  const rng = createRng(options.seed ^ SCENARIO_SEED_SALT ^ 0x62);
  const populate = populateTracker(zoneId);
  const walkers: Walker[] = Array.from({ length: count }, (_, i) => {
    const route = routes[i % routes.length] as RoutePoint[];
    return {
      characterId: `wanderer-${i}`,
      entity: undefined,
      traveller: i % WORLD_DEFAULTS.travellerEvery === 0,
      route,
      index: (i * 7) % route.length,
      direction: i % 2 === 0 ? 1 : -1,
      walking: false,
      idleUntil: 3 + rng.int(0, 20),
      seq: 0,
      failures: 0,
      stone: null,
    };
  });
  const byCharacter = new Map(walkers.map((w) => [w.characterId, w]));
  const byEntity = new Map<EntityId, Walker>();
  const entityOf = (sim: Simulation, walker: Walker): EntityId | undefined => {
    if (walker.entity !== undefined && sim.world.exists(walker.entity)) return walker.entity;
    walker.entity = findPlayerEntity(sim.world, walker.characterId);
    if (walker.entity !== undefined) byEntity.set(walker.entity, walker);
    return walker.entity;
  };
  const pending = new Map<EntityId, Walker>();
  const pendingTravel = new Map<EntityId, Walker>();
  const moves: MoveStats = { issued: 0, accepted: 0, rejected: {}, noTarget: 0 };
  const stats: WorldStats = {
    routes: routes.length,
    travellers: walkers.filter((w) => w.traveller).length,
    discoveries: { waystone: 0, landmark: 0 },
    travels: { issued: 0, accepted: 0, rejected: {} },
    ended: {},
    respawnPoints: {},
    respawns: 0,
    dormantShare: 0,
    mobsAlive: 0,
  };
  const spawnFailures: Record<string, number> = {};
  let spawned = 0;
  let running = 0;
  let dormantSum = 0;
  let samples = 0;

  /** Spawn point of walker i: travellers next to a stone, the others on their route. */
  const startOf = (walker: Walker, i: number): RoutePoint => {
    if (walker.traveller) {
      const stone = stones[Math.floor(i / WORLD_DEFAULTS.travellerEvery) % stones.length];
      const near =
        stone && snapReachable(grid, reachable, stone.x + 3, stone.z, WORLD_DEFAULTS.snapM);
      if (near) return near;
    }
    return walker.route[walker.index] as RoutePoint;
  };

  /** Re-attach a walker to the route point nearest to `at` (after a jump or a respawn). */
  const reroute = (walker: Walker, at: RoutePoint): void => {
    let best = Number.POSITIVE_INFINITY;
    for (const route of routes) {
      route.forEach((point, index) => {
        const d = distance(point, at);
        if (d < best) {
          best = d;
          walker.route = route;
          walker.index = index;
        }
      });
    }
  };

  const advance = (walker: Walker): void => {
    const last = walker.route.length - 1;
    let next = walker.index + walker.direction;
    if (next < 0 || next > last) {
      walker.direction = walker.direction === 1 ? -1 : 1;
      next = walker.index + walker.direction;
    }
    walker.index = Math.max(0, Math.min(last, next));
  };

  /** The hop target towards `goal`: at most `hopM` along the straight line, snapped. */
  const hopTowards = (from: RoutePoint, goal: RoutePoint): RoutePoint | null => {
    const d = distance(from, goal);
    const t = d <= WORLD_DEFAULTS.hopM ? 1 : WORLD_DEFAULTS.hopM / d;
    const x = from.x + (goal.x - from.x) * t;
    const z = from.z + (goal.z - from.z) * t;
    return snapReachable(grid, reachable, x, z, WORLD_DEFAULTS.snapM);
  };

  const moveTo = (sim: Simulation, entity: EntityId, walker: Walker, target: RoutePoint): void => {
    walker.seq = (walker.seq + 1) >>> 0;
    const payload: MoveToPayload = { x: target.x, z: target.z, seq: walker.seq };
    sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: entity, payload });
    pending.set(entity, walker);
  };

  /** A traveller near a usable stone: walk to it, or travel when standing at it. */
  const tryTravel = (
    sim: Simulation,
    entity: EntityId,
    walker: Walker,
    at: RoutePoint,
  ): boolean => {
    const { cooldownMs, to } = travelStateOf(sim.world, entity, sim.clock.nowMs);
    if (cooldownMs > 0 || to !== null) return false;
    const knownIds = discoveriesOf(sim.world, sim.content, entity).waystones;
    if (knownIds.length < 2) return false;
    const near = stones
      .filter((s) => knownIds.includes(s.id))
      .map((s) => ({ s, d: distance(s, at) }))
      .filter(({ d }) => d <= WORLD_DEFAULTS.detourM)
      .sort((a, b) => a.d - b.d)[0];
    if (!near) return false;
    if (near.d > rules.waystone_use_radius_m - 1) {
      const spot = snapReachable(grid, reachable, near.s.x + 1.5, near.s.z, 3);
      if (!spot) return false;
      walker.stone = near.s;
      moveTo(sim, entity, walker, spot);
      return true;
    }
    const others = knownIds.filter((id) => id !== near.s.id);
    const target = others[rng.int(0, others.length - 1)] as string;
    const payload: TravelStartPayload = { to: target };
    sim.enqueue({ type: TRAVEL_COMMANDS.start, actor: entity, payload });
    pendingTravel.set(entity, walker);
    walker.stone = null;
    return true;
  };

  return {
    name: 'world',
    invariants: [...scenarioInvariants(content), ...createWorldInvariants(content, zoneId)],

    beforeTick(sim, tick) {
      if (tick === 1) {
        populate.enqueue(sim);
        walkers.forEach((walker, i) => {
          const start = startOf(walker, i);
          const payload: SpawnPayload = {
            characterId: walker.characterId,
            name: walker.characterId,
            classId,
            zoneId,
            position: { x: start.x, z: start.z, heading: 0 },
          };
          sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload });
        });
        return;
      }
      if (tick === 2) {
        for (const walker of walkers) {
          const entity = entityOf(sim, walker);
          if (entity === undefined) continue;
          const payload: SetRunPayload = { run: true };
          sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: entity, payload });
        }
      }
      if (tick % WORLD_DEFAULTS.sampleEvery === 0) {
        let alive = 0;
        let dormant = 0;
        for (const mob of sim.world.query(Mob)) {
          if (sim.world.has(mob, Dead)) continue;
          alive++;
          if (isDormant(sim.world, mob)) dormant++;
        }
        stats.mobsAlive = Math.max(stats.mobsAlive, alive);
        if (alive > 0) {
          dormantSum += dormant / alive;
          samples++;
        }
      }
      for (const walker of walkers) {
        const entity = entityOf(sim, walker);
        if (entity === undefined) continue;
        if (sim.world.has(entity, Dead)) {
          walker.walking = false;
          if (tick < walker.idleUntil) continue;
          const payload: RespawnPayload = {};
          sim.enqueue({ type: VITALS_COMMANDS.respawn, actor: entity, payload });
          walker.idleUntil = tick + WORLD_DEFAULTS.respawnTicks;
          continue;
        }
        if (sim.world.has(entity, TravelChannel) || pendingTravel.has(entity)) continue;
        if (walker.walking) {
          if (isMoving(sim.world, entity)) continue;
          walker.walking = false;
        }
        if (tick < walker.idleUntil || pending.has(entity)) continue;
        const at = sim.world.require(entity, Position);
        if (walker.traveller && tryTravel(sim, entity, walker, at)) continue;
        let goal = walker.route[walker.index] as RoutePoint;
        if (distance(at, goal) <= WORLD_DEFAULTS.arriveM) {
          advance(walker);
          goal = walker.route[walker.index] as RoutePoint;
        }
        const target = hopTowards(at, goal);
        if (!target) {
          moves.noTarget++;
          advance(walker);
          walker.idleUntil = tick + WORLD_DEFAULTS.retryTicks;
          continue;
        }
        moveTo(sim, entity, walker, target);
      }
    },

    afterTick(sim, report) {
      populate.observe(report);
      for (const { command, result } of report.commands) {
        if (command.type === PRESENCE_COMMANDS.spawn) {
          const { characterId } = command.payload as SpawnPayload;
          if (!byCharacter.has(characterId)) continue;
          if (result.ok) spawned++;
          else spawnFailures[result.reason] = (spawnFailures[result.reason] ?? 0) + 1;
          continue;
        }
        if (command.type === LOCOMOTION_COMMANDS.setRun) {
          if (result.ok) running++;
          continue;
        }
        if (command.type === TRAVEL_COMMANDS.start && command.actor !== null) {
          const walker = pendingTravel.get(command.actor);
          if (!walker) continue;
          pendingTravel.delete(command.actor);
          stats.travels.issued++;
          if (result.ok) stats.travels.accepted++;
          else {
            stats.travels.rejected[result.reason] =
              (stats.travels.rejected[result.reason] ?? 0) + 1;
            walker.idleUntil = report.tick + WORLD_DEFAULTS.retryTicks;
          }
          continue;
        }
        if (command.type !== MOVEMENT_COMMANDS.moveTo || command.actor === null) continue;
        const walker = pending.get(command.actor);
        if (!walker) continue;
        pending.delete(command.actor);
        moves.issued++;
        if (result.ok) {
          moves.accepted++;
          walker.walking = true;
          walker.failures = 0;
        } else {
          moves.rejected[result.reason] = (moves.rejected[result.reason] ?? 0) + 1;
          walker.failures++;
          walker.stone = null;
          if (walker.failures >= 2) {
            advance(walker);
            walker.failures = 0;
          }
          walker.idleUntil = report.tick + WORLD_DEFAULTS.retryTicks;
        }
      }
      for (const event of report.events) {
        switch (event.type) {
          case 'discovery.found':
            // Nobody looks for what the ebb left (P1).
            if (event.payload.kind !== 'find') stats.discoveries[event.payload.kind]++;
            break;
          case 'travel.ended': {
            const { reason, entity } = event.payload;
            stats.ended[reason] = (stats.ended[reason] ?? 0) + 1;
            const walker = byEntity.get(entity);
            if (walker && reason === 'arrived') {
              const at = sim.world.get(entity, Position);
              if (at) reroute(walker, at);
            }
            break;
          }
          case 'travel.respawn_point':
            stats.respawnPoints[event.payload.pointId] =
              (stats.respawnPoints[event.payload.pointId] ?? 0) + 1;
            break;
          case 'vitals.respawned': {
            stats.respawns++;
            const walker = byEntity.get(event.payload.entity);
            const at = sim.world.get(event.payload.entity, Position);
            if (walker && at) reroute(walker, at);
            break;
          }
          default:
            break;
        }
      }
    },

    summary: () => {
      stats.dormantShare = samples === 0 ? 0 : dormantSum / samples;
      const summary: ScenarioSummary = {
        scenario: 'world',
        zoneId,
        walkers: count,
        spawned,
        spawnFailures: { ...spawnFailures },
        running,
        moves: { ...moves, rejected: { ...moves.rejected } },
        world: {
          ...stats,
          discoveries: { ...stats.discoveries },
          travels: { ...stats.travels, rejected: { ...stats.travels.rejected } },
          ended: { ...stats.ended },
          respawnPoints: { ...stats.respawnPoints },
        },
      };
      if (populate.outcome !== undefined) summary.populate = populate.outcome;
      return summary;
    },
  };
}

const sortedEntries = (record: Readonly<Record<string, number>>): string =>
  Object.entries(record)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, n]) => `${key} ${n}`)
    .join(', ');

/** One line of world statistics for the CLI. */
export function formatWorldStats(stats: WorldStats): string {
  const rejected = sortedEntries(stats.travels.rejected);
  return (
    `${stats.routes} routes, ${stats.travellers} travellers; discoveries waystone ` +
    `${stats.discoveries.waystone}, landmark ${stats.discoveries.landmark}; travels ` +
    `${stats.travels.issued}: accepted ${stats.travels.accepted}` +
    (rejected.length > 0 ? ` (rejected ${rejected})` : '') +
    `; ended (${sortedEntries(stats.ended) || 'none'}); respawns ${stats.respawns}` +
    ` (points: ${sortedEntries(stats.respawnPoints) || 'none'}); mobs alive ${stats.mobsAlive},` +
    ` dormant ${(stats.dormantShare * 100).toFixed(1)} %`
  );
}
