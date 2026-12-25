/**
 * M6 (docs/milestones/M6.md §4.2, rules 3 and 4): where the people of a zone may stand. NPCs have no
 * collision, so the rules keep the ground around them free, keep them apart from waystones, spawn
 * points and each other, keep merchants in settlements, and make sure that every settlement and
 * every waystone has somebody. An unwalkable position itself is reported by `checkZoneAgainstMap`.
 */
import type { Mob, Zone, ZoneMap } from '@ronnage/content-schema';
import {
  cellIndexAt,
  decodeNav,
  floodFill,
  isWalkableAt,
  type ZoneMapProblem,
} from './zone-checks';

/** Free ground around a person: `min` of `points` points on a circle of `radius` m are walkable. */
export const NPC_FREE_RING = { radius_m: 1.5, points: 16, min: 12 } as const;
/** The landing ring of a waystone ends at 4 m (`balance.world.waystone_arrival_ring_m`). */
export const NPC_WAYSTONE_CLEARANCE_M = 4.5;
export const NPC_SPAWN_CLEARANCE_M = 3;
export const NPC_SPACING_M = 4;
/** A merchant stands inside a `town` area or this close to a waystone. */
export const NPC_MERCHANT_WAYSTONE_M = 10;
/** Outside settlements a person without a shop stays this far from every aggro range. */
export const NPC_AGGRO_CLEARANCE_M = 30;
/** Every `town` area and every waystone has a person within this distance ("in every village"). */
export const NPC_COVERAGE_M = 40;

interface Point {
  x: number;
  z: number;
}
interface Rect extends Point {
  width: number;
  depth: number;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

/** Distance from a point to a rectangle (0 inside). */
function rectDistance(rect: Rect, p: Point): number {
  return Math.hypot(
    Math.max(rect.x - p.x, 0, p.x - (rect.x + rect.width)),
    Math.max(rect.z - p.z, 0, p.z - (rect.z + rect.depth)),
  );
}

export interface NpcPlacesInput {
  zone: Zone;
  /** Undefined = a zone without a map (or a broken one): only the distance rules apply. */
  map: ZoneMap | undefined;
  /** True when the NPC has a shop. */
  sells: (npcId: string) => boolean;
  mobs: ReadonlyMap<string, { value: Mob }>;
}

/** Problems of the people of one zone (empty = consistent). */
export function checkNpcPlaces({ zone, map, sells, mobs }: NpcPlacesInput): ZoneMapProblem[] {
  const problems: ZoneMapProblem[] = [];
  const nav = map ? decodeNav(map) : undefined;
  const spawnIndex = nav ? cellIndexAt(nav, zone.spawn_point.x, zone.spawn_point.z) : -1;
  const reached =
    nav && spawnIndex >= 0 && nav.blocked[spawnIndex] === 0
      ? floodFill(nav, spawnIndex)
      : undefined;
  const waystones = zone.waystones ?? [];
  const towns = zone.areas.filter((area) => area.kind === 'town');
  const spawnPoints = [
    { label: 'the spawn point', at: zone.spawn_point },
    ...(zone.respawn_points ?? []).map((p) => ({ label: `respawn point "${p.id}"`, at: p.point })),
  ];

  // M6.5: whoever walks has to stand well at every stop, not only at the first one.
  const spots: Spot[] = zone.npcs.flatMap(({ npc, x, z, route }, i) =>
    route
      ? route.stops.map((stop, k) => ({
          id: npc,
          npc: `${npc} (stop "${stop.id}")`,
          x: stop.x,
          z: stop.z,
          path: ['npcs', i, 'route', 'stops', k],
        }))
      : [{ id: npc, npc, x, z, path: ['npcs', i] }],
  );
  spots.forEach((npc, i) => {
    const at = (message: string) => problems.push({ path: npc.path, message });
    const metres = (value: number) => `${value.toFixed(1)} m`;

    if (nav && npc.id !== npc.npc && !isWalkableAt(nav, npc.x, npc.z)) {
      at(`${npc.npc} is not on walkable ground`); // the others: `checkZoneAgainstMap`
    }
    if (nav && isWalkableAt(nav, npc.x, npc.z)) {
      const { radius_m: radius, points, min } = NPC_FREE_RING;
      let free = 0;
      for (let k = 0; k < points; k++) {
        const angle = (2 * Math.PI * k) / points;
        if (isWalkableAt(nav, npc.x + radius * Math.cos(angle), npc.z + radius * Math.sin(angle))) {
          free++;
        }
      }
      if (free < min) {
        at(
          `only ${free} of ${points} points ${radius} m around ${npc.npc} are walkable (min ${min})`,
        );
      }
      if (reached && reached[cellIndexAt(nav, npc.x, npc.z)] !== 1) {
        at(`${npc.npc} is not reachable from the spawn point`);
      }
    }
    for (const stone of waystones) {
      const d = distance(stone, npc);
      if (d < NPC_WAYSTONE_CLEARANCE_M) {
        at(
          `${npc.npc} is ${metres(d)} from waystone "${stone.id}" (min ${NPC_WAYSTONE_CLEARANCE_M} m)`,
        );
      }
    }
    for (const { label, at: point } of spawnPoints) {
      const d = distance(point, npc);
      if (d < NPC_SPAWN_CLEARANCE_M) {
        at(`${npc.npc} is ${metres(d)} from ${label} (min ${NPC_SPAWN_CLEARANCE_M} m)`);
      }
    }
    spots.slice(0, i).forEach((other) => {
      const d = distance(other, npc);
      if (other.id !== npc.id && d < NPC_SPACING_M) {
        at(`${npc.npc} is ${metres(d)} from ${other.npc} (min ${NPC_SPACING_M} m)`);
      }
    });

    const settled =
      towns.some((town) => rectDistance(town.rect, npc) === 0) ||
      waystones.some((stone) => distance(stone, npc) <= NPC_MERCHANT_WAYSTONE_M);
    if (settled) return;
    if (sells(npc.id)) {
      at(
        `${npc.npc} has a shop and must stand inside a town area or within ${NPC_MERCHANT_WAYSTONE_M} m of a waystone`,
      );
      return;
    }
    const threat = nearestThreat(zone, map, mobs, npc);
    if (threat && threat.gap < NPC_AGGRO_CLEARANCE_M) {
      at(
        `${npc.npc} is ${metres(Math.max(0, threat.gap))} from the aggro range of ${threat.mob} (min ${NPC_AGGRO_CLEARANCE_M} m outside a settlement)`,
      );
    }
  });

  // Somebody on the road is no help to whoever comes meanwhile.
  const standing = zone.npcs.filter(({ route }) => !route);
  zone.areas.forEach((area, i) => {
    if (area.kind !== 'town') return;
    if (standing.some((npc) => rectDistance(area.rect, npc) <= NPC_COVERAGE_M)) return;
    problems.push({
      path: ['areas', i, 'id'],
      message: `town "${area.id}" has no NPC within ${NPC_COVERAGE_M} m`,
    });
  });
  waystones.forEach((stone, i) => {
    if (standing.some((npc) => distance(stone, npc) <= NPC_COVERAGE_M)) return;
    problems.push({
      path: ['waystones', i],
      message: `waystone "${stone.id}" has no NPC within ${NPC_COVERAGE_M} m`,
    });
  });
  return problems;
}

/** One place somebody stands at. */
interface Spot extends Point {
  id: string;
  /** With the name of the stop. */
  npc: string;
  path: PropertyKey[];
}

/** The aggressive mob (also a rare one) whose spawn area plus aggro range comes closest to a point. */
export function nearestThreat(
  zone: Zone,
  map: ZoneMap | undefined,
  mobs: ReadonlyMap<string, { value: Mob }>,
  point: Point,
): { mob: string; gap: number } | undefined {
  let nearest: { mob: string; gap: number } | undefined;
  for (const spawn of zone.spawns) {
    let edge: number;
    if ('area' in spawn) {
      const area = map?.areas.find((candidate) => candidate.name === spawn.area);
      if (!area) continue;
      edge = rectDistance(area, point);
    } else {
      edge = Math.max(0, distance(spawn.center, point) - spawn.radius);
    }
    const { rare } = spawn;
    const homes: [string, number][] = [[spawn.mob, edge]];
    if (rare?.lair) {
      const { center, radius } = rare.lair;
      homes.push([rare.mob, Math.max(0, distance(center, point) - radius)]);
    } else if (rare) homes.push([rare.mob, edge]);
    for (const [id, home] of homes) {
      const ai = mobs.get(id)?.value.ai;
      if (ai?.type !== 'aggressive') continue;
      const gap = home - ai.aggro_range;
      if (!nearest || gap < nearest.gap) nearest = { mob: id, gap };
    }
  }
  return nearest;
}
