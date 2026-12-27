/**
 * M6.5 (docs/modules/client-chest.md): the state of the open window of the chests without any DOM: which chest, what is picked and
 * how much of it, what is searched, what the server said last. The window (`ui/chest`) draws it and hands clicks, keys and drags
 * over. Nothing is optimistic: things and money move when the server's messages say so.
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type {
  ChestDeltaMessage,
  ChestKind,
  ChestLine,
  ChestOpenMessage,
  ChestRejectedMessage,
} from '@ronnage/protocol';
import { bagIndexOf, type InventoryEntry, type InventoryModel } from '../inventory/inventory-model';
import { catalogItem } from '../inventory/item-catalog';
import type { NeededItems } from '../npc/contracts';
import type { Text } from '../shop/shop-model';
import { ChestModel } from './chest-model';
import type { Checked, ChestRequest, ChestTransfer } from './chest-net';
import {
  finder,
  fitting,
  halfOf,
  inOrder,
  quickPick,
  roomFor,
  type QuickPick,
  type Shelf,
} from './chest-rules';

export type ChestSideId = 'chest' | 'bag';
/** The tabs over the things; „Batoh“ is there only where the window is too narrow for both. */
export type ChestTab = ChestKind | 'bag';
export type ChestPick = { side: ChestSideId; id: string } | { side: 'gold' };
/** `half` = the lower half of the stack, at least one piece. */
export type Share = 'all' | 'half';

export type ChestPage =
  | { kind: 'empty' }
  | {
      kind: 'thing';
      side: ChestSideId;
      item: ItemCatalogEntry;
      entry: InventoryEntry;
      /** Pieces that can go at once; 0 = `blocked` says why. */
      max: number;
      blocked: Text | null;
      /** Title of the running quest that wants it; in a chest it does not count. */
      quest: string | null;
      /** It is on its way. */
      waits: boolean;
    }
  | { kind: 'gold'; purse: number; stored: number; put: Text | null; take: Text | null };

/** A line under the leaf: a refusal of the server or of the window itself, or quiet news. */
export interface ChestNote {
  text: Text;
  bad: boolean;
}

/** Where something is dropped; `slot` null = anywhere on that side: the first place that fits. */
export type DropPlace =
  { side: 'bag'; slot: string | null } | { side: ChestKind; slot: string | null };

export interface ChestDeskOptions {
  catalog: ItemCatalog;
  bag: InventoryModel;
  needed: NeededItems;
  level: () => number;
  /** Puts a request into the line (`ChestNet`), false = it does not take it. */
  ask: (request: ChestRequest) => boolean;
  /** `item_move` inside the bag. */
  moveInBag: (from: string, to: string) => void;
  carries: (instanceId: string) => boolean;
  /** Words of a thing for the search. */
  wordsOf: (item: ItemCatalogEntry) => readonly string[];
  changed: () => void;
  /** The money has changed hands. */
  coins: () => void;
}

export class ChestDesk {
  readonly chests = new ChestModel();
  tab: ChestTab = 'own';
  /** The chest that is open, also while a narrow window shows the bag. */
  chest: ChestKind = 'own';
  pick: ChestPick | null = null;
  qty = 1;
  gold = 0;
  query = '';
  note: ChestNote | null = null;
  /** Things that came or grew with the last change. */
  fresh: ReadonlySet<string> = new Set();
  private find: ((itemId: string) => boolean) | null = null;
  private seen: ReadonlyMap<string, { side: ChestTab; qty: number }> = new Map();

  constructor(private readonly options: ChestDeskOptions) {}

  // --- what the server said ---------------------------------------------------------------------------

  open(message: ChestOpenMessage): void {
    this.chests.open(message);
    this.refresh();
  }

  /** False = the change does not follow the known one, the picture waits for `chest_open`. */
  delta(message: ChestDeltaMessage): boolean {
    const applied = this.chests.apply(message);
    if (!message.mine) this.say({ key: 'ui.chest.changed_elsewhere' });
    this.refresh();
    return applied;
  }

  /** A request of the line ended. */
  settled(request: ChestRequest, refused: Text | null): void {
    if (refused) this.note = { text: refused, bad: true };
    else if ('gold' in request && request.gold !== undefined) {
      if (this.pick?.side === 'gold') this.gold = 0;
      this.options.coins();
    }
    this.options.changed();
  }

  /** The chests could not be read again. */
  refused({ i18nKey, params }: Pick<ChestRejectedMessage, 'i18nKey' | 'params'>): void {
    this.say({ key: i18nKey, ...(params && { params }) }, true);
    this.options.changed();
  }

  /** Bag, chests or level changed. */
  refresh(): void {
    const now = new Map<string, { side: ChestTab; qty: number }>();
    for (const side of ['bag', 'own', 'shared'] as const) {
      const things = side === 'bag' ? this.bagThings() : this.chests.entries(side);
      for (const { instanceId, qty } of things) now.set(instanceId, { side, qty });
    }
    // The first picture is no news.
    if (this.seen.size > 0) {
      const news = [...now].filter(([id, { side, qty }]) => {
        const before = this.seen.get(id);
        return before?.side !== side || qty > before.qty;
      });
      if (news.length > 0) this.fresh = new Set(news.map(([id]) => id));
    }
    this.seen = now;
    const { pick } = this;
    if (pick && pick.side !== 'gold' && !this.entryOf(pick)) this.pick = null;
    else this.setQty(this.qty, false);
    this.options.changed();
  }

  // --- what is there --------------------------------------------------------------------------------

  bagThings(): InventoryEntry[] {
    return this.options.bag.entries().filter(({ slot }) => bagIndexOf(slot) !== null);
  }

  things(side: ChestSideId): InventoryEntry[] {
    return side === 'bag' ? this.bagThings() : this.chests.entries(this.chest);
  }

  /** Below the level things and money only come out of the shared chest. */
  get closed(): Text | null {
    const { sharedPutLevel: level } = this.chests;
    return this.chest === 'own' || this.options.level() >= level
      ? null
      : { key: 'ui.chest.from_level', params: { level } };
  }

  /** The same in a sentence. */
  get rule(): Text | null {
    return this.closed && { ...this.closed, key: 'error.chest.level_too_low' };
  }

  private entryOf(pick: Extract<ChestPick, { id: string }>): InventoryEntry | undefined {
    return this.things(pick.side).find(({ instanceId }) => instanceId === pick.id);
  }

  /** The side a thing of `side` goes to. */
  private other(side: ChestSideId): Shelf {
    return side === 'bag'
      ? { slots: this.chests.slots(this.chest), entries: this.chests.entries(this.chest) }
      : { slots: this.options.bag.bagSlots, entries: this.bagThings() };
  }

  /** Why nothing of this kind can go over there, null = it can. */
  private blockedOf(side: ChestSideId, itemId: string): Text | null {
    if (side === 'bag' && this.closed) return this.closed;
    return roomFor(this.other(side), itemId, this.options.catalog) > 0
      ? null
      : { key: side === 'bag' ? 'ui.chest.chest_full' : 'ui.chest.bag_full' };
  }

  get page(): ChestPage {
    const { pick } = this;
    if (pick?.side === 'gold') {
      const purse = this.options.bag.currency;
      const stored = this.chests.currency('shared');
      const short: Text = { key: 'ui.chest.gold_short' };
      return {
        kind: 'gold',
        purse,
        stored,
        put: this.closed ?? (this.gold > purse ? short : null),
        take: this.gold > stored ? { key: 'ui.chest.gold_less' } : null,
      };
    }
    const entry = pick && this.entryOf(pick);
    const item = entry && catalogItem(this.options.catalog, entry.itemId);
    if (!pick || !entry || !item) return { kind: 'empty' };
    const blocked = this.blockedOf(pick.side, item.id);
    return {
      kind: 'thing',
      side: pick.side,
      item,
      entry,
      max: blocked ? 0 : this.maxOf(pick.side, entry),
      blocked,
      quest: this.options.needed.questFor(item.id),
      waits: this.options.carries(entry.instanceId),
    };
  }

  private maxOf(side: ChestSideId, { itemId, qty }: InventoryEntry): number {
    return Math.min(qty, roomFor(this.other(side), itemId, this.options.catalog));
  }

  // --- choosing ----------------------------------------------------------------------------------------

  setTab(tab: ChestTab): void {
    if (tab === this.tab) return;
    this.tab = tab;
    if (tab !== 'bag' && tab !== this.chest) {
      this.chest = tab;
      this.fresh = new Set();
      // A thing of the bag stays picked: it is now meant for the other chest.
      if (this.pick?.side !== 'bag') this.pick = null;
    }
    this.note = null;
    this.setQty(Number.MAX_SAFE_INTEGER, false);
    this.options.changed();
  }

  choose(pick: ChestPick | null): void {
    // Money lies only in the shared chest, so its line leads there from the own one.
    if (pick?.side === 'gold') this.setTab('shared');
    this.pick = pick;
    this.note = null;
    if (pick?.side === 'gold') this.gold = 0;
    else this.setQty(Number.MAX_SAFE_INTEGER, false);
    this.options.changed();
  }

  setQty(qty: number, draw = true): void {
    const { page } = this;
    this.qty = page.kind === 'thing' ? Math.max(1, Math.min(page.max, Math.trunc(qty))) : 1;
    if (draw) this.options.changed();
  }

  setGold(amount: number): void {
    const most = Math.max(this.options.bag.currency, this.chests.currency('shared'));
    this.gold = Math.max(0, Math.min(most, Math.trunc(amount) || 0));
    this.note = null;
    this.options.changed();
  }

  search(query: string): void {
    this.query = query;
    this.find = finder(query, this.options.catalog, this.options.wordsOf);
    this.options.changed();
  }

  /** Null = nothing is searched. */
  hit(itemId: string): boolean | null {
    return this.find && this.find(itemId);
  }

  /** Things a search finds in a chest or in the bag, null = nothing is searched. */
  hits(tab: ChestTab): number | null {
    const { find } = this;
    const things = tab === 'bag' ? this.bagThings() : this.chests.entries(tab);
    return find && things.filter(({ itemId }) => find(itemId)).length;
  }

  // --- moving --------------------------------------------------------------------------------------------

  /** The gold button: what is on the leaf, as much as it says. */
  act(): void {
    const { page } = this;
    if (page.kind === 'gold') this.moveGold('put');
    else if (page.kind === 'thing') this.transfer(page.side, page.entry.instanceId, this.qty);
  }

  /** A thing to the other side, wherever it fits there. */
  transfer(side: ChestSideId, id: string, share: Share | number = 'all'): void {
    const entry = this.entryOf({ side, id });
    if (!entry || this.options.carries(id)) return;
    const blocked = this.blockedOf(side, entry.itemId);
    if (blocked) {
      this.say(this.closed && side === 'bag' ? this.rule! : blocked, true);
      this.options.changed();
      return;
    }
    const asked = share === 'all' ? entry.qty : share === 'half' ? halfOf(entry.qty) : share;
    const qty = Math.min(asked, this.maxOf(side, entry));
    this.ask(this.batch(side, [{ instanceId: id, qty }]));
  }

  quick(kind: QuickPick): void {
    const { lines, left } = this.quickOf(kind);
    if (this.rule) return;
    if (lines.length > 0) {
      this.ask(this.batch('bag', lines));
      if (left > 0)
        this.note = { text: { key: 'ui.chest.quick_left', params: { count: left } }, bad: true };
    } else if (left > 0) this.say({ key: 'ui.chest.chest_full' }, true);
    this.options.changed();
  }

  quickOf(kind: QuickPick): { lines: { instanceId: string; qty: number }[]; left: number } {
    return quickPick(kind, this.bagThings(), this.other('bag'), this.options);
  }

  sort(): void {
    this.ask({ kind: 'sort', chest: this.chest });
  }

  moveGold(kind: 'put' | 'take'): void {
    const { page } = this;
    if (page.kind !== 'gold' || this.gold < 1 || page[kind]) return;
    this.ask({ kind, chest: 'shared', lines: [], gold: this.gold });
  }

  /** The thing on a place of the open chest or of the bag. */
  at(slot: string): InventoryEntry | undefined {
    return bagIndexOf(slot) === null ? this.chests.at(this.chest, slot) : this.options.bag.at(slot);
  }

  /** A thing was dragged from its place and let go somewhere; `share` = with `Shift` half of the stack. */
  drop(
    { instanceId, slot: from }: Pick<InventoryEntry, 'instanceId' | 'slot'>,
    to: DropPlace,
    share: Share,
  ): void {
    const inBag = bagIndexOf(from) !== null;
    const entry = this.at(from);
    if (entry?.instanceId !== instanceId || this.options.carries(instanceId)) return;
    const { slot } = to;
    if (inBag === (to.side === 'bag')) {
      // To its own side: only another place means something. The bag has no part of a stack.
      if (slot === null || slot === from) return;
      if (inBag) this.options.moveInBag(from, slot);
      else {
        const qty = this.portion(entry, this.at(slot), share);
        this.ask({
          kind: 'move',
          chest: this.chest,
          from,
          to: slot,
          ...(qty < entry.qty && { qty }),
        });
      }
      return;
    }
    // To a tab: that chest opens with it.
    if (to.side !== 'bag') this.setTab(to.side);
    const side = inBag ? 'bag' : 'chest';
    const there = slot === null ? undefined : this.at(slot);
    const trade = there !== undefined && there.itemId !== entry.itemId;
    // Trading places with something of the bag puts that into the chest.
    if (this.rule && (inBag || trade)) {
      this.say(this.rule, true);
      this.options.changed();
      return;
    }
    if (slot === null) {
      this.transfer(side, instanceId, share);
      return;
    }
    this.ask(this.batch(side, [{ instanceId, qty: this.portion(entry, there, share), to: slot }]));
  }

  /** Two different things can only trade places whole. */
  private portion(entry: InventoryEntry, there: InventoryEntry | undefined, share: Share): number {
    const trade = there !== undefined && there.itemId !== entry.itemId;
    return share === 'half' && !trade ? halfOf(entry.qty) : entry.qty;
  }

  private batch(side: ChestSideId, lines: ChestLine[]): ChestTransfer {
    return { kind: side === 'bag' ? 'put' : 'take', chest: this.chest, lines };
  }

  private ask(request: ChestRequest): void {
    this.note = null;
    this.options.ask(request);
  }

  private say(text: Text, bad = false): void {
    this.note = { text, bad };
  }

  // --- the line of waiting requests -----------------------------------------------------------------------

  /** What waited was asked for on an older picture: what went elsewhere or has no room any more falls out. */
  check(request: ChestRequest): Checked {
    const { catalog, bag } = this.options;
    const gone: Checked = { why: null };
    if (request.kind === 'sort') return { request };
    if (request.kind === 'move')
      return this.chests.at(request.chest, request.from) ? { request } : gone;
    if (request.gold !== undefined) return { request };
    const { kind, chest, lines } = request;
    const [from, to] =
      kind === 'put'
        ? [
            this.bagThings(),
            { slots: this.chests.slots(chest), entries: this.chests.entries(chest) },
          ]
        : [this.chests.entries(chest), { slots: bag.bagSlots, entries: this.bagThings() }];
    const held = new Set(from.map(({ instanceId }) => instanceId));
    const still = lines.filter(({ instanceId }) => held.has(instanceId));
    const [first] = still;
    if (!first) return gone;
    if (first.to !== undefined) return { request };
    const fit = fitting(still, from, to, catalog);
    return fit.length > 0
      ? { request: { ...request, lines: fit } }
      : { why: { key: kind === 'put' ? 'ui.chest.chest_full' : 'ui.chest.bag_full' } };
  }

  /** The thing after `index` in reading order, else the last one before it: where the keyboard goes on. */
  neighbour(side: ChestSideId, index: number): InventoryEntry | null {
    const things = inOrder(this.things(side));
    const at = ({ slot }: InventoryEntry) => Number(slot.split(':')[1]);
    return things.find((entry) => at(entry) >= index) ?? things.at(-1) ?? null;
  }
}
