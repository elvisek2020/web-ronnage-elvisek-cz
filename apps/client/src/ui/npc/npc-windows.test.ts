/** A double click or a double press on „Obchod“: its second half meets the window that came up in between. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InventoryModel } from '../../inventory/inventory-model';
import { TEST_ITEM_CATALOG } from '../../inventory/item-catalog';
import { MutationBudget } from '../../inventory/mutation-budget';
import { closePage, dispatch, openPage, type TraceElement } from '../../testing/fake-browser';
import { createNpcWindows } from './npc-windows';

const npcId = 'npc.x';
const itemId = Object.keys(TEST_ITEM_CATALOG.items)[0]!;

function setup() {
  const page = openPage({ now: new Date('2026-12-24T12:00:00Z') });
  const slot = page.hud;
  const model = new InventoryModel();
  model.applyFull({ revision: 1, bagSlots: 40, currency: 5000, items: [] });
  const sent: string[] = [];
  const windows = createNpcWindows({
    ...{ t: (key: string) => key, guide: null, catalog: TEST_ITEM_CATALOG, model },
    slot: slot as never,
    inventory: { equip: () => true, busy: false },
    budget: new MutationBudget(),
    send: (type) => sent.push(type) > 0,
    movement: { next: () => 1, commit() {} },
    world: { layer: { setWalkingTo() {}, gesture() {} }, conversation() {} },
    talkBox: () => null,
    buyer: () => ({ classId: 'class.warden', level: 20, gold: 5000, mainStat: 'patk' }),
    ...{ notice() {}, viewChanged() {}, began() {}, ended() {} },
    sounds: { open() {}, close() {}, coins() {} },
    keysEnabled: () => true,
    ...{ confirms: () => false, confirmKey: () => null, quests: () => null },
  });
  windows.controller.onDialogue({ npcId, node: 'first', textKey: 'words', options: [] });
  const key = (name: string) =>
    dispatch(document.activeElement as unknown as TraceElement, 'keydown', {
      ...{ key: name, code: name, repeat: false, isComposing: false },
    });
  return { slot, windows, sent, key };
}
const click = (at: TraceElement, detail: number) => dispatch(at, 'click', { button: 0, detail });

describe('the rest of a double click that opened the window', () => {
  afterEach(closePage);

  it('buys nothing in the shop, a double click there does', () => {
    const { slot, windows, sent } = setup();
    const offers = [{ itemId, price: 1 }];
    windows.controller.onShopOpen({ npcId, shopId: 'shop.x', nameKey: 'x', offers, buyback: [] });
    const row = () => slot.querySelector('.shop-row') as TraceElement;
    // The thing the shop opens on may be the one under the pointer.
    expect(row().getAttribute('aria-selected')).toBe('true');
    click(row(), 2);
    expect(sent).toEqual([]);
    click(row(), 1);
    click(row(), 2);
    expect(sent).toEqual(['shop_buy']);
    windows.destroy();
  });

  it('so does the second of two quick presses of Enter', () => {
    const { slot, windows, sent, key } = setup();
    const offers = [{ itemId, price: 1 }];
    windows.controller.onShopOpen({ npcId, shopId: 'shop.x', nameKey: 'x', offers, buyback: [] });
    expect(slot.querySelector('.shop-row')?.getAttribute('aria-selected')).toBe('true');
    vi.advanceTimersByTime(200);
    // Used up: neither the browser nor the world gets it.
    expect([key('Enter').defaultPrevented, sent]).toEqual([true, []]);
    vi.advanceTimersByTime(60);
    key('Enter');
    expect(sent).toEqual(['shop_buy']);
    windows.destroy();
  });
});
