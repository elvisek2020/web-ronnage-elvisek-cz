/**
 * H1 (docs/modules/bots.md): a landmark with floors of its own (`map.floors`) is a castle: narrow walls and rooms, and it belongs to the players. No name of
 * a castle stands here, the next one is left alone as well. The bots (`apps/bots`) and the server, which puts them somewhere, ask the same.
 */
import type { ContentBundle } from './bundle';
import type { Zone, ZoneArea } from './schemas';

type Rect = ZoneArea['rect'];

const meet = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.z < b.z + b.depth && b.z < a.z + a.depth;

/** The castles of a zone. */
export function castlesOf({ maps }: Pick<ContentBundle, 'maps'>, zone: Zone): ZoneArea[] {
  const floors = (zone.map === undefined ? undefined : maps[zone.map])?.floors ?? [];
  return zone.areas.filter(
    ({ kind, rect }) => kind === 'landmark' && floors.some((floor) => meet(rect, floor)),
  );
}

export const isInCastle = (
  castles: readonly ZoneArea[],
  { x, z }: { readonly x: number; readonly z: number },
): boolean =>
  castles.some(
    ({ rect }) =>
      x >= rect.x && x <= rect.x + rect.width && z >= rect.z && z <= rect.z + rect.depth,
  );
