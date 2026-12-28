/**
 * H1 (docs/modules/bots.md): a landmark with floors of its own (`map.floors`) is a castle: narrow walls and rooms, and it belongs to the players. No name of
 * a castle stands here, the next one is left alone as well.
 */
import type { ContentBundle, Zone, ZoneArea } from '@ronnage/content-schema';

interface Point {
  readonly x: number;
  readonly z: number;
}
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

export const isInCastle = (castles: readonly ZoneArea[], { x, z }: Point): boolean =>
  castles.some(
    ({ rect }) =>
      x >= rect.x && x <= rect.x + rect.width && z >= rect.z && z <= rect.z + rect.depth,
  );

/** The content without the quests that begin, end or lead there: a bot would stand before a person it never talks to, or gather spoons in the rooms. */
export function withoutCastles(content: ContentBundle): ContentBundle {
  const { quests } = content;
  if (!quests) return content;
  const people = new Set<string>();
  const places = new Set<string>();
  const things = new Set<string>();
  for (const zone of Object.values(content.zones)) {
    const castles = castlesOf(content, zone);
    if (castles.length === 0) continue;
    for (const { id } of castles) places.add(id);
    for (const npc of zone.npcs) if (isInCastle(castles, npc)) people.add(npc.npc);
    for (const { id, points } of quests.objects)
      if (points.some((at) => isInCastle(castles, at))) things.add(id);
  }
  if (places.size === 0) return content;
  return {
    ...content,
    quests: {
      ...quests,
      quests: quests.quests.filter(
        ({ giver, stages, turn_in }) =>
          !people.has(giver) &&
          !people.has(turn_in ?? giver) &&
          !stages.some(({ objectives }) =>
            objectives.some(
              (goal) =>
                (goal.kind === 'talk' && people.has(goal.npc)) ||
                (goal.kind === 'visit' && places.has(goal.area)) ||
                (goal.kind === 'use' && things.has(goal.object)),
            ),
          ),
      ),
    },
  };
}
