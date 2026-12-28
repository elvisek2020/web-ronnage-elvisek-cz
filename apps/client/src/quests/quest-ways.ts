/**
 * R2.4 (docs/modules/client-portals.md): a goal no feet can reach. Whoever stands on the other side of an arch is led to the arch, not
 * to the middle of a rock: tracker, window, compass and maps ask here. Pure.
 *
 * What lies behind an arch is the area its arrival stands in, when the arch itself stands outside of it (`hlaska_top`; that the area is
 * exactly the ground nobody walks to, map-gen `watch-top.test.ts` holds). An arch that leads back into the open land has no such area.
 *
 * P1: a boat is a portal too, but both its towns are walked to. They count as such ground only between each other, where the boat is the way.
 */
import type { WorldGuideArea, WorldGuidePortal, WorldGuideZone } from '@ronnage/content-schema';
import { areaAt } from '@ronnage/shared';
import type { GroundPoint } from '../npc/contracts';

type Ways = Pick<WorldGuideZone, 'areas' | 'portals'>;

const inRect = (rect: WorldGuideArea['rect'], { x, z }: GroundPoint): boolean =>
  x >= rect.x && x < rect.x + rect.width && z >= rect.z && z < rect.z + rect.depth;
const holds = ({ rect }: WorldGuideArea, at: GroundPoint): boolean => inRect(rect, at);

/** The ground behind an arch this point lies in, null = feet get there. */
export function behindArch({ areas, portals = [] }: Ways, at: GroundPoint): WorldGuideArea | null {
  for (const { x, z, arrive } of portals) {
    const area = areaAt(areas, arrive.x, arrive.z);
    if (area && !holds(area, { x, z }) && holds(area, at)) return area;
  }
  return null;
}

/**
 * On which side of the arches somebody stands: '' = the open land, null = not known (yet). The atlas is made before the character has a
 * place, so „not known“ must never look like the open land.
 */
export const sideOf = (ways: Ways, at: GroundPoint | null): string | null =>
  at && (behindArch(ways, at)?.id ?? '');

/** Without the boats: what is left lies behind a real arch. */
const onFoot = ({ areas, portals = [] }: Ways): Ways => ({
  areas,
  portals: portals.filter(({ boat }) => !boat),
});

/** The arch or boat to go through from `from` to `goal`, null = none is needed (or none leads there). */
export function archToward(
  ways: Ways,
  from: GroundPoint,
  goal: GroundPoint,
): WorldGuidePortal | null {
  return portalBetween(ways, from, goal) ?? portalBetween(onFoot(ways), from, goal);
}

/**
 * H1: the point where the way up to a goal on a rock begins (`ZoneArea.way_in`), null = one walks straight there. Whoever has passed it
 * or comes from the open side is led to the goal itself.
 */
export function wayInto(
  { areas }: Pick<Ways, 'areas'>,
  from: GroundPoint,
  goal: GroundPoint,
): GroundPoint | null {
  for (const area of areas) {
    const { wayIn } = area;
    if (!wayIn || !holds(area, goal) || holds(area, from)) continue;
    return inRect(wayIn.from, from) ? { x: wayIn.x, z: wayIn.z } : null;
  }
  return null;
}

/**
 * Where the atlas marks a goal instead of the goal itself, null = at the goal. Only what lies behind an arch or over the water moves: from the top
 * of the watch the open land, and with it the towns of the boat, keeps all its marks.
 */
export function atlasArch(
  ways: Ways,
  from: GroundPoint | null,
  goal: GroundPoint,
): WorldGuidePortal | null {
  if (!from) return null;
  const dry = onFoot(ways);
  const isLeftBelow = behindArch(dry, from) !== null && behindArch(dry, goal) === null;
  return isLeftBelow || !behindArch(ways, goal) ? null : archToward(ways, from, goal);
}

/**
 * D1: the arch behind which somebody else stands, seen from `from`; null = he is where feet get to. A friend on the top of the watch stands at its arch on every
 * map; the towns of the boat are both walked to, so there he stays where he is.
 */
export const archBehindWhich = (
  ways: Ways,
  from: GroundPoint,
  at: GroundPoint,
): WorldGuidePortal | null => {
  const dry = onFoot(ways);
  return behindArch(dry, at) ? portalBetween(dry, from, at) : null;
};

/** The one portal that joins both sides. */
function portalBetween(ways: Ways, from: GroundPoint, goal: GroundPoint): WorldGuidePortal | null {
  const { portals = [] } = ways;
  if (portals.length === 0) return null;
  const here = behindArch(ways, from);
  const there = behindArch(ways, goal);
  if (here === there) return null;
  return (
    portals.find(
      (portal) => behindArch(ways, portal) === here && behindArch(ways, portal.arrive) === there,
    ) ?? null
  );
}
