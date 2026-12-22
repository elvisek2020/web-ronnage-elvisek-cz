import { INVENTORY_MUTATION_RATE_LIMIT } from '@ronnage/protocol';
import { describe, expect, it, vi } from 'vitest';
import { InventoryModel } from './inventory-model';
import { InventoryNet, type InventorySend } from './inventory-net';

const INSTANCE = '00000000-0000-4000-8000-000000000001';

function setup(options: { accept?: boolean; loaded?: boolean } = {}) {
  const sent: Array<[string, unknown]> = [];
  const send = vi.fn((type: string, payload: unknown) => {
    sent.push([type, payload]);
    return options.accept ?? true;
  }) as unknown as InventorySend;
  const model = new InventoryModel();
  if (options.loaded ?? true)
    model.applyFull({ revision: 1, bagSlots: 40, currency: 0, items: [] });
  let seq = 10;
  const commits: number[] = [];
  const movement = {
    next: vi.fn(() => seq + 1),
    commit: vi.fn((value: number) => {
      seq = value;
      commits.push(value);
    }),
  };
  let now = 0;
  const net = new InventoryNet({ send, model, movement, now: () => now });
  return { net, sent, model, movement, commits, setNow: (value: number) => (now = value) };
}

describe('InventoryNet', () => {
  it('sends one inventory request at a time (busy until the answer)', () => {
    const { net, sent, model } = setup();
    expect(net.equip(INSTANCE)).toBe(true);
    expect(net.busy).toBe(true);
    expect(net.use(INSTANCE)).toBe(false);
    model.clearBusy();
    expect(net.unequip('left_hand', 'bag:3')).toBe(true);
    model.clearBusy();
    expect(net.unequip('head')).toBe(true);
    model.clearBusy();
    expect(net.move('bag:1', 'bag:1')).toBe(false);
    expect(net.move('bag:1', 'bag:2')).toBe(true);
    model.clearBusy();
    expect(net.destroy(INSTANCE)).toBe(true);
    expect(sent).toEqual([
      ['item_equip', { instanceId: INSTANCE }],
      ['item_unequip', { slot: 'left_hand', toSlot: 'bag:3' }],
      ['item_unequip', { slot: 'head' }],
      ['item_move', { from: 'bag:1', to: 'bag:2' }],
      ['item_destroy', { instanceId: INSTANCE }],
    ]);
  });

  it('keeps within the server budget for bag and equipment changes (no request dropped)', () => {
    const { net, sent, model, setNow } = setup();
    const { burst, perSecond } = INVENTORY_MUTATION_RATE_LIMIT;
    let accepted = 0;
    for (let i = 0; i < burst + 3; i++) {
      if (net.move('bag:1', 'bag:2')) accepted += 1;
      model.clearBusy();
    }
    expect(accepted).toBe(burst - 1);
    expect(sent).toHaveLength(burst - 1);
    // Half a token later the bucket holds about 1.5: one more request, then none.
    setNow(500 / perSecond + 50);
    expect(net.equip(INSTANCE)).toBe(true);
    model.clearBusy();
    expect(net.equip(INSTANCE)).toBe(false);
    // Pickups are not part of the budget.
    expect(net.pickupNearest()).toBe(true);
  });

  it('frees the panel after the busy timeout and when the send failed', () => {
    const refused = setup({ accept: false });
    expect(refused.net.use(INSTANCE)).toBe(false);
    expect(refused.net.busy).toBe(false);
    const { net, setNow } = setup();
    net.use(INSTANCE);
    setNow(60_000);
    expect(net.busy).toBe(false);
    expect(setup({ loaded: false }).net.equip(INSTANCE)).toBe(false);
  });

  it('picks up with a seq from the movement counter, committed only after a send', () => {
    const { net, sent, commits, movement } = setup();
    expect(net.pickupAt(42)).toBe(true);
    expect(net.pickupNearest()).toBe(true);
    expect(sent).toEqual([
      ['loot_pickup', { lootId: 42, seq: 11 }],
      ['loot_pickup_nearest', { seq: 12 }],
    ]);
    expect(commits).toEqual([11, 12]);
    expect(net.pickupAt(-1)).toBe(false);
    movement.next.mockReturnValueOnce(null as unknown as number);
    expect(net.pickupNearest()).toBe(false);
    const refused = setup({ accept: false });
    expect(refused.net.pickupAt(3)).toBe(false);
    expect(refused.commits).toEqual([]);
  });

  it('never blocks pickups while an inventory request waits', () => {
    const { net, sent } = setup();
    net.equip(INSTANCE);
    expect(net.pickupNearest()).toBe(true);
    expect(sent.map(([type]) => type)).toEqual(['item_equip', 'loot_pickup_nearest']);
  });
});
