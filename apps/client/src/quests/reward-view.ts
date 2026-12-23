/** M6.1: what a character gets for a quest, as the windows show it. Pure. */
import type { ItemCatalog, QuestRewards } from '@ronnage/content-schema';
import { rewardChoice } from '@ronnage/shared';

export interface RewardView {
  xp: number;
  gold: number;
  /** Comes in any case, also the only piece of `choice` the class can wear. */
  items: { itemId: string; qty: number }[];
  /** Two or more pieces to pick one from, else empty. */
  choice: string[];
}

export function rewardViewOf(
  rewards: QuestRewards,
  classId: string,
  items: Pick<ItemCatalog, 'items'> | null,
): RewardView {
  const choice = rewardChoice(rewards, classId, items?.items ?? {});
  const [only] = choice;
  return {
    xp: rewards.xp,
    gold: rewards.currency,
    items: [
      ...(rewards.items ?? []).map(({ item, qty }) => ({ itemId: item, qty })),
      ...(choice.length === 1 && only !== undefined ? [{ itemId: only, qty: 1 }] : []),
    ],
    choice: choice.length > 1 ? choice : [],
  };
}
