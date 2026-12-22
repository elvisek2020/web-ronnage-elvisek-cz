/** M5: pure helpers of the E2E scenario `loot` (inventory view, drop selection, starter kit). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { InventoryDeltaMessage, LootStateView } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  DropLifetime,
  applyInventoryDelta,
  dropLifetimeProblems,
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
  expiring: false,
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

describe('M4.10 drop lifetime', () => {
  const rules = { protectS: 10, despawnS: 15, expiryWarningS: 5 };
  const slack = { sightSlackMs: 2_500, lateSlackMs: 2_000 };
  const state = (overrides: Partial<LootStateView> = {}): LootStateView => ({
    ...drop(5, 7, 1, 1),
    ...overrides,
  });

  function watch(events: Array<[number, LootStateView | undefined]>): DropLifetime {
    const lifetime = new DropLifetime();
    for (const [at, seen] of events) lifetime.observe(seen, at);
    return lifetime;
  }

  it('accepts protection → unprotected → expiring → gone at the content timings', () => {
    const lifetime = watch([
      [1_000, state()],
      [10_900, state({ ownerId: 0, isProtected: false })],
      [10_950, state({ ownerId: 0, isProtected: false })],
      [10_100 + 900, state({ ownerId: 0, isProtected: false })],
      [10_000 + 1_000, state({ ownerId: 0, isProtected: false, expiring: true })],
      [15_800, undefined],
      [17_000, state()], // ignored once gone
    ]);
    expect(lifetime.done).toBe(true);
    expect(lifetime.unprotectedAt).toBe(10_900);
    expect(lifetime.expiringAt).toBe(11_000);
    expect(lifetime.goneAt).toBe(15_800);
    expect(dropLifetimeProblems(lifetime, rules, 7, slack)).toEqual([]);
  });

  it('names every deviation', () => {
    expect(dropLifetimeProblems(new DropLifetime(), rules, 7, slack)).toEqual([
      'the drop was never seen',
    ]);
    const never = watch([[0, state({ ownerId: 9, expiring: true })]]);
    expect(dropLifetimeProblems(never, rules, 7, slack)).toEqual([
      'at first sight ownerId 9 protected true, expected owner 7 protected',
      'expiring already at first sight',
      'the protection never ended',
      'expiring after 0.0 s, expected from 10.0 s (despawn_s − expiry_warning_s)',
      'still there 17.0 s after the first sight',
    ]);
    const early = watch([
      [0, state()],
      [3_000, state({ isProtected: false, ownerId: 0, expiring: true })],
      [4_000, undefined],
    ]);
    expect(dropLifetimeProblems(early, rules, 7, slack)).toEqual([
      'protection ended after 3.0 s, protect_s 10',
      'expiring after 3.0 s, expected from 10.0 s (despawn_s − expiry_warning_s)',
      'vanished after 4.0 s, despawn_s 15',
    ]);
    const late = watch([
      [0, state()],
      [12_500, state({ isProtected: false, ownerId: 0 })],
      [18_000, undefined],
    ]);
    expect(dropLifetimeProblems(late, rules, 7, slack)).toEqual([
      'protection ended only after 12.5 s, protect_s 10',
      'never showed expiring',
      'vanished only after 18.0 s, expected within despawn_s 15 + 2.0 s',
    ]);
  });
});

describe('loot scenario content', () => {
  it('M4.10: the loot timings match balance.loot in content/balance.yaml', () => {
    const balance = readFileSync(
      fileURLToPath(new URL('../../../content/balance.yaml', import.meta.url)),
      'utf8',
    );
    const block = /^loot:\n((?:[ \t]+.*\n?)+)/m.exec(balance)?.[1] ?? '';
    const value = (key: string) =>
      Number(new RegExp(`^\\s+${key}:\\s*([0-9.]+)`, 'm').exec(block)?.[1]);
    expect(value('protect_s')).toBe(LOOT_CONTENT.rules.protectS);
    expect(value('despawn_s')).toBe(LOOT_CONTENT.rules.despawnS);
    expect(value('expiry_warning_s')).toBe(LOOT_CONTENT.rules.expiryWarningS);
    expect(value('auto_pickup_radius_m')).toBe(LOOT_CONTENT.rules.autoPickupRadiusM);
    // B must manage its checks and A its pickup well within the protection.
    expect(LOOT_LIMITS.protectionMarginMs + LOOT_LIMITS.autoIdleMs).toBeLessThan(
      (LOOT_CONTENT.rules.protectS * 1000) / 2,
    );
    expect(LOOT_LIMITS.standOnDropM).toBeLessThan(LOOT_CONTENT.rules.autoPickupRadiusM);
  });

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
