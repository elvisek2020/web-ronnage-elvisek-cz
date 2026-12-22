import { describe, expect, it, vi } from 'vitest';
import { BUSY_TIMEOUT_MS, InventoryModel, bagIndexOf, equipNameOf } from './inventory-model';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const club = { slot: 'equip:right_hand', instanceId: id(1), itemId: 'item.test_club', qty: 1 };
const draught = { slot: 'bag:0', instanceId: id(2), itemId: 'item.test_draught', qty: 3 };

function loaded(): InventoryModel {
  const model = new InventoryModel();
  model.applyFull({ revision: 7, bagSlots: 40, currency: 50, items: [club, draught] });
  return model;
}

describe('slot keys', () => {
  it('parses bag and paper-doll keys', () => {
    expect(bagIndexOf('bag:12')).toBe(12);
    expect(bagIndexOf('bag:012')).toBeNull();
    expect(bagIndexOf('equip:head')).toBeNull();
    expect(equipNameOf('equip:head')).toBe('head');
    expect(equipNameOf('bag:1')).toBeNull();
  });
});

describe('InventoryModel', () => {
  it('replaces everything with a full message', () => {
    const model = loaded();
    expect(model.loaded).toBe(true);
    expect(model.revision).toBe(7);
    expect(model.currency).toBe(50);
    expect(model.usedBagSlots).toBe(1);
    expect(model.equipped('right_hand')).toEqual(club);
    expect(model.byInstance(id(2))).toEqual(draught);
    expect(model.firstFreeBagSlot()).toBe('bag:1');
    model.applyFull({ revision: 9, bagSlots: 40, currency: 0, items: [] });
    expect(model.entries()).toEqual([]);
    expect(model.revision).toBe(9);
  });

  it('applies the next revision only (removed first, then upserted, currency)', () => {
    const model = loaded();
    const listener = vi.fn();
    model.subscribe(listener);
    expect(
      model.applyDelta({
        revision: 8,
        reason: 'unequip',
        upserted: [{ ...club, slot: 'bag:1' }],
        removed: ['equip:right_hand'],
      }),
    ).toBe('applied');
    expect(model.equipped('right_hand')).toBeUndefined();
    expect(model.at('bag:1')?.itemId).toBe('item.test_club');
    expect(
      model.applyDelta({ revision: 9, reason: 'loot', upserted: [], removed: [], currency: 75 }),
    ).toBe('applied');
    expect(model.currency).toBe(75);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('keeps out stale deltas and gaps, and everything before the first full message', () => {
    const fresh = new InventoryModel();
    expect(
      fresh.applyDelta({ revision: 1, reason: 'loot', upserted: [draught], removed: [] }),
    ).toBe('not_loaded');
    expect(fresh.entries()).toEqual([]);
    const model = loaded();
    expect(
      model.applyDelta({ revision: 7, reason: 'move', upserted: [], removed: ['bag:0'] }),
    ).toBe('stale');
    expect(
      model.applyDelta({ revision: 10, reason: 'move', upserted: [], removed: ['bag:0'] }),
    ).toBe('gap');
    expect(model.at('bag:0')).toEqual(draught);
    expect(model.revision).toBe(7);
  });

  it('is busy from a request until an answer or the timeout', () => {
    const model = loaded();
    model.markBusy(1000);
    expect(model.isBusy(1000)).toBe(true);
    expect(model.isBusy(1000 + BUSY_TIMEOUT_MS - 1)).toBe(true);
    expect(model.isBusy(1000 + BUSY_TIMEOUT_MS)).toBe(false);
    model.markBusy(2000);
    model.applyDelta({ revision: 8, reason: 'move', upserted: [], removed: [] });
    expect(model.isBusy(2001)).toBe(false);
    model.markBusy(3000);
    model.clearBusy();
    expect(model.isBusy(3001)).toBe(false);
    model.markBusy(4000);
    model.applyDelta({ revision: 20, reason: 'move', upserted: [], removed: [] });
    expect(model.isBusy(4001)).toBe(false);
  });

  it('forgets everything on reset', () => {
    const model = loaded();
    model.reset();
    expect(model.loaded).toBe(false);
    expect(model.entries()).toEqual([]);
    expect(model.snapshot().size).toBe(0);
  });
});
