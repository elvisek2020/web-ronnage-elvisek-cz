/**
 * M5.1 (docs/milestones/M5.1.md §8.1): texts of an `event_reward` for the reward toast and the
 * Deník line. Pure; numbers come from the server message, names from the item catalog (unknown
 * ids show as the raw id, like the loot toasts). The inventory itself changes through the usual
 * `inventory_delta` (reason `event_reward`), whose generic loot toast the client suppresses.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import type { EventRewardMessage } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import { catalogItem, currencyAmountText, itemDisplayName } from '../inventory/item-catalog';
import { EVENT_CHAIN_KEYS, EVENT_UI_KEYS } from '../ui/event-banner-model';

/** Translated pieces of a reward. */
export interface EventRewardText {
  /** `reward_title`. */
  title: string;
  /** The event's name (translated `nameKey`). */
  name: string;
  /** XP + SP, money, items (each a translated piece, in this order). */
  parts: string[];
  /** M4.15: money and items again, with the icon the reward card shows before them. */
  icons: { text: string; itemId: string; icon: string }[];
  /** `reward_items_forfeited` when the rolled item did not fit into the bag, else null. */
  forfeited: string | null;
  /** `reward_xp_forfeited` when the character came back too late for the XP/SP, else null. */
  xpForfeited: string | null;
}

export function eventRewardText(
  reward: EventRewardMessage,
  catalog: ItemCatalog | null,
  t: Translate,
  /** R2.3: of a step of a chain; a lost one pays a part of it („Odměna za pomoc“). */
  ofChain = false,
): EventRewardText {
  const parts: string[] = [];
  if (reward.xp > 0 || reward.sp > 0) {
    parts.push(t(EVENT_UI_KEYS.rewardXp, { xp: reward.xp, sp: reward.sp }));
  }
  const icons: EventRewardText['icons'] = [];
  const addIcon = (text: string, itemId: string, icon = 'junk') => {
    parts.push(text);
    icons.push({ text, itemId, icon });
  };
  if (reward.currency > 0) {
    addIcon(
      currencyAmountText(catalog, reward.currency, t),
      catalog?.currency.id ?? 'currency.gold',
    );
  }
  for (const item of reward.items) {
    const name = itemDisplayName(catalog, item.itemId, t);
    addIcon(
      item.qty > 1 ? t(EVENT_UI_KEYS.rewardItemQty, { item: name, qty: item.qty }) : name,
      item.itemId,
      catalog ? catalogItem(catalog, item.itemId)?.icon : undefined,
    );
  }
  const chainKey = reward.partial ? EVENT_CHAIN_KEYS.rewardPartial : EVENT_CHAIN_KEYS.reward;
  const titleKey = ofChain ? chainKey : EVENT_UI_KEYS.rewardTitle;
  return {
    title: t(titleKey),
    name: t(reward.nameKey),
    parts,
    icons,
    forfeited: reward.itemsForfeited === true ? t(EVENT_UI_KEYS.rewardItemsForfeited) : null,
    xpForfeited: reward.xpForfeited === true ? t(EVENT_UI_KEYS.rewardXpForfeited) : null,
  };
}
