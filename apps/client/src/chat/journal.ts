/**
 * M4.7 Deník (docs/milestones/M4.7.md §10.5): local log lines of the own character's progress
 * from the owner messages `xp_gain`, `level_up`, `died` and the own `dead` flag going back to
 * false (respawn). Pure; the controller adds the entries to the chat model's Deník tab. Session
 * only (nothing is stored), at most `JOURNAL_CAP` entries.
 * M5 (docs/milestones/M5.md §10.4): „Získáno: …“ lines from `inventory_delta.gained` (loot, GM
 * grant) plus „Použito: …“ / „Zničeno: …“ for consumed and destroyed items
 * (`journalOfInventoryDelta`, fed by the inventory controller, which knows the places before).
 * M5.1 (docs/milestones/M5.1.md §3.5, §8.1): the reward of an invasion (`journalOfEventReward`)
 * and the success / failure / XP boost announcements (`journalOfEventSystem`); the `name` param of
 * the `notice.event.*` system messages is an i18n key the client translates first
 * (`eventSystemParams`).
 * M6: a trade (`shop_*` deltas) is one line „Nákup: …“ / „Prodej: …“ (`journalOfTrade`).
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import {
  EVENT_SYSTEM_KEYS,
  EVENT_SYSTEM_KEY_PARAMS,
  type DiedMessage,
  type EventRewardMessage,
  type InventoryDeltaMessage,
  type LevelUpMessage,
  type XpGainMessage,
} from '@ronnage/protocol';
import { eventRewardText } from '../events/event-reward';
import type { MessageParams, Translate } from '../i18n/translator';
import { currencyAmountText, itemDisplayName } from '../inventory/item-catalog';
import { EVENT_CHAIN_KEYS, EVENT_UI_KEYS } from '../ui/event-banner-model';

/** Deník lines kept per world visit. */
export const JOURNAL_CAP = 200;
/** So many things of one trade are named, the rest is a number. */
const JOURNAL_TRADE_ITEMS = 6;

export interface JournalEntry {
  i18nKey: string;
  params?: MessageParams;
}

/** `+N zkušeností` (and SP); null for a kill that gave nothing. */
export function journalOfXpGain(message: XpGainMessage): JournalEntry | null {
  if (message.xp <= 0 && message.sp <= 0) return null;
  return message.sp > 0
    ? { i18nKey: 'ui.chat.journal_xp_sp', params: { xp: message.xp, sp: message.sp } }
    : { i18nKey: 'ui.chat.journal_xp', params: { xp: message.xp } };
}

export function journalOfLevelUp(message: LevelUpMessage): JournalEntry {
  return { i18nKey: 'ui.chat.journal_level_up', params: { level: message.level } };
}

/** Death with the killer's name: a mob's `killerNameKey` (translated) or a player's name. */
export function journalOfDeath(message: DiedMessage, t: Translate): JournalEntry {
  const { hazard, killerName, killerNameKey } = message;
  // M4.18: nobody attacked, the ground did it.
  if (hazard) return { i18nKey: `hazard.${hazard}.journal` };
  const killer = killerNameKey ? t(killerNameKey) : killerName;
  return killer
    ? { i18nKey: 'ui.chat.journal_died', params: { killer } }
    : { i18nKey: 'ui.chat.journal_died_unknown' };
}

/** Watches the own `dead` flag; a change from dead to alive is a respawn. Also which death is in the Deník already. */
export class RespawnTracker {
  private dead: boolean | null = null;
  private told = false;

  /**
   * `died` arrived: is it another death? The server says the same one again after every reconnection and takeover
   * (`ZoneRoom.resendDied`), so it counts until the state shows a respawn, or a living character in another room.
   */
  isNewDeath(): boolean {
    const fresh = !this.told;
    this.told = true;
    return fresh;
  }

  /** Returns the respawn entry when the character came back to life. */
  update(dead: boolean): JournalEntry | null {
    const wasDead = this.dead;
    this.dead = dead;
    // An alive flag after an alive one is a state older than the message.
    if (!dead && wasDead !== false) this.told = false;
    return wasDead === true && !dead ? { i18nKey: 'ui.chat.journal_respawned' } : null;
  }

  /** A new room: the first flag is not a change. */
  reset(): void {
    this.dead = null;
  }
}

/** The places of the inventory before a delta (slot -> item id and quantity). */
export type InventoryPlaces = ReadonlyMap<string, { itemId: string; qty: number }>;

/**
 * M5: Deník lines of one applied inventory change: one „Získáno“ line per gained entry (money as
 * its amount text), and for `use` / `destroy` one line per item whose place shrank or emptied.
 */
export function journalOfInventoryDelta(
  delta: InventoryDeltaMessage,
  before: InventoryPlaces,
  catalog: ItemCatalog | null,
  t: Translate,
): JournalEntry[] {
  const entries: JournalEntry[] = [];
  for (const gained of delta.gained ?? []) {
    if (catalog && gained.itemId === catalog.currency.id) {
      entries.push({
        i18nKey: 'ui.loot.journal_currency',
        params: { amount: currencyAmountText(catalog, gained.qty, t) },
      });
      continue;
    }
    const item = itemDisplayName(catalog, gained.itemId, t);
    entries.push(
      gained.qty > 1
        ? { i18nKey: 'ui.loot.journal_item_qty', params: { item, qty: gained.qty } }
        : { i18nKey: 'ui.loot.journal_item', params: { item } },
    );
  }
  if (delta.reason === 'use' || delta.reason === 'destroy') {
    const key = delta.reason === 'use' ? 'ui.loot.journal_used' : 'ui.loot.journal_destroyed';
    for (const itemId of shrunkItems(delta, before)) {
      entries.push({ i18nKey: key, params: { item: itemDisplayName(catalog, itemId, t) } });
    }
  }
  return entries;
}

/** M6: the reasons of a trade; they have their own words instead of „Získáno: …“. */
const TRADE_REASONS: ReadonlySet<string> = new Set(['shop_buy', 'shop_sell', 'shop_buyback']);

export function isTradeDelta(delta: Pick<InventoryDeltaMessage, 'reason'>): boolean {
  return TRADE_REASONS.has(delta.reason);
}

/**
 * M6: the one Deník line of a committed trade, „Nákup: 2× Léčivý odvar za 80 zlaťáků“. Things and
 * price come from the change itself (`goldBefore` = the purse before the delta).
 */
export function journalOfTrade(
  delta: InventoryDeltaMessage,
  before: InventoryPlaces,
  goldBefore: number,
  catalog: ItemCatalog | null,
  t: Translate,
): JournalEntry | null {
  const sale = delta.reason === 'shop_sell';
  const pieces = new Map<string, number>();
  const add = (itemId: string, qty: number) => pieces.set(itemId, (pieces.get(itemId) ?? 0) + qty);
  if (sale) {
    for (const slot of delta.removed) {
      const old = before.get(slot);
      if (old) add(old.itemId, old.qty);
    }
    for (const item of delta.upserted) {
      const old = before.get(item.slot);
      if (old && old.itemId === item.itemId && item.qty < old.qty)
        add(old.itemId, old.qty - item.qty);
    }
  } else for (const { itemId, qty } of delta.gained ?? []) add(itemId, qty);
  if (pieces.size === 0 || delta.currency === undefined) return null;
  const items = [...pieces].map(([itemId, qty]) => {
    const name = itemDisplayName(catalog, itemId, t);
    return qty > 1 ? t('ui.loot.label_qty', { name, qty }) : name;
  });
  // M4.18: a whole bag sold at once is still one line.
  const more = items.length - JOURNAL_TRADE_ITEMS;
  const named = more > 1 ? items.slice(0, JOURNAL_TRADE_ITEMS) : items;
  const words = named.join(', ');
  return {
    i18nKey: sale ? 'ui.shop.journal_sell' : 'ui.shop.journal_buy',
    params: {
      items: more > 1 ? `${words} ${t('ui.sale.more', { count: more })}` : words,
      amount: currencyAmountText(catalog, Math.abs(delta.currency - goldBefore), t),
    },
  };
}

/** Item ids whose place was emptied or holds fewer pieces of the same item after the delta. */
function shrunkItems(delta: InventoryDeltaMessage, before: InventoryPlaces): string[] {
  const result: string[] = [];
  for (const slot of delta.removed) {
    const old = before.get(slot);
    if (old) result.push(old.itemId);
  }
  for (const item of delta.upserted) {
    const old = before.get(item.slot);
    if (old && old.itemId === item.itemId && item.qty < old.qty) result.push(old.itemId);
  }
  return result;
}

// --- M5.1 events lite ---------------------------------------------------------------------------

/** A dotted i18n key (`event.ashen_raid.name`); anything else is never looked up. */
const I18N_KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/u;
const EVENT_SYSTEM_KEY_SET: ReadonlySet<string> = new Set(Object.values(EVENT_SYSTEM_KEYS));
/** Announcements that also go to the Deník (the outcome and the XP boost switching). */
const EVENT_JOURNAL_KEYS: ReadonlySet<string> = new Set([
  EVENT_SYSTEM_KEYS.success,
  EVENT_SYSTEM_KEYS.failure,
  EVENT_SYSTEM_KEYS.xpBoostOn,
  EVENT_SYSTEM_KEYS.xpBoostOff,
]);

/** True for the `notice.event.*` keys of M5.1. */
export function isEventSystemKey(i18nKey: string): boolean {
  return EVENT_SYSTEM_KEY_SET.has(i18nKey);
}

/**
 * Params of a `notice.event.*` system message with every param of `EVENT_SYSTEM_KEY_PARAMS`
 * (`name`) translated (it is the event's `name_key`, never free text). Other keys and other params
 * stay as they are; a value that is not an i18n key is kept verbatim.
 */
export function eventSystemParams(
  i18nKey: string,
  params: MessageParams | undefined,
  t: Translate,
): MessageParams | undefined {
  if (!params || !isEventSystemKey(i18nKey)) return params;
  const out: MessageParams = { ...params };
  for (const name of EVENT_SYSTEM_KEY_PARAMS) {
    const value = out[name];
    if (typeof value === 'string' && I18N_KEY.test(value)) out[name] = t(value);
  }
  return out;
}

/** The Deník copy of an event announcement (success, failure, XP boost on/off), else null. */
export function journalOfEventSystem(
  i18nKey: string,
  params: MessageParams | undefined,
): JournalEntry | null {
  if (!EVENT_JOURNAL_KEYS.has(i18nKey)) return null;
  return params ? { i18nKey, params } : { i18nKey };
}

/**
 * Deník lines of an invasion reward: `journal_reward {name, details}` (XP and SP, money, items)
 * and `reward_items_forfeited` when the rolled item did not fit into the bag, `reward_xp_forfeited`
 * when the XP/SP was lost (the character came back after `hold_s`).
 */
export function journalOfEventReward(
  reward: EventRewardMessage,
  catalog: ItemCatalog | null,
  t: Translate,
): JournalEntry[] {
  const text = eventRewardText(reward, catalog, t);
  const entries: JournalEntry[] = [
    {
      // R2.3: a lost step pays for the help.
      i18nKey: reward.partial ? EVENT_CHAIN_KEYS.journalPartial : EVENT_UI_KEYS.journalReward,
      params: { name: text.name, details: text.parts.join(', ') },
    },
  ];
  if (text.forfeited !== null) entries.push({ i18nKey: EVENT_UI_KEYS.rewardItemsForfeited });
  if (text.xpForfeited !== null) entries.push({ i18nKey: EVENT_UI_KEYS.rewardXpForfeited });
  return entries;
}
