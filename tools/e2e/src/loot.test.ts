/** M5: pure helpers of the E2E scenario `loot` (inventory view, drop selection, starter kit). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { InventoryDeltaMessage, LootStateView } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  applyInventoryDelta,
  inventoryFingerprint,
  itemAt,
  ownedDropsNear,
  quantityOf,
  sortedItems,
  type InventoryView,
} from './inventory';
import { LOOT_CONTENT, LOOT_LIMITS, freshLootPlayer, wardenKitProblems } from './loot-scenario';

const KIT: InventoryView = {
  revision: 1,
  bagSlots: 40,
  currency: 0,
  items: [
    { slot: 'bag:0', instanceId: 'd', itemId: 'item.healing_draught', qty: 2 },
    { slot: 'equip:right_hand', instanceId: 'c', itemId: 'item.oak_cudgel', qty: 1 },
    { slot: 'equip:left_hand', instanceId: 'b', itemId: 'item.wooden_buckler', qty: 1 },
    { slot: 'equip:head', instanceId: 'h', itemId: 'item.leather_cap', qty: 1 },
  ],
};

const drop = (id: number, ownerId: number, x: number, z: number): LootStateView => ({
  id,
  itemId: 'currency.gold',
  nameKey: 'currency.gold.name',
  rarity: 'common',
  qty: 2,
  x,
  z,
  ownerId,
  isProtected: ownerId !== 0,
});

describe('applyInventoryDelta', () => {
  it('applies removals, upserts and money; keeps the slot order', () => {
    const delta: InventoryDeltaMessage = {
      revision: 2,
      reason: 'unequip',
      upserted: [{ slot: 'bag:1', instanceId: 'b', itemId: 'item.wooden_buckler', qty: 1 }],
      removed: ['equip:left_hand'],
    };
    const next = applyInventoryDelta(KIT, delta);
    if (typeof next === 'string') throw new Error(next);
    expect(next.revision).toBe(2);
    expect(next.items.map((item) => item.slot)).toEqual([
      'bag:0',
      'bag:1',
      'equip:right_hand',
      'equip:head',
    ]);
    const paid = applyInventoryDelta(next, {
      revision: 3,
      reason: 'loot',
      upserted: [],
      removed: [],
      currency: 5,
      gained: [{ itemId: 'currency.gold', qty: 5 }],
    });
    expect(typeof paid !== 'string' && paid.currency).toBe(5);
    expect(KIT.items).toHaveLength(4);
  });

  it('reports a revision gap instead of applying', () => {
    expect(
      applyInventoryDelta(KIT, { revision: 3, reason: 'move', upserted: [], removed: [] }),
    ).toBe('delta r3 (move) after r1');
  });
});

describe('inventory helpers', () => {
  it('itemAt, quantityOf, sortedItems and the fingerprint', () => {
    expect(itemAt(KIT, 'equip:head')?.itemId).toBe('item.leather_cap');
    expect(quantityOf(KIT, 'item.healing_draught')).toBe(2);
    expect(sortedItems([...KIT.items].reverse()).map((i) => i.slot)).toEqual(
      sortedItems(KIT.items).map((i) => i.slot),
    );
    const shuffled = { ...KIT, items: [...KIT.items].reverse() };
    expect(inventoryFingerprint(shuffled)).toBe(inventoryFingerprint(KIT));
    expect(inventoryFingerprint({ ...KIT, currency: 1 })).not.toBe(inventoryFingerprint(KIT));
  });

  it('ownedDropsNear: own drops near the corpse, unseen, nearest first', () => {
    const drops = [drop(1, 7, 10, 10), drop(2, 7, 11, 10), drop(3, 9, 10, 10), drop(4, 7, 30, 30)];
    expect(ownedDropsNear(drops, 7, { x: 11.2, z: 10 }, 3).map((d) => d.id)).toEqual([2, 1]);
    expect(ownedDropsNear(drops, 7, { x: 10, z: 10 }, 3, new Set([1])).map((d) => d.id)).toEqual([
      2,
    ]);
    expect(ownedDropsNear(drops, 0, { x: 10, z: 10 }, 3)).toEqual([]);
  });
});

describe('loot scenario content', () => {
  it('wardenKitProblems accepts the kit and names every deviation', () => {
    expect(wardenKitProblems(KIT)).toEqual([]);
    expect(
      wardenKitProblems({ ...KIT, revision: 0, currency: 3, items: KIT.items.slice(1, 2) }),
    ).toEqual([
      'equip:left_hand holds nothing',
      'equip:head holds nothing',
      '0 healing draught(s), expected 2',
      'money 3, expected 0',
      'revision 0, expected >= 1 (kit granted)',
    ]);
  });

  it('matches the warden starter kit and the beginner drop tables in content/', () => {
    const read = (path: string) =>
      readFileSync(fileURLToPath(new URL(`../../../content/${path}`, import.meta.url)), 'utf8');
    const warden = read('classes/warden.yaml');
    for (const itemId of Object.values(LOOT_CONTENT.wardenKit)) expect(warden).toContain(itemId);
    expect(warden.match(/item\.healing_draught/g)).toHaveLength(LOOT_CONTENT.wardenDraughts);
    expect(read('classes/rune_mage.yaml')).toContain(LOOT_CONTENT.mageWeapon);
    // M5.md §13 W1 ↔ W3: money drops in at least half of the beginner kills.
    for (const table of ['drop_tables/field_longear.yaml', 'drop_tables/moss_beetle.yaml']) {
      const chance = /currency:\s*\{[^}]*chance:\s*([0-9.]+)/.exec(read(table))?.[1];
      expect(Number(chance), table).toBeGreaterThanOrEqual(0.5);
    }
    expect(LOOT_LIMITS.maxKills).toBeLessThanOrEqual(15);
  });

  it('freshLootPlayer makes letters-only names on the .test domain', () => {
    const player = freshLootPlayer('A', 'class.warden', () => 0);
    expect(player.characterName).toBe('Lupaaaaaaaa');
    expect(player.email).toMatch(/^e2e-loot-a-[0-9a-f]{12}@ronnage\.test$/);
    expect(player.classId).toBe('class.warden');
  });
});
