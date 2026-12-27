/** T2 (docs/milestones/T2.md §8): what somebody of level 20 to 23 wears in the fights of the shoals, by name; shop tiers of old by theirs. */
import type { ClassId, ContentBundle, Item } from '@ronnage/content-schema';
import { GEAR_TIERS, tierSet, wearable } from './economy';

/** `keeper`: the set of the last keeper with both pieces of the ninth voice; `sea`: the same clothes with the pair of the sea watch. */
export const WEARS = ['lakeside', 'highland', 'beacon', 'shoal', 'keeper', 'sea', 'none'] as const;
export type Wear = (typeof WEARS)[number];

export function wearOf(content: ContentBundle, classId: ClassId, wear: Wear): Item[] {
  const family = (start: string) =>
    Object.values(content.items).filter(
      (item) => item.id.startsWith(`item.${start}_`) && wearable(item, classId),
    );
  if (wear === 'none') return [];
  if (wear === 'keeper') return [...family('ninth_voice'), ...family('keeper')];
  if (wear === 'sea') return [...family('sea_watch'), ...family('keeper')];
  return tierSet(
    content,
    GEAR_TIERS.find(({ name }) => name === wear)!,
    classId,
  );
}
