/**
 * M5 (docs/milestones/M5.md §9, §10, docs/modules/client-inventory.md): the glue of the inventory
 * and loot client, one per world visit. No game rules: it applies the server's messages to the
 * models, forwards intents and drives the panel, toasts, Deník lines and sounds.
 *
 * - `inventory` / `inventory_delta` → `InventoryModel` (revision gap → kept out and recorded in the
 *   diagnostics buffer); an applied delta with `gained` → loot toast + Deník „Získáno: …“ and the
 *   pickup sound; `use` / `destroy` → Deník „Použito / Zničeno: …“.
 * - `inventory_rejected` / `loot_rejected` → the HUD notice with the protocol i18n key.
 * - `state.loot` additions/changes/removals → `LootModel` and the ground render (`LootRenderSink`).
 * - `toggle()` opens/closes the panel (an overlay: Esc closes it through the overlay order);
 *   `pickupNearest()` / `pickupAt(id)` are the pickup hooks (key `G`, label click, M4.8 interact).
 * - M4.10 (ADR 0035): a `loot_rejected` with `auto` (automatic pickup, full bag) is only a quiet
 *   Deník line „Batoh je plný, … zůstává ležet.“ (no notice, no sound), once per drop; the panel
 *   gets the action bar hooks („Na lištu“, drag onto the bar, ADR 0036).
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
import { journalOfInventoryDelta, type JournalEntry } from '../chat/journal';
import type { ErrorBuffer } from '../diagnostics/error-buffer';
import type { MessageParams, Translate } from '../i18n/translator';
import type { LootSnapshot } from '../net/zone-state';
import { catalogItem, currencyAmountText, itemDisplayName } from './item-catalog';
import { InventoryModel, type InventoryEntry } from './inventory-model';
import { InventoryNet, type InventorySend, type MoveIntentSource } from './inventory-net';
import { isMoney, LootModel, rarityColor } from './loot-model';

/** Where the ground drops are drawn (`WorldView`; null without WebGL). */
export interface LootRenderSink {
  upsertLoot(loot: LootSnapshot): void;
  removeLoot(id: number): void;
  clearLoot(): void;
}

/** The open panel (DOM, `ui/inventory/inventory-panel.ts` inside an overlay). */
export interface OpenPanel {
  close(): void;
}

/** M4.10: what the panel needs to put usable items on the action bar (ADR 0036). */
export interface InventoryHotbarHooks {
  /** The bar entry of a usable item (draught, tonic), null for anything else. */
  entryOf(itemId: string): HotbarEntry | null;
  /** Puts the entry on the first empty slot (the app shows `bar_full` when there is none). */
  add(entry: HotbarEntry): void;
}

/** What the controller hands to the panel factory. */
export interface PanelRequest {
  model: InventoryModel;
  net: InventoryNet;
  catalog: ItemCatalog | null;
  viewer: () => { classId: string | null; level: number | null };
  /** Opens the destroy confirmation for an item. */
  confirmDestroy: (entry: InventoryEntry) => void;
  /** Called once when the panel closed (whatever closed it). */
  onClosed: () => void;
  /** M4.10: action bar hooks („Na lištu“, drag onto the bar); absent = none. */
  hotbar?: InventoryHotbarHooks;
}

export interface DestroyRequest {
  name: string;
  qty: number;
  icon: string;
  color: string;
  confirm: () => void;
}

/** Sounds of the inventory (`GameAudio.ui`), silent when absent. */
export interface InventorySounds {
  pickup(): void;
  open(): void;
  close(): void;
}

export interface InventoryControllerOptions {
  t: Translate;
  catalog: ItemCatalog | null;
  send: InventorySend;
  movement: MoveIntentSource;
  /** HUD notice line (rejections). */
  notice: (i18nKey: string, params?: MessageParams) => void;
  /** Loot toast (translated text, rarity colour). */
  toast: (text: string, color?: string) => void;
  /** Deník line (chat). */
  journal: (entry: JournalEntry) => void;
  /** Own class and level (tooltip requirements). */
  viewer: () => { classId: string | null; level: number | null };
  /** Opens the panel (DOM); the controller closes it through the returned handle. */
  openPanel: (request: PanelRequest) => OpenPanel;
  /** Opens the destroy confirmation (DOM). */
  openDestroy: (request: DestroyRequest) => void;
  loot?: LootRenderSink | null;
  sounds?: InventorySounds | null;
  /** Diagnostics buffer (revision gaps are recorded there, bug reports carry them). */
  errors?: ErrorBuffer | null;
  /** Monotonic ms (busy timeout). */
  now?: () => number;
  /** M4.10: action bar hooks for the panel („Na lištu“, drag onto the bar); absent = none. */
  hotbar?: InventoryHotbarHooks | null;
}

export class InventoryController {
  readonly model = new InventoryModel();
  readonly loot = new LootModel();
  readonly net: InventoryNet;
  private panel: OpenPanel | null = null;
  private destroyed = false;
  /** M4.10: drops whose automatic "bag full" line was shown already. */
  private readonly autoFullShown = new Set<number>();

  constructor(private readonly options: InventoryControllerOptions) {
    this.net = new InventoryNet({
      send: options.send,
      model: this.model,
      movement: options.movement,
      ...(options.now ? { now: options.now } : {}),
    });
  }

  get isOpen(): boolean {
    return this.panel !== null;
  }

  // --- server messages -------------------------------------------------------------------------

  onInventory(message: InventoryMessage): void {
    if (this.destroyed) return;
    this.model.applyFull(message);
  }

  onInventoryDelta(message: InventoryDeltaMessage): void {
    if (this.destroyed) return;
    const before = this.model.snapshot();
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
    for (const entry of journalOfInventoryDelta(message, before, catalog, t)) {
      this.options.journal(entry);
    }
    const gained = message.gained ?? [];
    // M5.1: an invasion reward has its own toast (event_reward message); the Deník lines stay.
    if (message.reason !== 'event_reward') {
      for (const entry of gained) this.toastGained(entry.itemId, entry.qty);
    }
    if (message.reason === 'loot' && gained.length > 0) this.options.sounds?.pickup();
  }

  onInventoryRejected(message: InventoryRejectedMessage): void {
    if (this.destroyed) return;
    this.model.clearBusy();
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

  /** A new room (or none): everything is sent again after `self`; the panel closes. */
  roomChanged(): void {
    this.close();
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

  /** `I`: opens or closes the panel. */
  toggle(): void {
    if (this.panel) this.close();
    else this.open();
  }

  open(): void {
    if (this.destroyed || this.panel) return;
    const { catalog } = this.options;
    let closedEarly = false;
    const handle = this.options.openPanel({
      model: this.model,
      net: this.net,
      catalog,
      viewer: this.options.viewer,
      confirmDestroy: (entry) => this.confirmDestroy(entry),
      ...(this.options.hotbar ? { hotbar: this.options.hotbar } : {}),
      onClosed: () => {
        closedEarly = true;
        if (this.panel === handle) this.panel = null;
        this.options.sounds?.close();
      },
    });
    if (closedEarly) return;
    this.panel = handle;
    this.options.sounds?.open();
  }

  close(): void {
    const panel = this.panel;
    this.panel = null;
    panel?.close();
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
    this.close();
    this.loot.clear();
  }

  private confirmDestroy(entry: InventoryEntry): void {
    const { t, catalog } = this.options;
    const item = catalog ? catalogItem(catalog, entry.itemId) : undefined;
    const instanceId = entry.instanceId;
    this.options.openDestroy({
      name: itemDisplayName(catalog, entry.itemId, t),
      qty: entry.qty,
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
        t('ui.loot.toast_currency', { amount: currencyAmountText(catalog, qty, t) }),
        rarityColor(catalog, 'common'),
      );
      return;
    }
    const item = itemDisplayName(catalog, itemId, t);
    const entry = catalog ? catalogItem(catalog, itemId) : undefined;
    const text =
      qty > 1 ? t('ui.loot.toast_item_qty', { item, qty }) : t('ui.loot.toast_item', { item });
    this.options.toast(text, rarityColor(catalog, entry?.rarity ?? 'common'));
  }
}
