import { describe, expect, it } from 'vitest';
import type { LootSnapshot } from '../net/zone-state';
import { TEST_ITEM_CATALOG } from './item-catalog';
import {
  LootModel,
  PROTECTED_LABEL_COLOR,
  isMine,
  lootLabel,
  lootLabelVisible,
  rarityColor,
  lootLabelHints,
} from './loot-model';

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}${JSON.stringify(params)}` : key;

const drop: LootSnapshot = {
  id: 50,
  itemId: 'item.test_club',
  nameKey: 'item.test_club.name',
  rarity: 'uncommon',
  qty: 1,
  x: 1,
  z: 2,
  ownerId: 7,
  isProtected: true,
  expiring: false,
};

describe('loot rights on the client', () => {
  it('is mine when the owner is me or the drop is not protected', () => {
    expect(isMine(drop, 7)).toBe(true);
    expect(isMine(drop, 8)).toBe(false);
    expect(isMine(drop, null)).toBe(false);
    expect(isMine({ ownerId: 0, isProtected: false }, 8)).toBe(true);
    expect(isMine({ ownerId: 0, isProtected: false }, null)).toBe(true);
  });

  it("a protected drop whose owner is not in the zone (ownerId 0) is nobody's here", () => {
    expect(isMine({ ownerId: 0, isProtected: true }, 8)).toBe(false);
    expect(isMine({ ownerId: 0, isProtected: true }, null)).toBe(false);
    expect(lootLabel({ ...drop, ownerId: 0 }, 8, TEST_ITEM_CATALOG, t).protected).toBe(true);
    expect(new LootModel().pickable(8)).toEqual([]);
  });
});

describe('lootLabel', () => {
  it('uses the rarity colour for own drops and "×qty" for stacks', () => {
    expect(lootLabel(drop, 7, TEST_ITEM_CATALOG, t)).toEqual({
      i18nKey: 'ui.loot.label',
      params: { name: 'item.test_club.name' },
      color: '#62c556',
      protected: false,
    });
    const stack = { ...drop, itemId: 'item.test_draught', nameKey: 'n', rarity: 'common', qty: 3 };
    expect(lootLabel(stack, 7, TEST_ITEM_CATALOG, t)).toMatchObject({
      i18nKey: 'ui.loot.label_qty',
      params: { name: 'n', qty: 3 },
      color: '#d9d4c7',
    });
  });

  it('shows money as its amount text, and others\' drops grey with "(cizí)"', () => {
    const money = { ...drop, itemId: 'currency.gold', nameKey: 'currency.gold.name', qty: 12 };
    expect(lootLabel(money, 7, TEST_ITEM_CATALOG, t)).toMatchObject({
      i18nKey: 'ui.loot.label',
      params: { name: 'currency.gold.amount{"count":12}' },
    });
    expect(lootLabel(drop, 9, TEST_ITEM_CATALOG, t)).toEqual({
      i18nKey: 'ui.loot.label_protected',
      params: { name: 'item.test_club.name' },
      color: PROTECTED_LABEL_COLOR,
      protected: true,
    });
  });

  it('falls back to the common colour for unknown rarities and without a catalog', () => {
    expect(rarityColor(TEST_ITEM_CATALOG, 'mythic')).toBe('#d9d4c7');
    expect(rarityColor(null, 'epic')).toBe('#d9d4c7');
    expect(rarityColor(TEST_ITEM_CATALOG, 'epic')).toBe('#b06ae6');
  });
});

describe('lootLabelVisible', () => {
  it('shows own drops nearby by default and everything while Alt is held', () => {
    expect(lootLabelVisible(drop, 7, 5, false)).toBe(true);
    expect(lootLabelVisible(drop, 7, 60, false)).toBe(false);
    expect(lootLabelVisible(drop, 7, null, false)).toBe(true);
    expect(lootLabelVisible(drop, 8, 5, false)).toBe(false);
    expect(lootLabelVisible(drop, 8, 60, true)).toBe(true);
  });
});

describe('LootModel', () => {
  it('tracks drops by entity id', () => {
    const model = new LootModel();
    model.upsert(drop);
    model.upsert({ ...drop, id: 51, ownerId: 0, isProtected: false });
    expect(model.size).toBe(2);
    expect(model.has(50)).toBe(true);
    expect(model.pickable(8).map((loot) => loot.id)).toEqual([51]);
    // Whoever it belongs to.
    expect(model.near({ x: drop.x + 3, z: drop.z }, 4)).toBe(true);
    expect(model.near({ x: drop.x + 300, z: drop.z }, 4)).toBe(false);
    // Only what the character may take.
    expect(model.mineNear({ x: drop.x + 3, z: drop.z }, 4, 8)).toBe(true);
    expect(model.mineNear({ x: drop.x + 5, z: drop.z }, 4, 8)).toBe(false);
    model.remove(51);
    expect(model.mineNear({ x: drop.x, z: drop.z }, 4, 8)).toBe(false);
    model.upsert({ ...drop, id: 51, ownerId: 0, isProtected: false });
    model.upsert({ ...drop, ownerId: 0, isProtected: false });
    expect(model.get(50)?.ownerId).toBe(0);
    expect(model.remove(50)).toBe(true);
    expect(model.remove(50)).toBe(false);
    model.clear();
    expect(model.size).toBe(0);
  });
});

describe('M4.10 near labels and label hints', () => {
  const NEAR = TEST_ITEM_CATALOG.loot.labelRadiusM;

  it('every drop within the label radius shows its label, also another player’s protected one', () => {
    expect(lootLabelVisible(drop, 9, NEAR - 0.1, false, NEAR)).toBe(true);
    expect(lootLabelVisible(drop, 9, NEAR + 0.1, false, NEAR)).toBe(false);
    // Without a radius (no catalog) the M5 rule applies.
    expect(lootLabelVisible(drop, 9, 1, false, 0)).toBe(false);
    expect(lootLabelVisible(drop, 9, 1, false)).toBe(false);
    // Own drops: up to the nameplate distance as before; Alt shows all.
    expect(lootLabelVisible(drop, 7, 30, false, NEAR)).toBe(true);
    expect(lootLabelVisible(drop, 9, 30, true, NEAR)).toBe(true);
  });

  it('names why a label is dimmed or about to vanish', () => {
    expect(lootLabelHints(drop, 7)).toEqual([]);
    expect(lootLabelHints(drop, 9)).toEqual(['ui.loot_ground.protected_other']);
    expect(lootLabelHints({ ...drop, isProtected: false, expiring: true }, 9)).toEqual([
      'ui.loot_ground.expiring',
    ]);
  });
});
