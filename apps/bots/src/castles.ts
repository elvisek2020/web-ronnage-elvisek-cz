/** H1 (docs/modules/bots.md): castles belong to the players (`castlesOf` of @ronnage/content-schema says which landmarks are castles). */
import { castlesOf, isInCastle, type ContentBundle } from '@ronnage/content-schema';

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
