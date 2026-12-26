/** A double click or a double press on „Obchod“ or „Úschova“: its second half meets the window that came up in between. And when a greeting is read. */
import type { InventoryItemView } from '@ronnage/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InventoryModel } from '../../inventory/inventory-model';
import { TEST_ITEM_CATALOG } from '../../inventory/item-catalog';
import { MutationBudget } from '../../inventory/mutation-budget';
import { NO_DIALOGUE_EXTENSION, NO_NEEDED_ITEMS, type DialogueHost } from '../../npc/contracts';
import { closePage, dispatch, openPage, type TraceElement } from '../../testing/fake-browser';
import { createNpcWindows } from './npc-windows';

const npcId = 'npc.x';
const itemId = Object.keys(TEST_ITEM_CATALOG.items)[0]!;

function setup(items: InventoryItemView[] = [], speaksFirst = false) {
  const page = openPage({ now: new Date('2026-12-24T12:00:00Z') });
  const slot = page.hud;
  const model = new InventoryModel();
  model.applyFull({ revision: 1, bagSlots: 40, currency: 5000, items });
  const sent: string[] = [];
  const told: string[] = [];
  let talk: DialogueHost | null = null;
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
    ...{ notice() {}, viewChanged() {}, ended() {} },
    began: (who, textKey) => told.push(`began ${who} ${textKey}`),
    greeted: (who, textKey) => told.push(`read ${who} ${textKey}`),
    sounds: { open() {}, close() {}, coins() {} },
    keysEnabled: () => true,
    ...{ confirms: () => false, confirmKey: () => null },
    quests: () => ({
      extension: {
        ...NO_DIALOGUE_EXTENSION,
        speaksFirst: () => speaksFirst,
        attach: (_npcId, host) => ((talk = host), () => {}),
      },
      needed: NO_NEEDED_ITEMS,
    }),
  });
  windows.controller.onDialogue({ npcId, node: 'first', textKey: 'words', options: [] });
  const key = (name: string) =>
    dispatch(document.activeElement as unknown as TraceElement, 'keydown', {
      ...{ key: name, code: name, repeat: false, isComposing: false },
    });
  return { slot, windows, sent, key, told, host: () => talk! };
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

  it('reaches no window of another feature, however long the hand goes on', () => {
    const { slot, windows } = setup();
    const heard = vi.fn();
    windows.registerView({
      id: 'chest',
      mount(into) {
        const element = document.createElement('div');
        const cell = document.createElement('button');
        element.append(cell);
        element.addEventListener('click', ({ detail }) => void heard(detail));
        into.append(element);
        return element;
      },
      unmount() {},
      ...{ key: () => 'pass', escape: () => false, focusBag() {} },
    });
    windows.showView('chest', npcId);
    const cell = slot.querySelector('button') as TraceElement;
    for (const detail of [2, 3, 4]) click(cell, detail);
    expect(heard).not.toHaveBeenCalled();
    for (const detail of [1, 2, 0]) click(cell, detail);
    expect(heard.mock.calls).toEqual([[1], [2], [0]]);
    windows.destroy();
  });
});

describe('a long press of a finger in the shop', () => {
  afterEach(closePage);

  it('sells nothing, the right button of the mouse does', () => {
    const { slot, windows, sent } = setup([{ instanceId: 'i-1', itemId, qty: 1, slot: 'bag:0' }]);
    windows.controller.onShopOpen({
      ...{ npcId, shopId: 'shop.x', nameKey: 'x', offers: [], buyback: [] },
    });
    const cell = slot.querySelector('.shop-bag [data-index="0"]') as TraceElement;
    dispatch(cell, 'contextmenu', { button: 2, pointerType: 'touch' });
    expect(sent).toEqual([]);
    dispatch(cell, 'contextmenu', { button: 2, pointerType: 'mouse' });
    expect(sent).toEqual(['shop_sell']);
    windows.destroy();
  });
});

describe('the greeting and what is read', () => {
  afterEach(closePage);

  it('is read at once, or behind the words of a quest that come first; then whole, and once', () => {
    const plain = setup();
    expect(plain.told).toEqual([`began ${npcId} words`, `read ${npcId} words`]);
    plain.windows.destroy();
    closePage();
    const { slot, windows, told, host } = setup([], true);
    expect(told.splice(0)).toEqual([`began ${npcId} words`]);
    const page = () => host().openPage(document.createElement('div'), () => false);
    page();
    host().closePage();
    expect(told.splice(0)).toEqual([`read ${npcId} words`]);
    expect(slot.querySelector('.dlg-text')?.textContent).toBe('words');
    page();
    host().closePage();
    expect(told).toEqual([]);
    windows.destroy();
  });
});
