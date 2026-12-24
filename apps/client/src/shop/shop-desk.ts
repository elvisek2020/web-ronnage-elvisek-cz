/**
 * M6 (docs/milestones/M6-UI.md §9, §13): the state of the open trade window without any DOM: what is
 * picked, how many, what is asked, what was just bought or sold, and which request goes out. The
 * window (`ui/shop/shop-window.ts`) draws it and hands clicks and keys over.
 *
 * Nothing is optimistic: bag, purse and goods come from the server's messages; a page changes only
 * when `ShopNet` reports the end of a request.
 *
 * M4.18 (docs/milestones/M4.18.md §10): the sale list („Soupis k prodeji“) is a basket of anything from the bag:
 * instance → pieces. It stays filled while the player looks at a ware meanwhile; closing it empties it.
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import { NPC_LIMITS, type BuybackEntry, type ShopOffer } from '@ronnage/protocol';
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
  isOfKind,
  isPrecious,
  isTooHigh,
  isUsableClass,
  lineOf,
  maxQtyOf,
  payableUpgrade,
  quipOf,
  SALE_KINDS,
  saleRequest,
  saleThings,
  saleValue,
  topUpgrade,
  wornFor,
  waresOf,
  type AskKind,
  type Buyer,
  type Comparison,
  type Deal,
  type DealContext,
  type SaleKind,
  type SaleLine,
  type SaleThing,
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
  /** The sale list: what is in it, in bag order, and which quick picks it holds whole. */
  | { kind: 'sale'; lines: readonly SaleLine[]; sum: number; picks: readonly SalePick[] }
  | { kind: 'deed'; subject: Subject; comparison: Comparison | null; deal: Deal };

/** A quick pick: `on` = everything of the kind that may go is in the list, `part` = only some of it. */
export interface SalePick {
  kind: SaleKind;
  on: boolean;
  part: boolean;
  /** Things of the kind in the bag; 0 = the pick is off. */
  count: number;
}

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

/** The button under the bag. */
export interface SaleOffer {
  /** A list the player has begun waits; else the button starts one with the free materials in it. */
  waiting: boolean;
  /** Value of the list it opens with; 0 = nothing is picked ahead. */
  sum: number;
  /** Things somebody buys; 0 = nothing to sell. */
  count: number;
}

/** What the bag draws at a thing while the list is open. */
export interface SaleMark {
  /** Pieces in the list. */
  qty: number;
  /** Why it cannot go, null = it can. */
  kept: 'unsellable' | 'protected_quest' | null;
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
  /** The sale list: instance → pieces. */
  private readonly basket = new Map<string, number>();
  /** The list lies on the leaf. */
  private listing = false;
  private beforeSale: Pick | null = null;
  private sold: Sold | null = null;
  /** The sale on its way. */
  private selling: Sold | null = null;
  /** The gear bought on this page, for the time it is put on. */
  private fitting: Dressed | null = null;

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
    this.trimBasket();
    this.options.changed(false);
  }

  settled(outcome: ShopOutcome): void {
    const { request } = outcome;
    if (outcome.kind === 'refused') {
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
        this.wasSold();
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
    return !this.listing && this.pick?.side === side ? this.pick.id : null;
  }

  get bagPick(): string | null {
    return !this.listing && this.pick?.side === 'sell' ? this.pick.id : null;
  }

  get layer(): ShopLayer {
    if (this.ask !== null) return 'question';
    return this.listing ? 'sale_list' : 'window';
  }

  get page(): ShopPage {
    if (this.listing) {
      const lines = this.saleLines();
      return { kind: 'sale', lines, sum: saleValue(lines), picks: this.salePicks() };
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

  /** The sale list is open. */
  get isListing(): boolean {
    return this.listing;
  }

  get saleOffer(): SaleOffer {
    const waiting = this.basket.size > 0;
    return {
      waiting,
      sum: waiting ? saleValue(this.saleLines()) : this.freeMaterials,
      count: this.things().filter(({ max }) => max > 0).length,
    };
  }

  /** What the bag draws at each of its things, by instance. */
  get saleMarks(): ReadonlyMap<string, SaleMark> {
    const sellable = new Map(this.things().map((thing) => [thing.entry.instanceId, thing]));
    return new Map(
      this.bagEntries().map(({ instanceId }) => {
        const thing = sellable.get(instanceId);
        const kept = !thing ? 'unsellable' : thing.max === 0 ? 'protected_quest' : null;
        return [instanceId, { qty: this.basket.get(instanceId) ?? 0, kept }];
      }),
    );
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
    if (this.listing) {
      this.sellBasket();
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

  /**
   * The button under the bag: a list the player has begun, else a new one with the free materials in it (what
   * used to be „Prodat haraburdí“).
   */
  openSale(): void {
    if (this.busy || this.listing || this.saleOffer.count === 0) return;
    if (this.basket.size === 0) this.takeKind('materials');
    this.showList();
  }

  /** `Esc` and „Zrušit“: the list is thrown away. */
  closeSale(): void {
    if (this.busy) return;
    this.basket.clear();
    this.setPick(this.beforeSale);
    this.dropLostPick();
    this.options.changed(false);
  }

  /** A thing of the bag goes in whole or comes out; the first one opens the list. */
  toggleInSale(instanceId: string): void {
    if (this.busy) return;
    const thing = this.things().find(({ entry }) => entry.instanceId === instanceId);
    if (!this.listing) {
      // Nothing opens for a thing that may not go: the leaf of the thing itself says why.
      if (!thing || thing.max === 0) {
        this.choose({ side: 'sell', id: instanceId });
        return;
      }
      this.showList();
      // Already waiting in the list: the click brought the list back, it does not take the thing out.
      if (this.basket.has(instanceId)) {
        this.options.changed(false);
        return;
      }
    }
    this.clearNote();
    if (this.basket.has(instanceId)) this.basket.delete(instanceId);
    else if (!thing) this.say({ key: 'ui.sale.unsellable' });
    else if (thing.max === 0) this.say({ key: 'ui.sale.protected_quest' });
    else this.take(thing);
    this.changedList();
  }

  /** Pieces of a line; 0 takes it out. */
  setSaleQty(instanceId: string, qty: number): void {
    const thing = this.things().find(({ entry }) => entry.instanceId === instanceId);
    if (this.busy || !this.listing || !thing || !this.basket.has(instanceId)) return;
    const pieces = Math.min(Math.floor(qty) || 0, thing.max);
    if (pieces > 0) this.basket.set(instanceId, pieces);
    else this.basket.delete(instanceId);
    this.clearNote();
    this.changedList();
  }

  /** A quick pick: takes in everything of the kind, or takes it out again when all of it is in. */
  togglePick(kind: SaleKind): void {
    if (this.busy || !this.listing) return;
    this.clearNote();
    const things = this.ofKind(kind);
    // Adds what is missing; pieces set by hand stay as they are. Nothing missing = all of it goes out again.
    if (things.some(({ entry }) => !this.basket.has(entry.instanceId))) this.takeKind(kind);
    else for (const { entry } of things) this.basket.delete(entry.instanceId);
    this.changedList();
  }

  /** „Nic“. */
  clearSale(): void {
    if (this.busy || !this.listing) return;
    this.basket.clear();
    this.clearNote();
    this.changedList();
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
    this.listing = false;
    const subject = this.subject();
    // A stack from the bag is offered whole.
    this.qty = subject?.side === 'sell' ? subject.entry.qty : 1;
    this.quip = this.merchantLine();
  }

  /** What the merchant says about what lies on the leaf, null = the greeting. */
  private merchantLine(): Text | null {
    if (this.listing) return { key: 'ui.shop.quip.sell' };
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
      junkValue: this.freeMaterials,
      className: this.options.className,
    };
  }

  // --- the sale list ---------------------------------------------------------------------------------

  private things(): SaleThing[] {
    return saleThings(this.options.model.entries(), this.options);
  }

  /** The list in bag order. */
  private saleLines(): SaleLine[] {
    return this.things().flatMap((thing) => {
      const qty = this.basket.get(thing.entry.instanceId);
      return qty === undefined ? [] : [lineOf(thing, qty)];
    });
  }

  /** Things a quick pick takes in. */
  private ofKind(kind: SaleKind): SaleThing[] {
    const { catalog, needed } = this.options;
    const context = { ...this.goodsContext(), catalog, needed };
    return this.things().filter((thing) => thing.max > 0 && isOfKind(thing, kind, context));
  }

  private get freeMaterials(): number {
    return saleValue(this.ofKind('materials').map((thing) => lineOf(thing, thing.max)));
  }

  private salePicks(): SalePick[] {
    return SALE_KINDS.map((kind) => {
      const things = this.ofKind(kind);
      const all = things.every(({ entry, max }) => this.basket.get(entry.instanceId) === max);
      const on = all && things.length > 0;
      const part = !on && things.some(({ entry }) => this.basket.has(entry.instanceId));
      return { kind, on, part, count: things.length };
    });
  }

  private take({ entry, max }: SaleThing): void {
    if (!this.basket.has(entry.instanceId) && this.basket.size >= NPC_LIMITS.maxSellLines) {
      this.say({ key: 'ui.sale.full', params: { max: NPC_LIMITS.maxSellLines } });
    } else this.basket.set(entry.instanceId, max);
  }

  private takeKind(kind: SaleKind): void {
    for (const thing of this.ofKind(kind)) {
      if (!this.basket.has(thing.entry.instanceId)) this.take(thing);
    }
  }

  /** What left the bag leaves the list, a smaller stack or a new need makes the line smaller. */
  private trimBasket(): void {
    if (this.basket.size === 0) return;
    const most = new Map(this.things().map(({ entry, max }) => [entry.instanceId, max]));
    for (const [id, qty] of this.basket) {
      const max = most.get(id) ?? 0;
      if (max === 0) this.basket.delete(id);
      else if (qty > max) this.basket.set(id, max);
    }
  }

  private showList(): void {
    this.beforeSale = this.pick;
    this.setPick(null);
    this.listing = true;
    this.quip = this.merchantLine();
    this.options.changed(false);
  }

  /** The question was about another list. */
  private changedList(): void {
    this.ask = null;
    this.options.changed(false);
  }

  /** The game says why something does not work. */
  private say(text: Text): void {
    this.note = text;
    this.quip = text;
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

  private sellBasket(): void {
    const lines = this.saleLines();
    const request = saleRequest(lines);
    if (!request) return;
    if (this.ask === null && lines.some(({ item }) => isPrecious(item))) {
      this.ask = 'rare';
      this.clearNote();
      this.options.changed(false);
      return;
    }
    this.selling = {
      lines: lines.map(({ item, qty }) => ({ itemId: item.id, qty })),
      sum: request.total,
    };
    this.request({ kind: 'sell', ...request });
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

  private wasSold(): void {
    const { selling, listing } = this;
    const subject = this.subject();
    if (!listing && subject?.side === 'sell') this.qty = Math.min(this.qty, subject.entry.qty);
    else {
      if (listing) this.basket.clear();
      this.setPick(null);
      this.sold = selling;
    }
    this.quip = { key: 'ui.shop.quip.sold' };
  }
}
