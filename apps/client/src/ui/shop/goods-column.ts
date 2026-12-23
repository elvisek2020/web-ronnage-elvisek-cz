/**
 * M6 (docs/milestones/M6-UI.md §9): the left column of the trade window: filter pills, the goods in
 * their groups or the buy-back list. The rows are rebuilt only when the list itself changes (tab,
 * filter, stock); everything else updates them in place.
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type { BuybackEntry } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { catalogItem } from '../../inventory/item-catalog';
import { rarityColor } from '../../inventory/loot-model';
import type { ShopDesk } from '../../shop/shop-desk';
import {
  isTooHigh,
  isUsableClass,
  rowStretch,
  type Buyer,
  type Comparison,
  type StatDelta,
  type Ware,
  type WareCategory,
} from '../../shop/shop-model';
import {
  bindShort,
  coin,
  h,
  itemSlot,
  leaf,
  lineIcon,
  num,
  scrollFade,
  setKids,
  setRarity,
  setVars,
  type Kid,
} from '../ledger';

/** So few goods get bigger rows, a small shop does not look empty. */
const SHORT_LIST = 4;

export interface GoodsColumnOptions {
  t: Translate;
  label: string;
  catalog: ItemCatalog;
  desk: ShopDesk;
  buyer: () => Buyer;
  className: (classId: string) => string;
}

export interface GoodsColumn {
  readonly element: HTMLElement;
  readonly list: HTMLElement;
  /** Builds the rows of the current tab, filter and stock. */
  rebuild(): void;
  update(): void;
  row(id: string): HTMLElement | null;
}

/** „▲ 3 obrana“: the strongest change in short words. */
export function deltaText({ stat, diff }: StatDelta, t: Translate): string {
  const amount = `${num(Math.abs(diff))}${stat === 'atk_speed_pct' ? ' %' : ''}`;
  return `${amount} ${t(`ui.shop.stat_short.${stat}`)}`;
}

/** One chip that never wraps: the state first, then the strongest change. */
export function comparisonChip(
  { verdict, strongest }: Comparison,
  top: boolean,
  t: Translate,
): HTMLElement {
  if (verdict === 'worn') {
    return h('span', 'rl-chip rl-chip--worn', {}, lineIcon('check'), t('ui.shop.worn'));
  }
  if (!strongest) return h('span', 'rl-chip', {}, lineIcon('same'), t('ui.shop.same'));
  const direction = strongest.diff > 0 ? 'up' : 'down';
  return h(
    'span',
    `rl-chip rl-chip--${direction}`,
    {},
    verdict === 'better' &&
      h('span', `rl-better ${top ? 'is-top' : ''}`.trimEnd(), {}, t('ui.shop.better')),
    lineIcon(direction),
    h('b', '', {}, deltaText(strongest, t)),
  );
}

export function createGoodsColumn(options: GoodsColumnOptions): GoodsColumn {
  const { t, catalog, desk, buyer } = options;
  const list = h('div', 'shop-list', {
    role: 'listbox',
    'aria-label': options.label,
    tabindex: -1,
    'data-ui-sound': 'off',
  });
  const fade = scrollFade(list);
  const pills = h('div', 'shop-chips', { role: 'group' });
  const element = h('div', 'shop-col shop-wares', {}, pills, list);
  const rows = new Map<string, { element: HTMLButtonElement; update: () => void }>();

  function rowOf(
    id: string,
    item: ItemCatalogEntry,
    qty: number,
    price: number,
    meta: () => Kid[],
  ): HTMLButtonElement {
    const line = h('span', 'shop-row__meta');
    const row = h(
      'button',
      'shop-row',
      { type: 'button', role: 'option', 'data-row': id, tabindex: -1 },
      itemSlot(item, qty),
      h(
        'span',
        'shop-row__text',
        {},
        h('span', 'shop-row__name', {}, bindShort(t(item.nameKey))),
        line,
      ),
      h('span', 'shop-row__price', {}, h('span', '', {}, num(price)), coin()),
    );
    setRarity(row, rarityColor(catalog, item.rarity));
    let sign = '';
    rows.set(id, {
      element: row,
      update() {
        row.classList.toggle('is-poor', price > desk.purse);
        row.classList.toggle('is-low', isTooHigh(item, buyer()));
        // What the line says depends on the worn piece, the bag, the level and the marked upgrade.
        const next = [
          desk.worn(item)?.id,
          desk.owned(item.id),
          buyer().level,
          desk.topUpgrade === item.id,
        ].join();
        if (next === sign) return;
        sign = next;
        setKids(line, ...meta());
      },
    });
    return row;
  }

  function wareRow({ item, price }: Ware): HTMLElement {
    const usable = isUsableClass(item, buyer());
    const row = rowOf(item.id, item, 1, price, () => {
      const low = isTooHigh(item, buyer());
      const comparison = desk.compare(item);
      const owned = desk.owned(item.id);
      const names = (item.classes ?? []).map(options.className).join(', ');
      const lock = (...words: Kid[]) =>
        h(
          'span',
          'rl-chip rl-chip--lock',
          low ? { title: t('ui.shop.req_level', { level: item.reqLevel }) } : {},
          lineIcon('lock'),
          ...words,
        );
      return [
        !usable ? lock(t('ui.shop.only_class', { class: names })) : low && lock(),
        usable && comparison && comparisonChip(comparison, desk.topUpgrade === item.id, t),
        item.use &&
          h(
            'span',
            'rl-chip',
            {},
            t(`ui.inventory.use_${item.use.kind === 'restore_hp' ? 'hp' : 'mp'}`, {
              amount: item.use.amount,
            }),
          ),
        owned > 0 && h('span', 'shop-row__own', {}, t('ui.shop.owned', { count: num(owned) })),
      ];
    });
    row.classList.toggle('is-foreign', !usable);
    return row;
  }

  function backRow({ entryId, itemId, qty, price }: BuybackEntry): HTMLElement | null {
    const item = catalogItem(catalog, itemId);
    if (!item) return null;
    return rowOf(entryId, item, qty, price, () => [
      h(
        'span',
        'rl-chip',
        {},
        qty > 1 ? `${num(qty)} × ${num(price / qty)}` : t(`ui.inventory.rarity.${item.rarity}`),
      ),
    ]);
  }

  const pageBlock = (sign: Node, title: string, hint: string | null) =>
    h(
      'div',
      'rl-empty',
      {},
      sign,
      h('p', '', {}, title),
      hint !== null && h('small', '', {}, hint),
    );

  function goodsRows(): Kid[] {
    const { groups, nothingForMe, otherCount } = desk.goods;
    const own = groups.filter(({ title }) => title.key !== 'ui.shop.group_other');
    const other = groups.filter(({ title }) => title.key === 'ui.shop.group_other');
    const block = ({ title, wares }: (typeof groups)[number]) => [
      h('h4', 'shop-group', { role: 'presentation' }, t(title.key, title.params)),
      wares.map(wareRow),
    ];
    const more = h(
      'button',
      'shop-more',
      { type: 'button', 'aria-pressed': desk.showOther },
      lineIcon('eye'),
      desk.showOther ? t('ui.shop.only_mine') : t('ui.shop.show_other', { count: otherCount }),
    );
    more.addEventListener('click', () => desk.toggleOther());
    return [
      own.map(block),
      nothingForMe && pageBlock(leaf(), t('ui.shop.empty_class'), null),
      other.map(block),
      otherCount > 0 && more,
    ];
  }

  function drawPills(): void {
    const filters = desk.tab === 'back' ? [] : desk.filters;
    pills.hidden = filters.length === 0;
    const pill = (category: WareCategory | null) => {
      const button = h(
        'button',
        'rl-filter',
        { type: 'button', 'aria-pressed': desk.filter === category, 'data-filter': category ?? '' },
        t(`ui.shop.filter_${category ?? 'all'}`),
      );
      button.addEventListener('click', () => desk.setFilter(category));
      return button;
    };
    // The pressed pill is drawn again: the keyboard stays on it.
    const focused = pills.contains(document.activeElement);
    setKids(pills, filters.length > 0 && [pill(null), filters.map(pill)]);
    if (focused) pills.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  }

  /** Height of the view the rows were fitted to, 0 = not yet. */
  let fitted = 0;
  function fitRows(): void {
    const { clientHeight } = list;
    if (clientHeight === fitted || clientHeight === 0) return;
    fitted = clientHeight;
    setVars(list, { '--stretch': '0px' });
    if (list.scrollHeight <= clientHeight + 2) return;
    const views = [...rows.values()].map(({ element: row }) => row);
    const origin = list.offsetTop + list.clientTop;
    const tops = views.map((row) => row.offsetTop - origin);
    const extra = rowStretch(tops, views[0]?.offsetHeight ?? 0, clientHeight);
    setVars(list, { '--stretch': `${extra}px` });
  }

  function update(): void {
    fitRows();
    const picked = desk.rowPick;
    let roving = false;
    for (const [id, row] of rows) {
      row.update();
      const selected = id === picked;
      row.element.setAttribute('aria-selected', String(selected));
      const reachable: boolean = selected || (!roving && !rows.has(picked ?? ''));
      row.element.tabIndex = reachable ? 0 : -1;
      roving ||= reachable;
    }
    fade();
  }

  return {
    element,
    list,
    row: (id) => rows.get(id)?.element ?? null,
    update,
    rebuild() {
      rows.clear();
      drawPills();
      if (desk.tab === 'back') {
        const entries = desk.buybackEntries.map(backRow);
        setKids(
          list,
          entries.length > 0
            ? entries
            : pageBlock(
                lineIcon('undo'),
                t('ui.shop.empty_buyback'),
                t('ui.shop.empty_buyback_hint'),
              ),
        );
      } else setKids(list, goodsRows());
      list.classList.toggle('is-short', rows.size > 0 && rows.size <= SHORT_LIST);
      fitted = 0;
      update();
    },
  };
}
