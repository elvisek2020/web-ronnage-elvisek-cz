/** P2 (`item.dye`): the painted texture times a colour, on what one wears and holds, also where nothing is painted (`low`). */
import { describe, expect, it } from 'vitest';
import { multiplyColors } from '../colors';
import { equippedGearOf } from '../appearance-render';
import { dyedChannel } from './dress';
import { piecesOf, wornItemsOf, wornKey } from './pieces';
import { hasContent, shippedCatalogs } from './shipped-fixture';

describe('dyed colours', () => {
  it('white leaves the paint alone, black takes it away, the rest is multiplied as light', () => {
    for (const paint of [0, 0.02, 0.5, 1]) expect(dyedChannel(paint, 1)).toBeCloseTo(paint, 5);
    expect(dyedChannel(0.7, 0)).toBe(0);
    expect(dyedChannel(1, 0.5)).toBeCloseTo(0.5, 5);
    expect(dyedChannel(0.5, 0.5)).toBeLessThan(0.25);
    expect(multiplyColors('#ffffff', '#c98f5a')).toBe('#c98f5a');
  });
});

describe.skipIf(!hasContent)('dyed things of the content', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);
  const dressed = (chest: string) =>
    piecesOf(render?.visuals.wardrobe, 'class.warden', wornItemsOf({ chest }, items))!;

  it('a dyed armour is another body than the plain one, and `low` shows its colour', () => {
    const [plain, dyed] = [dressed('item.lakeside_armor'), dressed('item.shoal_armor')];
    const { dye } = items.items['item.shoal_armor']!;
    expect(dyed.pieces.find(({ slot }) => slot === 'chest')?.dye).toBe(dye);
    expect(plain.pieces.every((piece) => piece.dye === undefined)).toBe(true);
    expect(wornKey(dyed)).not.toBe(wornKey(plain));
    expect(dyed.low.cloth).toBe(dye);
    expect(dyed.low.trim).not.toBe(plain.low.trim);
  });
  it('a dyed weapon takes its colour to the hand, a plain one says nothing', () => {
    expect(equippedGearOf('item.shoal_mace', '', items)).toMatchObject({
      offhand: null,
      dyes: { weapon: items.items['item.shoal_mace']!.dye },
    });
    expect(equippedGearOf('item.lakeside_axe', '', items)).not.toHaveProperty('dyes');
  });
});
