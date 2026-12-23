import { ITEM_ICONS } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { EQUIP_SLOT_ICONS, ICON_SHAPES, isItemIcon } from './item-icons';

describe('item icons', () => {
  it('draws every icon id of the content (M6.md §4.2 rule 7)', () => {
    expect(Object.keys(ICON_SHAPES).sort()).toEqual([...ITEM_ICONS].sort());
    for (const id of ITEM_ICONS) expect(ICON_SHAPES[id].length, id).toBeGreaterThan(0);
  });

  it('knows its ids', () => {
    expect(isItemIcon('focus_orb')).toBe(true);
    expect(isItemIcon('crown')).toBe(false);
    for (const id of Object.values(EQUIP_SLOT_ICONS)) expect(isItemIcon(id)).toBe(true);
  });
});
