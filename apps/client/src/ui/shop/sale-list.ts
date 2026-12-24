/**
 * M4.18 (docs/milestones/M4.18.md §10): the sale list on the leaf of the trade window: quick picks by kind, one line per
 * thing with its pieces, one sum and one gold button. Built once and then updated, so the focus and the scroll stay
 * while things go in and out by the bag beside it. It decides nothing (`shop/shop-desk.ts`).
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { rarityColor } from '../../inventory/loot-model';
import type { ShopDesk, ShopPage } from '../../shop/shop-desk';
import { isPrecious, SALE_KINDS, type SaleLine, type Text } from '../../shop/shop-model';
import {
  coin,
  focusOn,
  h,
  itemSlot,
  lineIcon,
  num,
  paper,
  primaryButton,
  questMark,
  scrollFade,
  setKids,
  setOff,
  setRarity,
  setText,
  textButton,
  type PrimaryButton,
} from '../ledger';

/** Rare things the question names before it only counts them. */
const MAX_NAMED = 2;

export interface SaleListOptions {
  t: Translate;
  catalog: ItemCatalog;
  desk: ShopDesk;
  enterKey: string;
  /** The key that takes a thing in with a click („Ctrl“, „Cmd“). */
  modifier: string;
  act: () => void;
  cancel: () => void;
  say: (text: Text) => string;
  nameOf: (item: ItemCatalogEntry) => string;
  seal: HTMLElement;
}

type SalePage = Extract<ShopPage, { kind: 'sale' }>;

export interface SaleList {
  readonly paper: HTMLElement;
  readonly primary: PrimaryButton;
  readonly cancel: HTMLButtonElement;
  update(page: SalePage): void;
}

interface Row {
  element: HTMLElement;
  out: HTMLButtonElement;
  update(line: SaleLine): void;
}

export function createSaleList(options: SaleListOptions): SaleList {
  const { t, catalog, desk } = options;

  const picks = SALE_KINDS.map((kind) => {
    const button = h(
      'button',
      'sale-pick',
      { type: 'button', 'aria-pressed': false, 'data-kind': kind },
      t(`ui.sale.pick_${kind}`),
    );
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') !== 'true') desk.togglePick(kind);
    });
    return { kind, button };
  });
  const none = h('button', 'sale-pick sale-pick--none', { type: 'button' }, t('ui.sale.clear'));
  none.addEventListener('click', () => {
    if (none.getAttribute('aria-disabled') !== 'true') desk.clearSale();
  });

  const list = h('ul', 'sale-list', { 'aria-label': t('ui.sale.title') });
  const fade = scrollFade(list);
  const empty = h(
    'div',
    'sale-empty',
    {},
    h('p', '', {}, t('ui.sale.empty')),
    h('small', '', {}, t('ui.sale.hint', { key: options.modifier })),
  );
  const count = h('dt');
  const total = h('dd');
  const why = h('p', 'deal-why', { role: 'status' });
  const primary = primaryButton(options.enterKey, options.act);
  const cancel = textButton('ink', options.cancel, t('ui.shop.cancel'));

  function buildRow({ entry, item, quest }: SaleLine): Row {
    const id = entry.instanceId;
    const name = options.nameOf(item);
    let line: SaleLine | null = null;
    const step = (key: string, sign: string, by: number) => {
      const button = h('button', '', { type: 'button', 'aria-label': `${t(key)}: ${name}` }, sign);
      button.addEventListener('click', () => {
        if (button.getAttribute('aria-disabled') !== 'true' && line) {
          desk.setSaleQty(id, line.qty + by);
        }
      });
      return button;
    };
    const less = step('ui.shop.qty_less', '−', -1);
    const more = step('ui.shop.qty_more', '+', 1);
    const input = h('input', '', {
      type: 'text',
      inputmode: 'numeric',
      autocomplete: 'off',
      maxlength: 4,
      'aria-label': `${t('ui.shop.qty')}: ${name}`,
    });
    // Written when it is done, not while typing: „1“ on the way to „12“ would already change the sum.
    input.addEventListener('change', () => {
      const pieces = Number.parseInt(input.value, 10);
      if (pieces >= 1) desk.setSaleQty(id, pieces);
      else if (line) input.value = String(line.qty);
    });
    const of = h('span', 'sale-row__of');
    const all = h('button', 'sale-row__all', { type: 'button' }, t('ui.sale.all'));
    // Never hidden: the focus would fall to the page and the next Enter would sell the whole list.
    all.addEventListener('click', () => {
      if (all.getAttribute('aria-disabled') !== 'true' && line) desk.setSaleQty(id, line.max);
    });
    const pieces = h('div', 'sale-row__qty', {}, less, input, more, of, all);
    const sum = h('span');
    const out = h(
      'button',
      'sale-row__out',
      {
        type: 'button',
        'aria-label': `${t('ui.sale.unmark')}: ${name}`,
        title: t('ui.sale.unmark'),
      },
      lineIcon('close'),
    );
    out.addEventListener('click', () => desk.toggleInSale(id));
    const element = h(
      'li',
      'sale-row',
      { 'data-instance': id },
      itemSlot(item),
      h(
        'div',
        'sale-row__text',
        {},
        h(
          'b',
          '',
          { title: name },
          // The colour of the frame is not the only sign of a rare thing.
          isPrecious(item) && h('i', 'sale-row__rare', { 'aria-hidden': true }, '◆'),
          isPrecious(item) &&
            h('span', 'rl-sr', {}, `${t(`ui.shop.rarity_thing.${item.rarity}`)}: `),
          name,
        ),
        pieces,
      ),
      h('span', 'sale-row__sum', {}, sum, coin()),
      out,
    );
    setRarity(element, rarityColor(catalog, item.rarity));
    return {
      element,
      out,
      update(next) {
        line = next;
        const { qty, max, total: value } = next;
        pieces.hidden = next.entry.qty <= 1;
        if (document.activeElement !== input) input.value = String(qty);
        setOff(less, qty <= 1);
        setOff(more, qty >= max);
        const kept = next.entry.qty - max;
        setKids(
          of,
          t('ui.sale.of', { total: next.entry.qty }),
          kept > 0 && quest !== null && questMark('side'),
        );
        of.title = kept > 0 && quest !== null ? t('ui.sale.kept', { count: kept, quest }) : '';
        setOff(all, qty >= max);
        setText(sum, num(value));
      },
    };
  }

  const rows = new Map<string, Row>();
  let order = '';
  function drawRows(lines: readonly SaleLine[]): void {
    const ids = lines.map(({ entry }) => entry.instanceId);
    if (ids.join() !== order) {
      const before = order === '' ? [] : order.split(',');
      const focused = before.findIndex((id) =>
        rows.get(id)?.element.contains(document.activeElement),
      );
      order = ids.join();
      for (const id of rows.keys()) if (!ids.includes(id)) rows.delete(id);
      for (const line of lines) {
        if (!rows.has(line.entry.instanceId)) rows.set(line.entry.instanceId, buildRow(line));
      }
      setKids(
        list,
        ids.map((id) => rows.get(id)?.element),
      );
      // The line under the keyboard went away: the next one takes over, never the gold button.
      if (focused >= 0 && !list.contains(document.activeElement)) {
        const next = ids[Math.min(focused, ids.length - 1)];
        focusOn((next !== undefined && rows.get(next)?.out) || picks[0]?.button);
      }
    }
    for (const line of lines) rows.get(line.entry.instanceId)?.update(line);
  }

  /** Names what is rare: the list may be longer than the leaf. */
  function askText(rare: readonly SaleLine[]): string {
    const all = [...new Set(rare.map(({ item }) => options.nameOf(item)))];
    const names = all.slice(0, MAX_NAMED).join(', ');
    const count = all.length - MAX_NAMED;
    return count > 0
      ? t('ui.sale.confirm_more', { names, count })
      : t('ui.sale.confirm', { names });
  }

  const sheet = paper(
    'deal-paper has-no-aim deal-paper--sale',
    h('p', 'deal-kind', {}, t('ui.sale.title')),
    h(
      'div',
      'sale-picks',
      { role: 'group', 'aria-label': t('ui.sale.pick') },
      picks.map(({ button }) => button),
      none,
    ),
    list,
    empty,
    h('dl', 'deal-sum', {}, h('div', 'deal-sum__total', {}, count, total)),
    why,
    h('div', 'deal-actions', {}, primary.element, cancel),
    options.seal,
  );
  sheet.dataset.testid = 'sale-list';

  return {
    paper: sheet,
    primary,
    cancel,
    update({ lines, sum, picks: state }) {
      const { ask, busy, note } = desk;
      for (const { kind, button } of picks) {
        const pick = state.find((entry) => entry.kind === kind);
        button.setAttribute('aria-pressed', pick?.part ? 'mixed' : String(pick?.on === true));
        setOff(button, !pick || pick.count === 0);
      }
      setOff(none, lines.length === 0);
      drawRows(lines);
      list.hidden = lines.length === 0;
      empty.hidden = lines.length > 0;
      setText(count, t('ui.sale.count', { count: lines.length }));
      setKids(total, h('span', '', {}, `+ ${num(sum)}`), coin());
      const rare = lines.filter(({ item }) => isPrecious(item));
      const first = ask !== null && !why.classList.contains('is-ask') ? rare[0] : undefined;
      const words =
        ask !== null
          ? `${askText(rare)} ${t('ui.sale.sum', { count: lines.length, amount: sum })}.`
          : note
            ? options.say(note)
            : '';
      why.classList.toggle('is-ask', ask !== null);
      why.classList.toggle('is-poor', ask === null && note !== null);
      setText(why, words);
      setOff(cancel, busy);
      if (busy) primary.set({ text: t('ui.shop.saving'), busy: true });
      else if (lines.length === 0) primary.set({ text: t('ui.shop.junk_nothing'), off: true });
      else primary.set({ text: t('ui.sale.sell'), money: sum, keyless: ask !== null });
      // Last: the question above has just taken room from the list.
      if (first) rows.get(first.entry.instanceId)?.element.scrollIntoView({ block: 'center' });
      fade();
    },
  };
}
