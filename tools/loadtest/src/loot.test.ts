/** M5 (docs/milestones/M5.md §7): the looting state machine of a bot (`--loot`). */
import { describe, expect, it } from 'vitest';
import { LOOT_TIMING, LootController, addLootCounters, emptyLootCounters } from './loot';

const T0 = 1_000_000;

describe('LootController', () => {
  it('does nothing without --loot', () => {
    const loot = new LootController(false);
    loot.onKill(T0);
    expect(loot.tick(T0 + 10_000, false)).toBe(false);
    expect(loot.counters.sent).toBe(0);
  });

  it('after a kill: first pickup after the delay, then at most one per interval', () => {
    const loot = new LootController(true, 'currency.gold');
    expect(loot.tick(T0, false)).toBe(false);
    loot.onKill(T0);
    expect(loot.tick(T0 + LOOT_TIMING.firstDelayMs - 1, false)).toBe(false);
    expect(loot.tick(T0 + LOOT_TIMING.firstDelayMs, false)).toBe(true);
    expect(loot.busy).toBe(true);
    // Waiting for the answer: no second pickup.
    expect(loot.tick(T0 + LOOT_TIMING.firstDelayMs + 2_000, false)).toBe(false);
    loot.onInventory(1);
    loot.onDelta({
      revision: 2,
      reason: 'loot',
      upserted: [],
      removed: [],
      currency: 3,
      gained: [{ itemId: 'currency.gold', qty: 3 }],
    });
    expect(loot.busy).toBe(false);
    const t1 = T0 + LOOT_TIMING.firstDelayMs + 2_000;
    expect(loot.tick(t1, false)).toBe(true);
    loot.onDelta({
      revision: 3,
      reason: 'loot',
      upserted: [{ slot: 'bag:4', instanceId: 'x', itemId: 'item.wolf_pelt', qty: 2 }],
      removed: [],
      gained: [{ itemId: 'item.wolf_pelt', qty: 2 }],
    });
    expect(loot.tick(t1 + LOOT_TIMING.intervalMs - 1, false)).toBe(false);
    expect(loot.tick(t1 + LOOT_TIMING.intervalMs, false)).toBe(true);
    loot.onLootRejected('nothing_nearby');
    // nothing_nearby ends the pickups of this kill.
    expect(loot.tick(t1 + 10 * LOOT_TIMING.intervalMs, false)).toBe(false);
    expect(loot.counters).toMatchObject({
      sent: 3,
      picked: 2,
      items: 2,
      currency: 3,
      rejected: { nothing_nearby: 1 },
      inventories: 1,
      deltas: 2,
      gaps: 0,
    });
  });

  it('stops after the attempts per kill and counts unanswered pickups', () => {
    const loot = new LootController(true);
    loot.onKill(T0);
    let now = T0 + LOOT_TIMING.firstDelayMs;
    let sent = 0;
    for (let i = 0; i < 20; i++) {
      if (loot.tick(now, false)) sent++;
      now += LOOT_TIMING.answerTimeoutMs;
    }
    expect(sent).toBe(LOOT_TIMING.attemptsPerKill);
    expect(loot.counters.unanswered).toBe(LOOT_TIMING.attemptsPerKill);
    expect(loot.busy).toBe(false);
  });

  it('a dead bot drops its pending pickups', () => {
    const loot = new LootController(true);
    loot.onKill(T0);
    expect(loot.tick(T0 + 5_000, true)).toBe(false);
    expect(loot.tick(T0 + 10_000, false)).toBe(false);
  });

  it('counts revision gaps; a full inventory restarts the known revision', () => {
    const loot = new LootController(true);
    loot.onDelta({ revision: 5, reason: 'equip', upserted: [], removed: [] });
    expect(loot.counters.gaps).toBe(0);
    loot.onDelta({ revision: 7, reason: 'move', upserted: [], removed: [] });
    expect(loot.counters.gaps).toBe(1);
    loot.onInventory(20);
    loot.onDelta({ revision: 21, reason: 'destroy', upserted: [], removed: [] });
    expect(loot.counters.gaps).toBe(1);
    loot.onInventoryRejected('busy');
    expect(loot.counters.inventoryRejected).toEqual({ busy: 1 });
  });

  it('addLootCounters sums everything', () => {
    const into = emptyLootCounters();
    addLootCounters(into, { ...emptyLootCounters(), sent: 2, rejected: { claimed: 1 } });
    addLootCounters(into, {
      ...emptyLootCounters(),
      sent: 1,
      gaps: 1,
      rejected: { claimed: 2 },
      inventoryRejected: { failed: 1 },
    });
    expect(into).toMatchObject({
      sent: 3,
      gaps: 1,
      rejected: { claimed: 3 },
      inventoryRejected: { failed: 1 },
    });
  });
});
