/** M6.5: a cap for the head, the one piece of clothing of the server tests. */
import type { ContentBundle } from '@ronnage/content-schema';
import { INV_ITEM_TEMPLATES, INV_ITEMS } from './support-room';

type ItemIds = ContentBundle['classes'][string]['starting_items'];

export const CAP = 'item.test_cap';

/** `content` whose classes begin with a club in the hand, a cap on the head and `more`. */
export function withCap(content: ContentBundle, more: ItemIds = []): ContentBundle {
  const { [INV_ITEMS.buckler]: buckler } = INV_ITEM_TEMPLATES;
  const cap = { ...buckler!, id: CAP, name_key: `${CAP}.name`, slot: 'head' } as const;
  const starting: ItemIds = [INV_ITEMS.club, CAP, ...more];
  return {
    ...content,
    items: { ...content.items, ...INV_ITEM_TEMPLATES, [CAP]: cap },
    classes: Object.fromEntries(
      Object.entries(content.classes).map(([id, cls]) => [
        id,
        { ...cls, starting_items: starting },
      ]),
    ),
  };
}
