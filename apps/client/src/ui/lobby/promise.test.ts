import { describe, expect, it } from 'vitest';
import { decodeWorn, WORN_SLOTS } from '@ronnage/protocol';
import { hasContent, shippedCatalogs } from '../../render/figures/wardrobe/shipped-fixture';
import { onTheRoad, ROAD_LEVELS, roadGearOf } from './promise';

describe.skipIf(!hasContent)('the road of a class', () => {
  const { items } = hasContent ? shippedCatalogs() : ({} as never);

  it.each(['class.warden', 'class.rune_mage'])('%s: whole clothes and both hands', (classId) => {
    for (const level of ROAD_LEVELS) {
      const gear = roadGearOf(items, classId, level);
      expect(Object.keys(gear?.worn ?? {}).sort()).toEqual([...WORN_SLOTS].sort());
      expect(gear?.weapon).not.toBe('');
      expect(gear?.offhand).not.toBe('');
      for (const id of [
        ...Object.values(gear?.worn ?? {}),
        gear?.weapon ?? '',
        gear?.offhand ?? '',
      ]) {
        const item = items.items[id]!;
        expect(item.reqLevel, id).toBeLessThanOrEqual(level);
        expect(item.classes ?? [classId], id).toContain(classId);
      }
    }
  });

  it('names what the game has today', () => {
    expect(roadGearOf(items, 'class.warden', 10)?.worn.chest).toBe('item.lakeside_armor');
    expect(roadGearOf(items, 'class.rune_mage', 20)).toMatchObject({
      worn: { chest: 'item.keeper_robe' },
      weapon: 'item.ninth_voice_staff',
    });
  });

  it('keeps the person and shows the face', () => {
    const gear = roadGearOf(items, 'class.warden', 20)!;
    const now = {
      classId: 'class.warden',
      color: '#888888',
      appearance: { hair: 'long' },
      worn: '',
    };
    const then = onTheRoad(now, gear, items);
    expect(then.appearance).toEqual(now.appearance);
    expect(decodeWorn(then.worn!).head ?? '').toBe('');
    expect(decodeWorn(then.worn!).chest).toBe('item.keeper_armor');
  });

  it('has nothing to show without a catalog or for an unknown class of clothes', () => {
    expect(roadGearOf(null, 'class.warden', 10)).toBeNull();
    expect(roadGearOf(items, 'class.warden', 0)).toBeNull();
  });
});
