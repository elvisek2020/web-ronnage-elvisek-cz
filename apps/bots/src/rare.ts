/**
 * M4.19 after the merge with M4.18 (docs/modules/bots.md): rare creatures belong to people. A bot never attacks one, so
 * it must not take a quest that asks for one either: its kills would call the creature and nobody would finish it.
 */
import { type ContentBundle, rareHuntsOf } from '@ronnage/content-schema';

/** The content as the bots read it: the server offers these quests, they never ask for them. */
export function withoutRareHunts(content: ContentBundle): ContentBundle {
  const { quests } = content;
  if (!quests) return content;
  const hunts = rareHuntsOf(quests, content.zones);
  return {
    ...content,
    quests: { ...quests, quests: quests.quests.filter(({ id }) => hunts[id] === undefined) },
  };
}
