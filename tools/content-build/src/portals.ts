/**
 * R2.4 (docs/milestones/R2.md, part "R2.4"): `zone.portals`. The quest that opens one exists, an arch of the map stands there, it can be
 * reached and it leads to free ground. **Nobody gets stuck:** where feet alone cannot leave, a portal without `requires`
 * leads back to the land of the spawn point.
 */
import type { Portal, Zone, ZoneMap } from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';
import {
  cellIndexAt,
  decodeNav,
  floodFill,
  isNear,
  isWalkableAt,
  reachedInZone,
  type DecodedNav,
} from './maps/zone-checks';

/** An arch stands this near to `at` (m), as a waystone does. */
const ARCH_TOLERANCE_M = 1;
/** P1: with `look: boat` one stands on the pier and the boat lies beside it, this near (m). */
const BOAT_TOLERANCE_M = 8;

export interface PortalCheckInput {
  zones: ReadonlyMap<string, Loaded<Zone>>;
  maps: ReadonlyMap<string, ZoneMap>;
  /** Ids of the quests, undefined when a file of them is broken. */
  quests: ReadonlySet<string> | undefined;
}

/** Can somebody who walks on the `reached` cells stand near enough to use it? */
const usableFrom = (nav: DecodedNav, reached: Uint8Array, { at, use_radius_m }: Portal) =>
  isNear(at, use_radius_m, ({ x, z }) => reached[cellIndexAt(nav, x, z)] === 1);

export function checkPortals({ zones, maps, quests }: PortalCheckInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  for (const { value: zone, source } of zones.values()) {
    const { portals = [], spawn_point: spawn } = zone;
    const at = (i: number, path: PropertyKey[], message: string) =>
      issues.push(issueAt(source, ['portals', i, ...path], message));
    portals.forEach(({ requires }, i) => {
      if (requires && quests && !quests.has(requires.quest))
        at(i, ['requires', 'quest'], `unknown quest reference "${requires.quest}"`);
    });

    const map = zone.map === undefined ? undefined : maps.get(zone.map);
    if (!map || map.width_m !== zone.size.width || map.depth_m !== zone.size.depth) continue;
    const nav = decodeNav(map);
    const reached = reachedInZone(nav, zone);
    const home = floodFill(nav, cellIndexAt(nav, spawn.x, spawn.z));
    const isHome = (point: { x: number; z: number }) => home[cellIndexAt(nav, point.x, point.z)];
    portals.forEach((portal, i) => {
      const { id, at: place, arrive } = portal;
      const [wanted, tolerance] =
        portal.look === 'boat' ? ['boat', BOAT_TOLERANCE_M] : ['ruin_arch', ARCH_TOLERANCE_M];
      const stands = map.props.some(
        ({ model, x, z }) => model === wanted && Math.hypot(x - place.x, z - place.z) <= tolerance,
      );
      if (!stands) at(i, ['at'], `no "${wanted}" within ${tolerance} m of "${id}" in ${map.id}`);
      if (!usableFrom(nav, reached, portal)) at(i, ['at'], `nobody can come near "${id}"`);
      if (!isWalkableAt(nav, arrive.x, arrive.z)) {
        at(i, ['arrive'], `"${id}" ends on closed ground`);
        return;
      }
      if (isHome(arrive)) return;
      const island = floodFill(nav, cellIndexAt(nav, arrive.x, arrive.z));
      const isWayBack = (other: Portal) =>
        !other.requires && isHome(other.arrive) && usableFrom(nav, island, other);
      if (!portals.some(isWayBack))
        at(i, ['arrive'], `no portal without "requires" leads back from where "${id}" ends`);
    });
  }
  return issues;
}
