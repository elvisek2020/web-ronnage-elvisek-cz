/**
 * M6.5 (ADR 0085, docs/modules/bots.md): nobody of the bots talks to people who walk: a talk stops them on the road, and
 * the road belongs to players. A quest that needs one of them would never end, so the bots take none.
 */
import type { ContentBundle } from '@ronnage/content-schema';

/** The content without the quests that begin with, end at or lead to somebody who walks. */
export function withoutWalkers(content: ContentBundle): ContentBundle {
  const { quests } = content;
  const walkers = new Set<string>(
    Object.values(content.zones).flatMap(({ npcs }) =>
      npcs.flatMap(({ npc, route }) => (route ? [npc] : [])),
    ),
  );
  if (!quests || walkers.size === 0) return content;
  return {
    ...content,
    quests: {
      ...quests,
      quests: quests.quests.filter(({ giver, turn_in, stages }) => {
        const talks = stages.flatMap(({ objectives }) =>
          objectives.flatMap((objective) => (objective.kind === 'talk' ? [objective.npc] : [])),
        );
        return ![giver, turn_in ?? giver, ...talks].some((npc) => walkers.has(npc));
      }),
    },
  };
}
