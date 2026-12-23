/**
 * M6 (docs/milestones/M6-UI.md §9, §13): the state of the open trade window without any DOM: what is
 * picked, how many, what is asked, what was just bought or sold, and which request goes out. The
 * window (`ui/shop/shop-window.ts`) draws it and hands clicks and keys over.
 *
 * Nothing is optimistic: bag, purse and goods come from the server's messages; a page changes only
 * when `ShopNet` reports the end of a request.
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type { BuybackEntry, ShopOffer, ShopSellLine } from '@ronnage/protocol';
import type { InventoryEntry, InventoryModel } from '../inventory/inventory-model';
import { bagIndexOf } from '../inventory/inventory-model';
import { catalogItem } from '../inventory/item-catalog';
import type { NeededItems } from '../npc/contracts';
import {
  bagRoomFor,
  bestPick,
  categoryOf,
  compareWithWorn,
  dealOf,
  filtersOf,
  groupsOf,
  isExpensive,
  isTicked,
  isTooHigh,
  isUsableClass,
  maxQtyOf,
  payableUpgrade,
  quipOf,
  saleList,
  saleRequests,
  saleValue,
  topUpgrade,
  wornFor,
  waresOf,
  type AskKind,
  type Buyer,
  type Comparison,
  type Deal,
  type DealContext,
  type SaleLine,
  type StatDelta,
  type Subject,
  type Text,
  type Ware,
  type WareCategory,
  type WareList,
} from './shop-model';
import type { ShopOutcome, ShopRequest } from './shop-net';

export type ShopTab = 'wares' | 'back' | 'bag';
/** The one thing on the leaf: a ware, a bag instance, a sold entry. */
export type Pick = { side: 'buy' | 'sell' | 'back'; id: string };
export type Stamp = 'paid' | 'got' | 'back';
/** Topmost thing `Esc` closes (docs/milestones/M6.md §12.2). */
export type ShopLayer = 'question' | 'sale_list' | 'window';

export type ShopPage =
  /** Nothing picked; `sold` = the sale that just happened, `undo` = its entry when it can come back. */
  | { kind: 'empty'; sold: Sold | null; undo: BuybackEntry | null }
  | { kind: 'sale'; lines: readonly SaleLine[]; sum: number }
  | { kind: 'deed'; subject: Subject; comparison: Comparison | null; deal: Deal };

export interface Sold {
  /** What went over the counter; one line can be taken back right on the page. */
  lines: readonly { itemId: string; qty: number }[];
  sum: number;
}

/** A piece on its way from the counter to the body. */
export interface Dressed {
  itemId: string;
  /** What it cost. */
  sum: number;
  /** Against the piece worn before. */
  deltas: readonly StatDelta[];
}

/** What „Prodat haraburdí“ would list. */
export interface JunkOffer {
  /** Value of the ticked lines; 0 = nothing is sold without a tick of the player. */
  sum: number;
  count: number;
}

export interface ShopDeskOptions {
  catalog: ItemCatalog;
  model: InventoryModel;
  /** One request at a time (`ShopNet`, bound to the merchant). */
  start: (request: ShopRequest) => boolean;
  busy: () => boolean;
  buyer: () => Buyer;
  needed: NeededItems;
  className: (classId: string) => string;
  maxBuyQty: number;
  confirmPriceShare: number;
  /** `list`: the rows changed (tab, filter, stock); else only states and numbers did. */
  changed: (list: boolean) => void;
  /** A trade was committed and is drawn: stamp, sound, gesture. */
  committed: (stamp: Stamp) => void;
}

export class ShopDesk {
  tab: ShopTab = 'wares';
  filter: WareCategory | null = null;
  showOther = false;
  pick: Pick | null = null;
  qty = 1;
  /** The question on the leaf, null = none. */
  ask: AskKind | null = null;
  /** The piece bought a moment ago (gear that can be put on now). */
  bought: string | null = null;
  /** The ware on the leaf was put on a moment ago. */
  dressed: Dressed | null = null;
  /** Bag instance that glows as new. */
  fresh: string | null = null;
  /** Why the last request failed. */
  note: Text | null = null;
  /** The merchant's line; null = the greeting. */
  quip: Text | null = null;

  private wares: Ware[] = [];
  private buyback: readonly BuybackEntry[] = [];
  /** Ticked lines of the open sale list, null = closed. */
  private ticked: Set<string> | null = null;
  private beforeSale: Pick | null = null;
  private sold: Sold | null = null;
  /** The sale on its way. */
  private selling: Sold | null = null;
  /** The gear bought on this page, for the time it is put on. */
  private fitting: Dressed | null = null;
  /** Further requests of a long sale list, and what the finished ones brought. */
  private batches: { lines: ShopSellLine[]; total: number }[] = [];
  private batchSum = 0;

  constructor(private readonly options: ShopDeskOptions) {}

  // --- messages -------------------------------------------------------------------------------------

  /** `shop_open`: the first one picks the most useful thing, a later one only renews the stock. */
  open(offers: readonly ShopOffer[], buyback: readonly BuybackEntry[], first: boolean): void {
    this.wares = waresOf(offers, this.options.catalog);
    this.buyback = buyback;
    if (first) this.pickTab();
    this.options.changed(true);
  }

  setBuyback(entries: readonly BuybackEntry[]): void {
    this.buyback = entries;
    this.dropLostPick();
    this.options.changed(this.tab === 'back');
  }

  /** Bag, purse, equipment or level changed. */
  refresh(): void {
    this.dropLostPick();
    this.qty = Math.min(this.qty, this.maxQty);
    if (this.bought !== null && !this.bagEntry(this.bought)) this.bought = null;
    if (this.ticked) {
      const present = new Set(this.saleLines().map((line) => line.entry.instanceId));
      for (const id of this.ticked) if (!present.has(id)) this.ticked.delete(id);
    }
    this.options.changed(false);
  }

  settled(outcome: ShopOutcome): void {
    const { request } = outcome;
    if (outcome.kind === 'refused') {
      this.batches = [];
      this.batchSum = 0;
      this.note = { key: outcome.i18nKey, ...(outcome.params ? { params: outcome.params } : {}) };
      this.quip = this.note;
      this.options.changed(false);
      return;
    }
    this.note = null;
    let stamp: Stamp | null = null;
    switch (request.kind) {
      case 'buy':
        this.wasBought(request.itemId, outcome.added[0]);
        stamp = 'paid';
        break;
      case 'sell':
        if (!this.wasSold(request.total)) return;
        stamp = 'got';
        break;
      case 'buyback':
        this.setPick(null);
        this.fresh = outcome.added[0] ?? null;
        this.quip = { key: 'ui.shop.quip.back' };
        stamp = 'back';
        break;
      case 'equip': {
        this.bought = null;
        this.fresh = null;
        this.dressed = this.fitting;
        this.quip = { key: 'ui.shop.quip.bought' };
        break;
      }
    }
    this.options.changed(false);
    if (stamp) this.options.committed(stamp);
  }

  // --- what the window shows -------------------------------------------------------------------------

  get busy(): boolean {
    return this.options.busy();
  }

  get purse(): number {
    return this.options.model.currency;
  }

  get filters(): WareCategory[] {
    return filtersOf(this.wares);
  }

  get goods(): WareList {
    return groupsOf(this.wares, this.goodsContext(), this.filter, this.showOther);
  }

  get buybackEntries(): readonly BuybackEntry[] {
    return this.buyback;
  }

  /** Ids of the rows on screen, top to bottom. */
  get rowIds(): string[] {
    return this.tab === 'back'
      ? this.buyback.map((entry) => entry.entryId)
      : this.goods.groups.flatMap((group) => group.wares.map(({ item }) => item.id));
  }

  /** The selected row, null while the leaf shows something else. */
  get rowPick(): string | null {
    const side = this.tab === 'back' ? 'back' : 'buy';
    return this.ticked === null && this.pick?.side === side ? this.pick.id : null;
  }

  get bagPick(): string | null {
    return this.ticked === null && this.pick?.side === 'sell' ? this.pick.id : null;
  }

  get layer(): ShopLayer {
    if (this.ask !== null) return 'question';
    return this.ticked === null ? 'window' : 'sale_list';
  }

  get page(): ShopPage {
    if (this.ticked) {
      const lines = this.saleLines();
      return { kind: 'sale', lines, sum: saleValue(lines.filter((line) => this.isTicked(line))) };
    }
    const subject = this.subject();
    if (!subject) {
      const { sold } = this;
      const [line, ...others] = sold?.lines ?? [];
      const undo =
        line === undefined || others.length > 0
          ? null
          : (this.buyback.find(
              ({ itemId, qty, price }) =>
                itemId === line.itemId && qty === line.qty && price === sold?.sum,
            ) ?? null);
      return { kind: 'empty', sold, undo };
    }
    return {
      kind: 'deed',
      subject,
      comparison: this.compare(subject.item),
      deal: dealOf(subject, this.dealContext(subject)),
    };
  }

  /** Comparison with the worn piece; null for things without a place or of another class. */
  compare(item: ItemCatalogEntry): Comparison | null {
    const buyer = this.options.buyer();
    if (item.slot === null || !isUsableClass(item, buyer)) return null;
    return compareWithWorn(item, this.worn(item), buyer);
  }

  worn(item: ItemCatalogEntry): ItemCatalogEntry | null {
    return wornFor(item, this.options.model, this.options.catalog);
  }

  get maxQty(): number {
    const subject = this.subject();
    if (!subject) return 1;
    return maxQtyOf(subject, this.purse, this.roomFor(subject.item), this.options.maxBuyQty);
  }

  /** Quantity controls make sense. */
  get countable(): boolean {
    const subject = this.subject();
    if (!subject || subject.side === 'back' || this.bought !== null) return false;
    return subject.side === 'buy' ? subject.item.maxStack > 1 : subject.entry.qty > 1;
  }

  /**
   * The purchase on the leaf is over: the sum tells what it was. A question is already about the next
   * piece, so it counts from the purse of now.
   */
  get paid(): boolean {
    return this.ask === null && (this.bought !== null || this.dressed !== null);
  }

  /** Pieces of an item in the bag. */
  owned(itemId: string): number {
    return this.bagEntries().reduce(
      (sum, { itemId: id, qty }) => sum + (id === itemId ? qty : 0),
      0,
    );
  }

  isTicked(line: SaleLine): boolean {
    return this.ticked?.has(line.entry.instanceId) ?? isTicked(line);
  }

  /** What „Prodat haraburdí“ would list, null = nothing. */
  get junkOffer(): JunkOffer | null {
    const lines = this.saleLines();
    return lines.length === 0
      ? null
      : { sum: saleValue(lines.filter(isTicked)), count: lines.length };
  }

  /** The upgrade the list marks and the window opens on, null = none to wear now. */
  get topUpgrade(): string | null {
    return topUpgrade(this.wares, this.goodsContext(), this.purse)?.item.id ?? null;
  }

  /** What the gold button of a worn piece leads to: the next upgrade the purse can pay. */
  get nextUpgrade(): string | null {
    return payableUpgrade(this.wares, this.goodsContext(), this.purse)?.item.id ?? null;
  }

  // --- picking --------------------------------------------------------------------------------------

  choose(pick: Pick | null): void {
    if (this.busy) return;
    this.setPick(pick);
    this.options.changed(false);
  }

  setTab(tab: ShopTab): void {
    if (this.busy) return;
    this.tab = tab;
    this.pickTab();
    this.options.changed(true);
  }

  setFilter(filter: WareCategory | null): void {
    this.filter = filter;
    this.options.changed(true);
  }

  toggleOther(): void {
    this.showOther = !this.showOther;
    this.options.changed(true);
  }

  setQty(qty: number): void {
    if (this.busy || !this.countable) return;
    this.qty = Math.max(1, Math.min(this.maxQty, Math.floor(qty) || 1));
    this.clearNote();
    this.ask = null;
    this.options.changed(false);
  }

  /** The row `step` places away from the selected one; `first` / `last` for Home and End. */
  rowAt(step: number | 'first' | 'last'): string | null {
    const ids = this.rowIds;
    const at = ids.indexOf(this.rowPick ?? '');
    const index = step === 'first' ? 0 : step === 'last' ? ids.length - 1 : at < 0 ? 0 : at + step;
    return ids[Math.max(0, Math.min(ids.length - 1, index))] ?? null;
  }

  // --- trading ---------------------------------------------------------------------------------------

  /** The gold button. `fast` = a double click, which also asks before a big expense. */
  act(fast = false): void {
    if (this.busy) return;
    if (this.ticked) {
      this.sellTicked();
      return;
    }
    if (this.bought !== null) {
      this.request({ kind: 'equip', instanceId: this.bought });
      return;
    }
    const { page } = this;
    if (page.kind !== 'deed') return;
    const { subject, deal } = page;
    // `Enter` bought it and put it on: once more must not buy a second one.
    if (deal.worn && this.ask === null && !fast) {
      this.goToUpgrade();
      return;
    }
    if (deal.blocked) return;
    if (this.ask === null) {
      const big =
        fast &&
        subject.side === 'buy' &&
        isExpensive(deal, this.purse, this.options.confirmPriceShare);
      const ask = deal.ask ?? (big ? 'expensive' : null);
      if (ask) {
        this.ask = ask;
        this.clearNote();
        this.options.changed(false);
        return;
      }
    }
    this.trade(subject, deal, false);
  }

  /**
   * The second button: „Koupit a nasadit“, „Nechat v batohu“ after a purchase, „Koupit další“ of a
   * worn piece.
   */
  actSecond(): void {
    if (this.busy) return;
    if (this.bought !== null) {
      this.bought = null;
      this.fresh = null;
      this.options.changed(false);
      return;
    }
    const { page } = this;
    if (page.kind !== 'deed') return;
    if (page.deal.canEquipNow) this.trade(page.subject, page.deal, true);
    else if (page.deal.worn && !page.deal.blocked) {
      this.ask = 'worn';
      this.clearNote();
      this.options.changed(false);
    }
  }

  private goToUpgrade(): void {
    const id = this.nextUpgrade;
    if (id === null) return;
    const ware = this.wares.find(({ item }) => item.id === id);
    if (this.filter !== null && ware && categoryOf(ware.item) !== this.filter) {
      this.setFilter(null);
    }
    this.choose({ side: 'buy', id });
  }

  /** „Vzít zpět“ on the empty leaf after a sale. */
  undo(): void {
    const { page } = this;
    if (page.kind !== 'empty' || !page.undo) return;
    this.request({ kind: 'buyback', entryId: page.undo.entryId });
  }

  /** „Zrušit“ of a question. */
  cancelAsk(): void {
    this.ask = null;
    this.options.changed(false);
  }

  openSale(): void {
    if (this.busy || this.ticked) return;
    const lines = this.saleLines();
    if (lines.length === 0) return;
    this.beforeSale = this.pick;
    this.setPick(null);
    this.ticked = new Set(lines.filter(isTicked).map((line) => line.entry.instanceId));
    this.quip = this.merchantLine();
    this.options.changed(false);
  }

  closeSale(): void {
    if (this.busy) return;
    this.ticked = null;
    this.setPick(this.beforeSale);
    this.dropLostPick();
    this.options.changed(false);
  }

  tick(instanceId: string, on: boolean): void {
    if (this.busy || !this.ticked) return;
    if (on) this.ticked.add(instanceId);
    else this.ticked.delete(instanceId);
    this.clearNote();
    this.options.changed(false);
  }

  // --- inside ----------------------------------------------------------------------------------------

  private setPick(pick: Pick | null): void {
    this.pick = pick;
    this.ask = null;
    this.bought = null;
    this.fitting = null;
    this.dressed = null;
    this.fresh = null;
    this.note = null;
    this.sold = null;
    this.ticked = null;
    const subject = this.subject();
    // A stack from the bag is offered whole.
    this.qty = subject?.side === 'sell' ? subject.entry.qty : 1;
    this.quip = this.merchantLine();
  }

  /** What the merchant says about what lies on the leaf, null = the greeting. */
  private merchantLine(): Text | null {
    if (this.ticked) return { key: 'ui.shop.quip.sell' };
    const subject = this.subject();
    if (!subject) return this.tab === 'back' ? { key: 'ui.shop.quip.buyback' } : null;
    const quip = quipOf(subject, this.dealContext(subject), this.compare(subject.item));
    return { key: `ui.shop.quip.${quip}` };
  }

  /** The refusal no longer holds: it also leaves the head of the window, where it is no speech. */
  private clearNote(): void {
    if (this.note !== null && this.quip === this.note) this.quip = this.merchantLine();
    this.note = null;
  }

  /** A tab never leaves the deed of another one behind. */
  private pickTab(): void {
    if (this.tab === 'wares') {
      const id = bestPick(this.wares, this.goodsContext(), this.purse);
      this.setPick(id === null ? null : { side: 'buy', id });
    } else if (this.tab === 'back') {
      const id = this.buyback[0]?.entryId;
      this.setPick(id === undefined ? null : { side: 'back', id });
    } else if (this.pick?.side !== 'sell') {
      const id = this.bagEntries()[0]?.instanceId;
      this.setPick(id === undefined ? null : { side: 'sell', id });
    }
  }

  private dropLostPick(): void {
    if (this.pick && !this.busy && !this.subject()) this.setPick(null);
  }

  private subject(): Subject | null {
    const { pick } = this;
    const { catalog } = this.options;
    if (!pick) return null;
    if (pick.side === 'buy') {
      const ware = this.wares.find(({ item }) => item.id === pick.id);
      return ware ? { side: 'buy', item: ware.item, unit: ware.price } : null;
    }
    if (pick.side === 'sell') {
      const entry = this.bagEntry(pick.id);
      const item = entry && catalogItem(catalog, entry.itemId);
      return entry && item ? { side: 'sell', item, unit: item.sellPrice, entry } : null;
    }
    const entry = this.buyback.find(({ entryId }) => entryId === pick.id);
    const item = entry && catalogItem(catalog, entry.itemId);
    return entry && item ? { side: 'back', item, entry } : null;
  }

  private bagEntries(): InventoryEntry[] {
    const place = (entry: InventoryEntry) => bagIndexOf(entry.slot);
    return this.options.model
      .entries()
      .filter((entry) => place(entry) !== null)
      .sort((a, b) => (place(a) ?? 0) - (place(b) ?? 0));
  }

  private bagEntry(instanceId: string): InventoryEntry | undefined {
    const entry = this.options.model.byInstance(instanceId);
    return entry && bagIndexOf(entry.slot) !== null ? entry : undefined;
  }

  private roomFor(item: ItemCatalogEntry): number {
    const { model } = this.options;
    return bagRoomFor(item, model.entries(), model.bagSlots);
  }

  private goodsContext() {
    return {
      buyer: this.options.buyer(),
      worn: (item: ItemCatalogEntry) => this.worn(item),
    };
  }

  private dealContext(subject: Subject): DealContext {
    const { item } = subject;
    const context = this.goodsContext();
    return {
      buyer: context.buyer,
      purse: this.purse,
      qty: this.qty,
      room: this.roomFor(item),
      isWorn: this.worn(item)?.id === item.id,
      quest: this.options.needed.questFor(item.id),
      junkValue: this.junkOffer?.sum ?? 0,
      className: this.options.className,
    };
  }

  private saleLines(): SaleLine[] {
    const { catalog, model, needed } = this.options;
    return saleList(model.entries(), { ...this.goodsContext(), catalog, needed });
  }

  private trade(subject: Subject, deal: Deal, equip: boolean): void {
    if (deal.blocked) return;
    if (subject.side === 'buy') {
      const { item } = subject;
      // The gain is known only before the piece is worn.
      const deltas = this.compare(item)?.deltas ?? [];
      this.fitting = deal.canEquipNow ? { itemId: item.id, sum: deal.sum, deltas } : null;
      this.dressed = null;
      this.request({ kind: 'buy', itemId: item.id, qty: this.qty, total: deal.sum, equip });
    } else if (subject.side === 'sell') {
      const line = { instanceId: subject.entry.instanceId, qty: this.qty };
      this.selling = { lines: [{ itemId: subject.item.id, qty: this.qty }], sum: deal.sum };
      this.request({ kind: 'sell', lines: [line], total: deal.sum });
    } else this.request({ kind: 'buyback', entryId: subject.entry.entryId });
  }

  private sellTicked(): void {
    const lines = this.saleLines().filter((line) => this.isTicked(line));
    this.batches = saleRequests(lines);
    this.batchSum = 0;
    this.selling = {
      lines: lines.map(({ item, entry }) => ({ itemId: item.id, qty: entry.qty })),
      sum: 0,
    };
    this.nextBatch();
  }

  private nextBatch(): boolean {
    const batch = this.batches.shift();
    return batch !== undefined && this.request({ kind: 'sell', ...batch });
  }

  private request(request: ShopRequest): boolean {
    this.ask = null;
    this.clearNote();
    const started = this.options.start(request);
    this.options.changed(false);
    return started;
  }

  private wasBought(itemId: string, added: string | undefined): void {
    const { catalog, model } = this.options;
    const item = catalogItem(catalog, itemId);
    const buyer = this.options.buyer();
    const stack = model
      .entries()
      .find((entry) => entry.itemId === itemId && bagIndexOf(entry.slot) !== null);
    this.fresh = added ?? stack?.instanceId ?? null;
    this.quip = { key: 'ui.shop.quip.bought' };
    const wearable = item?.slot != null && isUsableClass(item, buyer) && !isTooHigh(item, buyer);
    // One more of the worn piece stays in the bag.
    if (wearable && this.worn(item)?.id !== itemId) this.bought = added ?? null;
    this.qty = Math.min(this.qty, this.maxQty);
  }

  /** False while further batches of the same sale go out. */
  private wasSold(total: number): boolean {
    this.batchSum += total;
    if (this.ticked && this.nextBatch()) return false;
    const subject = this.subject();
    const { batchSum, selling, ticked } = this;
    this.batchSum = 0;
    if (ticked) {
      this.setPick(null);
      this.sold = selling && { ...selling, sum: batchSum };
    } else if (subject?.side === 'sell') this.qty = Math.min(this.qty, subject.entry.qty);
    else {
      this.setPick(null);
      this.sold = selling;
    }
    this.quip = { key: 'ui.shop.quip.sold' };
    return true;
  }
}
