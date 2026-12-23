/**
 * M6 (docs/milestones/M6-UI.md §9): the leaf of the trade window: the deed of the one picked thing,
 * the sale list, or the empty leaf with „Vzít zpět“ after a sale. A page is built when the subject
 * changes and then only updated, so the count field, the focus and the scroll stay.
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { catalogItem } from '../../inventory/item-catalog';
import { rarityColor } from '../../inventory/loot-model';
import type { ShopDesk, ShopPage, Sold, Stamp } from '../../shop/shop-desk';
import {
  askText,
  isUsableClass,
  statDeltas,
  type Buyer,
  type SaleLine,
  type StatDelta,
  type Text,
  type TradeStat,
} from '../../shop/shop-model';
import {
  bindShort,
  coin,
  h,
  itemSlot,
  leaf,
  lineIcon,
  metaLine,
  num,
  paper,
  primaryButton,
  questMark,
  scrollFade,
  setKids,
  setOff,
  setRarity,
  setText,
  setVars,
  stamp,
  textButton,
  type Kid,
  type PrimaryButton,
} from '../ledger';

/** So many icons of a sale stand in the row, the rest is a number. */
const SOLD_ICONS = 6;
/** How long the stamp stays after it has landed (ms). */
const STAMP_MS = 820;
const QUICK_COUNTS = [1, 5, 10] as const;
/** So much empty leaf (px) goes to a big picture above the name instead. */
const ROOMY_PX = 120;

export interface DeedOptions {
  t: Translate;
  catalog: ItemCatalog;
  desk: ShopDesk;
  buyer: () => Buyer;
  enterKey: string;
  /** The gold button was pressed. */
  act: () => void;
  /** The button beside it was pressed. */
  actSecond: () => void;
  /** „Zrušit“ of the question or of the sale list. */
  cancel: () => void;
}

export interface Deed {
  readonly element: HTMLElement;
  /** The leaf of the current page (the pointer aims from it). */
  readonly paper: HTMLElement | null;
  /** The gold button, null on the empty leaf. */
  readonly primary: HTMLButtonElement | null;
  /** „Zrušit“ of a question. */
  readonly cancel: HTMLButtonElement | null;
  /** Quantity field. */
  readonly input: HTMLInputElement | null;
  update(): void;
  stamp(kind: Stamp): void;
  destroy(): void;
}

interface PageView {
  /** Identity of the page: the same key updates, another one builds. */
  key: string;
  paper: HTMLElement;
  primary: PrimaryButton | null;
  cancel: HTMLButtonElement | null;
  input: HTMLInputElement | null;
  update(page: ShopPage): void;
}

const STAMP_KEYS: Readonly<Record<Stamp, string>> = {
  paid: 'ui.shop.stamp_paid',
  got: 'ui.shop.stamp_got',
  back: 'ui.shop.stamp_back',
};

const withUnit = (stat: TradeStat, value: number): string =>
  `${num(value)}${stat === 'atk_speed_pct' ? ' %' : ''}`;

export function createDeed(options: DeedOptions): Deed {
  const { t, catalog, desk } = options;
  const element = h('div', 'shop-deal');
  const seal = h('div', 'deal-stamp', { 'aria-hidden': true });
  let view: PageView | null = null;
  let sealTimer: ReturnType<typeof setTimeout> | null = null;

  const say = ({ key, params }: Text) => bindShort(t(key, params));
  const nameOf = (item: ItemCatalogEntry) => bindShort(t(item.nameKey));
  const colorOf = (item: ItemCatalogEntry) => rarityColor(catalog, item.rarity);

  // --- the table „teď → potom“ ------------------------------------------------------------------------

  /** `gained` = the piece was put on a moment ago: what it brought, without the numbers before. */
  function statTable(
    item: ItemCatalogEntry,
    gained: readonly StatDelta[] | null,
  ): HTMLElement | null {
    const worn = desk.worn(item);
    const compared =
      gained !== null ||
      (item.slot !== null && isUsableClass(item, options.buyer()) && worn?.id !== item.id);
    const lines = gained ?? statDeltas(item, compared ? worn : null);
    if (lines.length === 0) return null;
    // Health and mana are about ten times the other stats: they get a scale of their own.
    const pool = (stat: TradeStat) => stat === 'max_hp' || stat === 'max_mp';
    const scale = (stat: TradeStat) =>
      Math.max(
        1,
        ...lines
          .filter((line) => pool(line.stat) === pool(stat))
          .map(({ now, after }) => Math.max(now, after)),
      );
    const row = ({ stat, now, after, diff }: StatDelta) => {
      const bar = h(
        'span',
        `deal-bar ${compared ? (diff < 0 ? 'is-loss' : 'is-gain') : ''}`.trimEnd(),
        { 'aria-hidden': true },
        h('i'),
        h('i'),
      );
      setVars(bar, {
        '--a': Math.min(now, after) / scale(stat),
        '--b': Math.max(now, after) / scale(stat),
      });
      const change = compared
        ? diff === 0
          ? '='
          : [lineIcon(diff > 0 ? 'up' : 'down'), withUnit(stat, Math.abs(diff))]
        : null;
      const tone = compared && diff !== 0 ? (diff > 0 ? 'is-up' : 'is-down') : '';
      return h(
        'tr',
        '',
        {},
        h('th', '', { scope: 'row' }, t(`ui.inventory.stat.${stat}`), bar),
        h('td', 'is-old', {}, compared && !gained && withUnit(stat, now)),
        h('td', 'is-new', {}, withUnit(stat, after)),
        h('td', `deal-delta ${tone}`.trimEnd(), {}, change),
      );
    };
    const plain = !compared || gained !== null;
    const title = plain
      ? t('ui.shop.stats')
      : worn
        ? t('ui.shop.replaces', { item: nameOf(worn) })
        : t('ui.shop.replaces_none');
    const heads = !plain
      ? [
          h('th', '', { scope: 'col' }, t('ui.shop.now')),
          h('th', '', { scope: 'col' }, t('ui.shop.after')),
          h('td'),
        ]
      : h('td', '', { colspan: 3 });
    return h(
      'table',
      'deal-stats',
      {},
      h('thead', '', {}, h('tr', '', {}, h('th', '', { scope: 'col' }, title), heads)),
      h('tbody', '', {}, lines.map(row)),
    );
  }

  // --- pages --------------------------------------------------------------------------------------------

  function emptyPage(page: Extract<ShopPage, { kind: 'empty' }>): PageView {
    const { sold } = page;
    if (sold) return soldPage(sold);
    return {
      key: soldKey(null),
      paper: paper(
        'deal-paper has-no-aim',
        h(
          'div',
          'rl-empty rl-empty--ink',
          {},
          leaf(),
          h('p', '', {}, t('ui.shop.empty_pick')),
          h('small', '', {}, t('ui.shop.empty_pick_hint')),
        ),
        seal,
      ),
      primary: null,
      cancel: null,
      input: null,
      update: () => undefined,
    };
  }

  /** After a sale: what went, for how much, and the way back (one thing right here, more in the tab). */
  function soldPage({ lines, sum }: Sold): PageView {
    const [first, ...others] = lines;
    const single = others.length === 0;
    const pictures = lines.flatMap(({ itemId, qty }) => {
      const item = catalogItem(catalog, itemId);
      if (!item) return [];
      const slot = itemSlot(item, qty, single ? 'rl-slot--hero' : '');
      setRarity(slot, colorOf(item));
      slot.title = nameOf(item);
      return [slot];
    });
    const only = single && first ? catalogItem(catalog, first.itemId) : undefined;
    const rest = pictures.length - SOLD_ICONS;
    const amount = h('span', 'rl-btn__amount');
    const undo = textButton(
      'ink',
      () => (single ? desk.undo() : desk.setTab('back')),
      lineIcon('undo'),
      h('span', '', {}, t(single ? 'ui.shop.take_back' : 'ui.shop.tab_buyback')),
      amount,
    );
    const body = h(
      'div',
      'rl-empty rl-empty--ink deal-sold',
      {},
      h(
        'div',
        'deal-sold__things',
        {},
        pictures.slice(0, SOLD_ICONS),
        rest > 0 && h('b', 'deal-sold__more', {}, `+${num(rest)}`),
      ),
      only && h('small', 'deal-sold__name', {}, nameOf(only)),
      h('p', '', {}, t('ui.shop.sold_for')),
      h('p', 'deal-sold__sum', {}, h('span', '', {}, num(sum)), coin()),
      undo,
      h('small', '', {}, t('ui.shop.why_back')),
    );
    return {
      key: soldKey({ lines, sum }),
      paper: paper('deal-paper has-no-aim', body, seal),
      primary: null,
      cancel: null,
      input: null,
      update(next) {
        const entry = next.kind === 'empty' ? next.undo : null;
        undo.hidden = single && entry === null;
        setOff(undo, desk.busy);
        setKids(amount, entry && [coin(), h('span', '', {}, num(entry.price))]);
      },
    };
  }

  function salePage(page: Extract<ShopPage, { kind: 'sale' }>): PageView {
    const boxes = new Map<string, HTMLButtonElement>();
    const line = (entry: SaleLine) => {
      const { item } = entry;
      const id = entry.entry.instanceId;
      const box = h(
        'button',
        'junk-row',
        { type: 'button', role: 'checkbox', 'aria-checked': false },
        h('span', 'junk-row__box', {}, lineIcon('check')),
        itemSlot(item, entry.entry.qty),
        h(
          'span',
          'junk-row__text',
          {},
          h('b', '', {}, nameOf(item)),
          entry.quest !== null &&
            h(
              'small',
              '',
              {},
              questMark('side'),
              h('span', '', {}, t('ui.shop.why_quest', { quest: entry.quest })),
            ),
        ),
        h('span', 'junk-row__sum', {}, h('span', '', {}, num(entry.total)), coin()),
      );
      setRarity(box, colorOf(item));
      box.addEventListener('click', () =>
        desk.tick(id, box.getAttribute('aria-checked') !== 'true'),
      );
      boxes.set(id, box);
      return box;
    };
    const part = (key: string, lines: readonly SaleLine[]): Kid =>
      lines.length > 0 && [h('h4', 'rl-ink-h', {}, t(key)), lines.map(line)];
    const list = h(
      'div',
      'junk-list',
      {},
      part(
        'ui.shop.junk_materials',
        page.lines.filter(({ material }) => material),
      ),
      part(
        'ui.shop.junk_gear',
        page.lines.filter(({ material }) => !material),
      ),
    );
    const fade = scrollFade(list);
    const total = h('dd');
    const why = h('p', 'deal-why is-poor', { role: 'alert' });
    const main = primaryButton(options.enterKey, options.act);
    const back = textButton('ink', options.cancel, t('ui.shop.cancel'));
    return {
      key: saleKey(page),
      paper: paper(
        'deal-paper has-no-aim deal-paper--junk',
        h('p', 'deal-kind', {}, t('ui.shop.deed_junk')),
        list,
        h(
          'dl',
          'deal-sum',
          {},
          h('div', 'deal-sum__total', {}, h('dt', '', {}, t('ui.shop.junk_after')), total),
        ),
        why,
        h('div', 'deal-actions', {}, main.element, back),
        seal,
      ),
      primary: main,
      cancel: null,
      input: null,
      update(next) {
        if (next.kind !== 'sale') return;
        const { busy, note } = desk;
        for (const entry of next.lines) {
          boxes
            .get(entry.entry.instanceId)
            ?.setAttribute('aria-checked', String(desk.isTicked(entry)));
        }
        setKids(total, h('span', '', {}, `+ ${num(next.sum)}`), coin());
        why.hidden = note === null;
        setText(why, note ? say(note) : '');
        setOff(back, busy);
        if (busy) main.set({ text: t('ui.shop.saving'), busy: true });
        else if (next.sum > 0) main.set({ text: t('ui.shop.junk_sell'), money: next.sum });
        else main.set({ text: t('ui.shop.junk_nothing'), off: true });
        fade();
      },
    };
  }

  function deedPage(page: Extract<ShopPage, { kind: 'deed' }>): PageView {
    const { subject } = page;
    const { item, side } = subject;
    const main = primaryButton(options.enterKey, options.act);
    const second = textButton('ink', options.actSecond);
    const cancel = textButton('ink', options.cancel, t('ui.shop.cancel'));

    // Quantity: nodes stay, only values change.
    // „Off“ keeps the focus: from a disabled one it would fall to the page and `Enter` would trade.
    const counter = (key: string, sign: string, step: number) => {
      const button = h('button', '', { type: 'button', 'aria-label': t(key) }, sign);
      button.addEventListener('click', () => {
        if (button.getAttribute('aria-disabled') !== 'true') desk.setQty(desk.qty + step);
      });
      return button;
    };
    const less = counter('ui.shop.qty_less', '−', -1);
    const more = counter('ui.shop.qty_more', '+', 1);
    const input = h('input', '', {
      type: 'text',
      inputmode: 'numeric',
      autocomplete: 'off',
      maxlength: 4,
      'aria-label': t('ui.shop.qty'),
    });
    let typing = false;
    input.addEventListener('input', () => {
      const value = Number.parseInt(input.value, 10);
      if (!(value >= 1)) return;
      typing = true;
      desk.setQty(value);
      typing = false;
    });
    input.addEventListener('change', () => desk.setQty(Number.parseInt(input.value, 10) || 1));
    const quick = [...QUICK_COUNTS, null].map((count) => {
      const button = h('button', '', { type: 'button', 'aria-pressed': false });
      button.addEventListener('click', () => desk.setQty(count ?? desk.maxQty));
      return { count, button };
    });
    const quantity = h(
      'div',
      'deal-qty',
      { role: 'group', 'aria-label': t('ui.shop.qty') },
      h('div', 'deal-qty__step', {}, less, input, more),
      h(
        'div',
        'deal-qty__quick',
        {},
        quick.map(({ button }) => button),
      ),
    );

    const had = h('dd');
    const priceWord = h('dt');
    const price = h('dd');
    const restWord = h('dt');
    const rest = h('dd');
    const total = h('div', 'deal-sum__total', {}, restWord, rest);
    const why = h('p', 'deal-why', { role: 'status' });
    const owned = h('p', 'deal-owned');
    const table = h('div');
    let tableFor: string | undefined;

    const kind = { buy: 'deed_buy', sell: 'deed_sell', back: 'tab_buyback' }[side];
    const type =
      item.slot === 'left_hand' ? 'ui.shop.type_off_hand' : `ui.inventory.type.${item.type}`;
    const meta = [
      t(`ui.inventory.rarity.${item.rarity}`),
      t(type),
      item.reqLevel > 1 ? t('ui.shop.deed_level', { level: item.reqLevel }) : null,
    ].filter((part) => part !== null);
    const wornSign = h(
      'p',
      'deal-item__worn',
      {},
      lineIcon('check'),
      h('span', '', {}, t('ui.shop.worn_row')),
    );
    const head = h(
      'div',
      'deal-item',
      {},
      itemSlot(item, side === 'back' ? subject.entry.qty : 1, 'rl-slot--hero'),
      h(
        'div',
        '',
        {},
        h(
          'h3',
          `rl-ink-title ${item.rarity === 'common' ? '' : 'rl-ink-rarity'}`.trimEnd(),
          {},
          nameOf(item),
        ),
        h('p', 'deal-item__meta', {}, metaLine(meta)),
        wornSign,
        item.use &&
          h(
            'p',
            'deal-item__use',
            {},
            t(`ui.inventory.use_${item.use.kind === 'restore_hp' ? 'hp' : 'mp'}`, {
              amount: item.use.amount,
            }),
          ),
      ),
    );
    setRarity(head, colorOf(item));
    const scroll = h(
      'div',
      'deal-scroll',
      {},
      head,
      table,
      item.maxStack > 1 && side === 'buy' && owned,
    );
    const fade = scrollFade(scroll);

    function drawReason(current: Extract<ShopPage, { kind: 'deed' }>): void {
      const { ask, note, bought, dressed } = desk;
      const { deal } = current;
      const asked = ask && askText(ask, deal, t(`ui.shop.rarity_thing.${item.rarity}`));
      const reason = note || bought !== null ? null : deal.reason;
      why.classList.toggle('is-ask', asked !== null);
      why.classList.toggle('is-good', asked === null && note === null && dressed !== null);
      why.classList.toggle('is-poor', note !== null || reason?.bad === true);
      if (asked) setKids(why, h('b', '', {}, say(asked)));
      else if (note) setKids(why, h('span', '', {}, say(note)));
      else if (dressed) {
        const words = t('ui.shop.said_equipped', { item: nameOf(item) });
        setKids(why, lineIcon('check'), h('span', '', {}, words));
      } else if (reason) {
        const sign = reason.icon === 'quest' ? questMark('side') : lineIcon(reason.icon);
        setKids(why, sign, h('span', '', {}, say(reason.text)));
      } else setKids(why);
    }

    const sums = h(
      'dl',
      'deal-sum',
      {},
      h('div', '', {}, h('dt', '', {}, t('ui.shop.in_purse')), had),
      h('div', '', {}, priceWord, price),
      total,
    );

    const sheet = paper(
      'deal-paper',
      h('p', 'deal-kind', {}, t(`ui.shop.${kind}`)),
      scroll,
      quantity,
      sums,
      why,
      h('div', 'deal-actions', {}, main.element, second, cancel),
      seal,
    );

    /** Free height goes to the picture: a big one above the name, the numbers right below it. */
    function fitPicture(): void {
      const spare = () => {
        const last = [owned, table, head].find((node) => node.offsetHeight > 0) ?? head;
        return scroll.clientHeight - (last.offsetTop + last.offsetHeight - head.offsetTop);
      };
      const { classList } = sheet;
      const bare = table.childElementCount === 0;
      // A line more („Máš na sobě“) must not shrink the picture in the moment of the purchase.
      if (!bare && classList.contains('is-roomy') && spare() >= 0) return;
      classList.remove('is-roomy', 'is-bare');
      const roomy = spare() > ROOMY_PX;
      classList.toggle('is-roomy', roomy);
      classList.toggle('is-bare', roomy && bare);
    }

    return {
      key: `${side}:${desk.pick?.id ?? ''}`,
      paper: sheet,
      primary: main,
      cancel,
      input,
      update(next) {
        if (next.kind !== 'deed') return;
        const { deal, subject: now } = next;
        const { ask, bought, busy, dressed, maxQty, paid, purse, qty } = desk;
        const got = bought !== null;
        const resting = deal.worn && ask === null;
        const sell = side === 'sell';

        const worn = `${dressed ? 'gained' : ''}:${desk.worn(item)?.id ?? ''}`;
        if (tableFor !== worn) {
          tableFor = worn;
          setKids(table, statTable(item, dressed?.deltas ?? null));
        }
        wornSign.hidden = !deal.worn;
        // Nothing is being paid while a worn piece is only looked at.
        sums.hidden = resting && dressed === null;
        setText(owned, t('ui.shop.owned_long', { count: desk.owned(item.id) }));

        quantity.hidden = !desk.countable;
        if (!typing) input.value = String(qty);
        setOff(less, qty <= 1);
        setOff(more, qty >= maxQty);
        for (const { count, button } of quick) {
          button.hidden = count !== null && count >= maxQty;
          // Not a single piece can be paid: „max 1“ would promise one.
          const none = count === null && now.side === 'buy' && !paid && now.unit > purse;
          button.disabled = none;
          const all = t(sell ? 'ui.shop.qty_all' : 'ui.shop.qty_max', {
            count: num(none ? 0 : maxQty),
          });
          setText(button, count === null ? all : `${count}×`);
          button.setAttribute('aria-pressed', String(!none && qty === (count ?? maxQty)));
        }

        // Right after a purchase the sum still tells the story of the money.
        const before = paid ? purse + deal.sum : purse;
        const after = paid ? purse : deal.rest;
        setText(had, num(before));
        const words = sell ? 'gain' : 'price';
        setText(
          priceWord,
          qty > 1 && now.side !== 'back'
            ? t(`ui.shop.${words}_n`, { qty, unit: now.unit })
            : t(`ui.shop.${words}`),
        );
        setText(price, `${sell ? '+' : '−'} ${num(deal.sum)}`);
        const poor = after < 0;
        const rests = poor ? 'missing' : paid ? 'left' : sell ? 'will_have' : 'rest';
        setText(restWord, t(`ui.shop.${rests}`));
        setKids(rest, h('span', '', {}, num(Math.abs(after))), coin());
        total.classList.toggle('is-poor', poor);

        drawReason(next);
        cancel.hidden = ask === null;
        second.hidden = ask !== null || !(got || deal.canEquipNow || deal.worn);
        const other = got ? 'keep_in_bag' : deal.worn ? 'buy_another' : 'buy_equip';
        setText(second, t(`ui.shop.${other}`));
        setOff(second, busy || (deal.worn && deal.blocked !== null));
        // The gold button of a worn piece goes on to the next upgrade; without one there is none.
        main.element.hidden = resting && !got && !busy && desk.nextUpgrade === null;
        if (busy) main.set({ text: t('ui.shop.saving'), busy: true });
        else if (got) main.set({ text: t('ui.shop.equip_now') });
        else if (resting) main.set({ text: t('ui.shop.next_upgrade') });
        else if (deal.blocked) main.set({ text: say(deal.blocked), off: true });
        // While it asks, „Zrušit“ has the focus: `Enter` is not this button's key then.
        else main.set({ text: say(deal.verb), money: deal.sum, keyless: ask !== null });
        fitPicture();
        fade();
      },
    };
  }

  /** The list of a sale is a new page when its things change. */
  const saleKey = (page: Extract<ShopPage, { kind: 'sale' }>) =>
    `sale:${page.lines.map(({ entry }) => `${entry.instanceId}*${entry.qty}`).join()}`;

  const soldKey = (sold: Sold | null) =>
    `empty:${sold ? `${sold.lines.map(({ itemId, qty }) => `${itemId}*${qty}`).join()}:${sold.sum}` : ''}`;

  const keyOf = (page: ShopPage): string => {
    if (page.kind === 'sale') return saleKey(page);
    if (page.kind === 'deed') return `${page.subject.side}:${desk.pick?.id ?? ''}`;
    return soldKey(page.sold);
  };

  function update(): void {
    const { page } = desk;
    if (view?.key !== keyOf(page)) {
      view =
        page.kind === 'sale'
          ? salePage(page)
          : page.kind === 'deed'
            ? deedPage(page)
            : emptyPage(page);
      setKids(element, view.paper);
    }
    view.update(page);
  }

  /** What the buttons of the leaf do now. */
  const meaning = () => [view?.key, desk.ask, desk.bought, desk.dressed !== null].join('|');

  // A double click is the trade gesture of the lists: its second half must not press a button that
  // the first one has just given another meaning (a question, „Koupit a nasadit“).
  let pressed: string | null = null;
  element.addEventListener(
    'click',
    (event) => {
      if (event.target instanceof Element && event.target.closest('.deal-qty')) return;
      if (event.detail > 1 && pressed !== null && pressed !== meaning()) {
        event.preventDefault();
        event.stopPropagation();
      } else pressed = meaning();
    },
    { capture: true },
  );

  function clearSeal(): void {
    if (sealTimer) clearTimeout(sealTimer);
    sealTimer = null;
    seal.classList.remove('is-on');
  }

  return {
    element,
    get paper() {
      return view?.paper ?? null;
    },
    get primary() {
      return view?.primary?.element ?? null;
    },
    get cancel() {
      return view?.cancel ?? null;
    },
    get input() {
      return view?.input ?? null;
    },
    update,
    stamp(kind) {
      clearSeal();
      setKids(seal, stamp(t(STAMP_KEYS[kind])));
      seal.classList.add('is-on');
      sealTimer = setTimeout(clearSeal, STAMP_MS);
    },
    destroy: clearSeal,
  };
}
