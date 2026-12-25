/**
 * M5 (docs/milestones/M5.md §9, §10, docs/modules/client-inventory.md): the glue of the inventory
 * and loot client, one per world visit. No game rules: it applies the server's messages to the
 * models, forwards intents and drives the toasts, Deník lines and the pickup sound.
 *
 * - `inventory` / `inventory_delta` → `InventoryModel` (revision gap → kept out and recorded in the
 *   diagnostics buffer); an applied delta with `gained` → loot toast + Deník „Získáno: …“ and the
 *   pickup sound; `use` / `destroy` → Deník „Použito / Zničeno: …“.
 * - M6: a trade (`shop_*` deltas) makes no toast and one Deník line („Nákup: … za …“); while the
 *   trade window waits for `item_equip` it shows the refusal itself (`onRejected`).
 * - `inventory_rejected` / `loot_rejected` → the HUD notice with the protocol i18n key.
 * - `state.loot` additions/changes/removals → `LootModel` and the ground render (`LootRenderSink`).
 * - M4.14 (ADR 0047): the items are shown by the character window (`ui/character-window`), which
 *   reads `model` and sends through `net`; `confirmDestroy(entry)` opens the confirmation.
 * - `pickupNearest()` / `pickupAt(id)` are the pickup hooks (key `G`, label click, M4.8 interact).
 * - M4.10 (ADR 0035): a `loot_rejected` with `auto` (automatic pickup, full bag) is only a quiet
 *   Deník line „Batoh je plný, … zůstává ležet.“ (no notice, no sound), once per drop.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import type {
  EquipSlotName,
  HotbarEntry,
  InventoryDeltaMessage,
  InventoryMessage,
  InventoryRejectedMessage,
  LootRejectedMessage,
} from '@ronnage/protocol';
import {
  isTradeDelta,
  journalOfInventoryDelta,
  journalOfTrade,
  type JournalEntry,
} from '../chat/journal';
import type { ErrorBuffer } from '../diagnostics/error-buffer';
import type { MoveIntentSource } from '../host/intents';
import type { MessageParams, Translate } from '../i18n/translator';
import type { LootSnapshot } from '../net/zone-state';
import { catalogItem, currencyAmountText, itemDisplayName } from './item-catalog';
import { InventoryModel, type InventoryEntry } from './inventory-model';
import type { MutationBudget } from './mutation-budget';
import { InventoryNet, type InventorySend } from './inventory-net';
import { isMoney, LootModel, rarityColor } from './loot-model';

/** Where the ground drops are drawn (`WorldView`; null without WebGL). */
export interface LootRenderSink {
  upsertLoot(loot: LootSnapshot): void;
  removeLoot(id: number): void;
  clearLoot(): void;
}

/** M4.10: what the character window needs to put usable items on the action bar (ADR 0036). */
export interface InventoryHotbarHooks {
  /** The bar entry of a usable item (draught, tonic), null for anything else. */
  entryOf(itemId: string): HotbarEntry | null;
  /** Puts the entry on the first empty slot (the app shows `bar_full` when there is none). */
  add(entry: HotbarEntry): void;
}

export interface DestroyRequest {
  name: string;
  qty: number;
  itemId: string;
  icon: string;
  color: string;
  confirm: () => void;
}

/** M4.15: a loot toast: translated text and the item (or currency) whose icon it shows. */
export interface LootToastContent {
  text: string;
  itemId: string;
  /** Vector icon of the content (stand-in of the painted one). */
  icon: string;
}

/** Sounds of the inventory (`GameAudio.ui`), silent when absent. */
export interface InventorySounds {
  pickup(): void;
}

export interface InventoryControllerOptions {
  t: Translate;
  catalog: ItemCatalog | null;
  send: InventorySend;
  movement: MoveIntentSource;
  /** HUD notice line (rejections). */
  notice: (i18nKey: string, params?: MessageParams) => void;
  /** Loot toast (translated text with its item, rarity colour). */
  toast: (content: LootToastContent, color?: string) => void;
  /** M6: true = the refusal is shown elsewhere (the trade window). */
  onRejected?: (message: InventoryRejectedMessage) => boolean;
  /** Deník line (chat). */
  journal: (entry: JournalEntry) => void;
  /** Opens the destroy confirmation (DOM). */
  openDestroy: (request: DestroyRequest) => void;
  loot?: LootRenderSink | null;
  sounds?: InventorySounds | null;
  /** Diagnostics buffer (revision gaps are recorded there, bug reports carry them). */
  errors?: ErrorBuffer | null;
  /** Monotonic ms (busy timeout). */
  now?: () => number;
  /** M6: the budget the trades draw from too. */
  budget?: MutationBudget;
  /** M6.1: the bag, when somebody made it earlier (the quest store counts it). */
  model?: InventoryModel;
}

export class InventoryController {
  readonly model: InventoryModel;
  readonly loot = new LootModel();
  readonly net: InventoryNet;
  private destroyed = false;
  /** M4.10: drops whose automatic "bag full" line was shown already. */
  private readonly autoFullShown = new Set<number>();

  constructor(private readonly options: InventoryControllerOptions) {
    this.model = options.model ?? new InventoryModel();
    this.net = new InventoryNet({
      send: options.send,
      model: this.model,
      movement: options.movement,
      ...(options.now ? { now: options.now } : {}),
      ...(options.budget ? { budget: options.budget } : {}),
    });
  }

  // --- server messages -------------------------------------------------------------------------

  onInventory(message: InventoryMessage): void {
    if (this.destroyed) return;
    this.model.applyFull(message);
  }

  onInventoryDelta(message: InventoryDeltaMessage): void {
    if (this.destroyed) return;
    const before = this.model.snapshot();
    const goldBefore = this.model.currency;
    const outcome = this.model.applyDelta(message);
    if (outcome === 'gap') {
      this.options.errors?.record(
        'error',
        `inventory_delta revision gap: known ${String(this.model.revision)}, got ${message.revision}`,
        'inventory',
      );
    }
    if (outcome !== 'applied') return;
    const { t, catalog } = this.options;
    // M6: the trade window shows a purchase itself; the Deník says what it cost.
    if (isTradeDelta(message)) {
      const line = journalOfTrade(message, before, goldBefore, catalog, t);
      if (line) this.options.journal(line);
      return;
    }
    for (const entry of journalOfInventoryDelta(message, before, catalog, t)) {
      this.options.journal(entry);
    }
    const gained = message.gained ?? [];
    // M5.1, M6.1: the reward of an invasion or a quest has its own moment; the Deník lines stay.
    if (message.reason !== 'event_reward' && message.reason !== 'quest_reward') {
      for (const entry of gained) this.toastGained(entry.itemId, entry.qty);
    }
    if (message.reason === 'loot' && gained.length > 0) this.options.sounds?.pickup();
  }

  onInventoryRejected(message: InventoryRejectedMessage): void {
    if (this.destroyed) return;
    this.model.clearBusy();
    if (this.options.onRejected?.(message) === true) return;
    this.options.notice(message.i18nKey, message.params);
  }

  onLootRejected(message: LootRejectedMessage): void {
    if (this.destroyed) return;
    if (message.auto === true) {
      this.autoLootRejected(message);
      return;
    }
    this.options.notice(message.i18nKey);
  }

  /**
   * M4.10: the automatic pickup could not take a drop (full bag). A quiet Deník line naming the
   * drop, at most once per drop (the server sends one per drop too; this also covers a resend).
   */
  private autoLootRejected(message: LootRejectedMessage): void {
    const { lootId } = message;
    if (lootId !== null) {
      if (this.autoFullShown.has(lootId)) return;
      this.autoFullShown.add(lootId);
    }
    const drop = lootId === null ? undefined : this.loot.get(lootId);
    if (!drop || message.reason !== 'inventory_full') {
      this.options.journal({ i18nKey: message.i18nKey });
      return;
    }
    const { t, catalog } = this.options;
    const item = isMoney(drop, catalog)
      ? currencyAmountText(catalog, drop.qty, t)
      : drop.qty > 1
        ? t('ui.loot.label_qty', { name: t(drop.nameKey), qty: drop.qty })
        : t(drop.nameKey);
    this.options.journal({ i18nKey: 'ui.auto_loot.bag_full', params: { item } });
  }

  // --- state.loot ------------------------------------------------------------------------------

  lootAdded(loot: LootSnapshot): void {
    this.loot.upsert(loot);
    this.options.loot?.upsertLoot(loot);
  }

  lootChanged(loot: LootSnapshot): void {
    this.lootAdded(loot);
  }

  lootRemoved(id: number): void {
    this.autoFullShown.delete(id);
    this.loot.remove(id);
    this.options.loot?.removeLoot(id);
  }

  /** A new room (or none): everything is sent again after `self`. */
  roomChanged(): void {
    this.loot.clear();
    this.autoFullShown.clear();
    this.options.loot?.clearLoot();
    this.model.reset();
  }

  // --- intents ---------------------------------------------------------------------------------

  pickupNearest(): boolean {
    return !this.destroyed && this.net.pickupNearest();
  }

  pickupAt(entityId: number): boolean {
    return !this.destroyed && this.net.pickupAt(entityId);
  }

  /** Equip / unequip / use / move through the net (busy-guarded). */
  equip(instanceId: string): boolean {
    return this.net.equip(instanceId);
  }

  unequip(slot: EquipSlotName, toSlot?: string): boolean {
    return this.net.unequip(slot, toSlot);
  }

  destroy(): void {
    this.destroyed = true;
    this.loot.clear();
  }

  /** Opens „Zničit předmět?“ for an item; `item_destroy` goes out only after the confirmation. */
  confirmDestroy(entry: InventoryEntry): void {
    const { t, catalog } = this.options;
    const item = catalog ? catalogItem(catalog, entry.itemId) : undefined;
    const instanceId = entry.instanceId;
    this.options.openDestroy({
      name: itemDisplayName(catalog, entry.itemId, t),
      qty: entry.qty,
      itemId: entry.itemId,
      icon: item?.icon ?? 'junk',
      color: rarityColor(catalog, item?.rarity ?? 'common'),
      confirm: () => {
        this.net.destroy(instanceId);
      },
    });
  }

  private toastGained(itemId: string, qty: number): void {
    const { t, catalog } = this.options;
    if (catalog && itemId === catalog.currency.id) {
      this.options.toast(
        {
          text: t('ui.loot.toast_currency', { amount: currencyAmountText(catalog, qty, t) }),
          itemId,
          icon: 'junk',
        },
        rarityColor(catalog, 'common'),
      );
      return;
    }
    const item = itemDisplayName(catalog, itemId, t);
    const entry = catalog ? catalogItem(catalog, itemId) : undefined;
    const text =
      qty > 1 ? t('ui.loot.toast_item_qty', { item, qty }) : t('ui.loot.toast_item', { item });
    this.options.toast(
      { text, itemId, icon: entry?.icon ?? 'junk' },
      rarityColor(catalog, entry?.rarity ?? 'common'),
    );
  }
}
