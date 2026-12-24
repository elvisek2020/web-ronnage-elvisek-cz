/**
 * M4.18: the sale list as elements (fake document): „vše“ never leaves the focus on the page, a quick pick shows a part
 * of its kind, and the question names the rare things.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageParams } from '../../i18n/translator';
import { SHOP_CATALOG, WARDEN, bagOf, offersOf, uid } from '../../shop/shop-fixture';
import { ShopDesk } from '../../shop/shop-desk';
import type { ShopRequest } from '../../shop/shop-net';
import {
  byAttr,
  byClass,
  FakeElement,
  find,
  findAll,
  installFakeDocument,
} from '../admin/test-dom';
import { createSaleList } from './sale-list';

const t = (key: string, params?: MessageParams) =>
  params ? `${key}(${Object.values(params).join('|')})` : key;

const scrolled = vi.fn();
beforeEach(() => {
  installFakeDocument();
  vi.stubGlobal('HTMLOListElement', class {});
  Object.assign(FakeElement.prototype, { scrollIntoView: scrolled });
  scrolled.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(bag: Parameters<typeof bagOf>[0]) {
  const requests: ShopRequest[] = [];
  const desk: ShopDesk = new ShopDesk({
    catalog: SHOP_CATALOG,
    model: bagOf(bag, {}, 100),
    start: (request) => requests.push(request) > 0,
    busy: () => false,
    buyer: () => WARDEN,
    needed: { questFor: () => null, pieces: () => 0 },
    className: (id) => id,
    maxBuyQty: 99,
    confirmPriceShare: 0.5,
    changed: () => draw(),
    committed: () => undefined,
  });
  const list = createSaleList({
    t,
    catalog: SHOP_CATALOG,
    desk,
    enterKey: 'Enter',
    modifier: 'Ctrl',
    act: () => desk.act(),
    cancel: () => desk.closeSale(),
    say: ({ key }) => key,
    nameOf: ({ id }) => id,
    seal: new FakeElement('div') as unknown as HTMLElement,
  });
  const draw = () => {
    if (desk.page.kind === 'sale') list.update(desk.page);
  };
  desk.open(offersOf('vest'), [], true);
  desk.openSale();
  const root = list.paper as unknown as FakeElement;
  return { desk, requests, root, node: (name: string) => find(root, byClass(name)) };
}

describe('sale list (M4.18)', () => {
  it('„vše“ stays in its place and only goes off, so the next Enter is never a sale', () => {
    const { desk, root, requests, node } = setup([['pelt', 9]]);
    desk.setSaleQty(uid(1), 4);
    const all = node('sale-row__all');
    expect(all.getAttribute('aria-disabled')).not.toBe('true');
    all.focus();
    all.click();
    expect([all.hidden, all.getAttribute('aria-disabled')]).toEqual([false, 'true']);
    expect(root.contains(document.activeElement as unknown as FakeElement)).toBe(true);
    all.click();
    expect(requests).toEqual([]);
  });

  it('a kind of which only a part is in shows a dash', () => {
    const { desk, root } = setup([['pelt', 9]]);
    const pick = find(root, byAttr('data-kind', 'materials'));
    expect(pick.getAttribute('aria-pressed')).toBe('true');
    desk.setSaleQty(uid(1), 4);
    expect(pick.getAttribute('aria-pressed')).toBe('mixed');
  });

  it('the question names the rare things and shows the first of them', () => {
    const { desk, root, node, requests } = setup([
      ['pelt', 9],
      ['silk_gloves', 1],
    ]);
    desk.toggleInSale(uid(2));
    expect(findAll(root, byClass('sale-row__rare'))).toHaveLength(1);
    desk.act();
    expect(node('deal-why').textContent).toContain('ui.sale.confirm(item.silk_gloves)');
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(requests).toEqual([]);
  });
});
