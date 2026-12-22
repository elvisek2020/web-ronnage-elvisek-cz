/**
 * M4.10 (docs/milestones/M4.10.md §8.3, ADR 0036): item slots of the action bar – count, first
 * stack, greyed at 0, the shared cooldown sweep – and the bar model with item entries for any slot
 * count (M4.9 grows the bar to 10).
 */
import { describe, expect, it } from 'vitest';
import type { HotbarEntry } from '@ronnage/protocol';
import type { InventoryEntry } from '../inventory/inventory-model';
import { TEST_ITEM_CATALOG } from '../inventory/item-catalog';
import { TEST_SKILL_CATALOG } from '../skills/catalog';
import {
  actionBarModel,
  initialActionBarState,
  slotTooltipText,
  type ActionBarState,
} from './action-bar';
import { decodeDragPayload, dropMessages, encodeDragPayload } from './hotbar-drag';
import {
  firstStackOf,
  hotbarEntryOfItem,
  isUsableItem,
  ITEM_COOLDOWN_KEY,
  itemCountOf,
  itemSlotModel,
} from './hotbar-item-slot';

const DRAUGHT = 'item.test_draught';
const item = (slot: string, qty: number, itemId = DRAUGHT, instanceId = slot): InventoryEntry => ({
  instanceId: `i-${instanceId}`,
  itemId,
  qty,
  slot,
});
const bag: InventoryEntry[] = [
  item('bag:7', 3),
  item('bag:2', 5),
  item('equip:right_hand', 1, 'item.test_club'),
  item('bag:0', 1, 'item.test_club'),
];

describe('hotbar item slot model', () => {
  it('only usable items may go on the bar', () => {
    expect(isUsableItem(TEST_ITEM_CATALOG, DRAUGHT)).toBe(true);
    expect(isUsableItem(TEST_ITEM_CATALOG, 'item.test_club')).toBe(false);
    expect(isUsableItem(TEST_ITEM_CATALOG, 'item.unknown')).toBe(false);
    expect(isUsableItem(null, DRAUGHT)).toBe(false);
    expect(hotbarEntryOfItem(TEST_ITEM_CATALOG, DRAUGHT)).toEqual({ type: 'item', id: DRAUGHT });
    expect(hotbarEntryOfItem(TEST_ITEM_CATALOG, 'item.test_cap')).toBeNull();
  });

  it('counts every bag stack of the template, never equipment, and finds the first stack', () => {
    expect(itemCountOf(bag, DRAUGHT)).toBe(8);
    expect(itemCountOf(bag, 'item.test_club')).toBe(1);
    expect(firstStackOf(bag, DRAUGHT)?.slot).toBe('bag:2');
    expect(firstStackOf(bag, 'item.test_club')?.slot).toBe('bag:0');
    expect(firstStackOf([item('equip:right_hand', 1)], DRAUGHT)).toBeNull();
    expect(firstStackOf([], DRAUGHT)).toBeNull();
  });

  it('a slot with none left is greyed out but keeps the entry; dead disables it', () => {
    const context = { items: bag, catalog: TEST_ITEM_CATALOG };
    expect(itemSlotModel(DRAUGHT, context, null, false)).toMatchObject({
      icon: 'potion_red',
      nameKey: 'item.test_draught.name',
      count: 8,
      firstInstanceId: 'i-bag:2',
      disabled: false,
      sweep: null,
    });
    expect(
      itemSlotModel(DRAUGHT, { items: [], catalog: TEST_ITEM_CATALOG }, null, false),
    ).toMatchObject({
      count: 0,
      firstInstanceId: null,
      disabled: true,
    });
    expect(itemSlotModel(DRAUGHT, context, null, true).disabled).toBe(true);
    // Unknown item (catalog changed): junk icon, never usable.
    expect(itemSlotModel('item.gone', context, null, false)).toMatchObject({
      icon: 'junk',
      nameKey: null,
      disabled: true,
    });
  });

  it('shows the shared item cooldown as a sweep with whole seconds', () => {
    const view = itemSlotModel(
      DRAUGHT,
      { items: bag, catalog: TEST_ITEM_CATALOG },
      { remainingMs: 2500, totalMs: 10_000 },
      false,
    );
    expect(view.sweep).toEqual({ fraction: 0.25, seconds: 3 });
  });
});

describe('action bar with item entries (any slot count)', () => {
  const entries = (count: number): (HotbarEntry | null)[] => {
    const list: (HotbarEntry | null)[] = Array.from({ length: count }, () => null);
    list[0] = { type: 'action', id: 'attack' };
    list[count - 1] = { type: 'item', id: DRAUGHT };
    return list;
  };
  const state = (patch: Partial<ActionBarState>): ActionBarState => ({
    ...initialActionBarState('melee'),
    catalog: TEST_SKILL_CATALOG,
    items: { items: bag, catalog: TEST_ITEM_CATALOG },
    ...patch,
  });

  for (const count of [5, 10]) {
    it(`maps an item entry on slot ${count} of ${count}`, () => {
      const slots = actionBarModel(
        state({
          entries: entries(count),
          slotKeys: Array.from({ length: count }, (_, i) => String((i + 1) % 10)),
        }),
      );
      expect(slots).toHaveLength(count);
      const last = slots[count - 1];
      expect(last).toMatchObject({
        index: count,
        kind: 'item',
        labelKey: 'item.test_draught.name',
        keyHint: String(count % 10),
        disabled: false,
        sweep: null,
      });
      expect(last?.item?.count).toBe(8);
    });
  }

  it('greys out at 0, keeps the entry and uses the item cooldown key', () => {
    const slots = actionBarModel(
      state({
        entries: entries(5),
        items: { items: [], catalog: TEST_ITEM_CATALOG },
        cooldowns: { [ITEM_COOLDOWN_KEY]: { remainingMs: 4000, totalMs: 10_000 } },
      }),
    );
    expect(slots[4]).toMatchObject({ kind: 'item', disabled: true });
    expect(slots[4]?.item?.count).toBe(0);
    expect(slots[4]?.sweep).toEqual({ kind: 'cooldown', fraction: 0.4, seconds: 4 });
    // Skill slots never read the item cooldown.
    expect(slots[0]?.sweep).toBeNull();
  });

  it('without an inventory context an item slot shows no stock (M4.9 states stay valid)', () => {
    const slots = actionBarModel({ ...state({ entries: entries(5) }), items: undefined });
    expect(slots[4]).toMatchObject({ kind: 'item', disabled: true });
  });

  it('tooltip names the item, the count and the clear hint', () => {
    const model = actionBarModel(state({ entries: entries(5) }))[4];
    if (!model) throw new Error('slot');
    const t = (key: string, params?: Record<string, string | number>) =>
      params ? `${key}${JSON.stringify(params)}` : key;
    const text = slotTooltipText(model, TEST_SKILL_CATALOG, t);
    expect(text.split('\n')).toEqual([
      'ui.hotbar_item.tooltip_use{"item":"item.test_draught.name"}',
      'ui.hotbar_item.count_title{"count":8}',
      'ui.skills.slot_clear_hint',
    ]);
  });
});

describe('drag payload with an item entry', () => {
  it('round-trips and becomes one hotbar_set', () => {
    const payload = { kind: 'entry', entry: { type: 'item', id: DRAUGHT } } as const;
    const decoded = decodeDragPayload(encodeDragPayload(payload), 10);
    expect(decoded).toEqual(payload);
    const bar: (HotbarEntry | null)[] = [null, null, null];
    expect(dropMessages(bar, 1, payload)).toEqual([
      { slot: 1, entry: { type: 'item', id: DRAUGHT } },
    ]);
    // The currency id is never an item entry.
    expect(
      decodeDragPayload(
        encodeDragPayload({ kind: 'entry', entry: { type: 'item', id: 'currency.gold' } as never }),
        10,
      ),
    ).toBeNull();
  });
});
