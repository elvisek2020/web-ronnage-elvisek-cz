import { WEAR_SLOTS, type Wardrobe } from '@ronnage/content-schema';
import { decodeWorn, encodeWorn } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { piecesFor } from './piece-store';
import {
  piecesOf,
  piecesOfWorn,
  withoutHead,
  WORN_SLOTS,
  wornItemsOf,
  wornKey,
  type WornSlot,
} from './pieces';
import { hasContent, shippedCatalogs, shippedRegistry } from './shipped-fixture';

const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';
const BODIES = ['sturdy', 'slender'];

describe.skipIf(!hasContent)('from the clothes of a character to the models that draw them', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);
  const wardrobe = render?.visuals.wardrobe as Wardrobe;

  const worn = (slot: WornSlot, itemId: string) => ({
    [slot]: { itemId, look: items.items[itemId]?.look ?? null },
  });
  const pieceIn = (classId: string, slot: WornSlot, itemId: string) =>
    piecesOf(wardrobe, classId, worn(slot, itemId))?.pieces.find((p) => p.slot === slot);

  describe('piecesOf', () => {
    it('shows the hair on a bare head and simple clothes on every other empty slot', () => {
      for (const classId of [WARDEN, MAGE]) {
        const dressed = piecesOf(wardrobe, classId, {});
        expect(dressed?.pieces.map(({ slot }) => slot)).toEqual(['chest', 'legs', 'hands', 'feet']);
        for (const piece of dressed?.pieces ?? []) {
          expect(piece).toMatchObject({ family: 'plain', classId });
        }
      }
    });

    it('takes the set of the class of the wearer', () => {
      expect(pieceIn(WARDEN, 'legs', 'item.guild_leggings')).toEqual({
        slot: 'legs',
        classId: WARDEN,
        family: 'guild',
        asset: 'asset.wear_warden_guild',
        atlas: 'asset.tex_wear_warden',
      });
      expect(pieceIn(MAGE, 'legs', 'item.guild_leggings')?.asset).toBe('asset.wear_mage_guild');
    });

    it('draws the things that exist in one class only from that class', () => {
      for (const classId of [WARDEN, MAGE]) {
        expect(pieceIn(classId, 'head', 'item.leather_cap')?.asset).toBe('asset.wear_warden_plain');
        expect(pieceIn(classId, 'head', 'item.linen_hood')?.asset).toBe('asset.wear_mage_plain');
        expect(pieceIn(classId, 'hands', 'item.weaver_silk_gloves')?.asset).toBe(
          'asset.wear_mage_rune',
        );
      }
      // A family the class does not have comes from the one that has it.
      expect(pieceIn(MAGE, 'chest', 'item.ringmail_shirt')?.asset).toBe(
        'asset.wear_warden_ringmail',
      );
    });

    it('draws an unknown thing as simple clothes, also on the head', () => {
      for (const look of ['toga', 'constructor', null]) {
        const dressed = piecesOf(wardrobe, MAGE, { head: { itemId: 'item.new', look } });
        expect(dressed?.pieces[0]).toMatchObject({ slot: 'head', asset: 'asset.wear_mage_plain' });
      }
    });

    it('dresses somebody of the land in what he works in instead of the first clothes of a player', () => {
      const items = { ...worn('head', 'item.leather_cap'), ...worn('chest', 'item.quilted_vest') };
      const familiesOf = (classId: string, simple?: string) =>
        piecesOf(wardrobe, classId, { ...items, ...worn('legs', 'item.guild_leggings') }, simple)
          ?.pieces.map(({ slot, family }) => `${slot} ${family}`)
          .join();
      expect(familiesOf(WARDEN)).toBe('head plain,chest plain,legs guild,hands plain,feet plain');
      const folk = 'head plain,chest workday,legs guild,hands workday,feet workday';
      expect(familiesOf(WARDEN, 'workday')).toBe(folk);
      // The set of the other class when the own one has none; an unknown family changes nothing.
      expect(familiesOf(MAGE, 'workday')).toBe(folk);
      expect(familiesOf(WARDEN, 'toga')).toBe(familiesOf(WARDEN));
    });

    it('knows nothing without a wardrobe or simple clothes of the class', () => {
      expect(piecesOf(null, WARDEN, {})).toBeNull();
      expect(piecesOf(wardrobe, 'class.new', {})).toBeNull();
      const bare: Wardrobe = {
        classes: { [WARDEN]: { atlas: 'asset.a', families: {} } },
        drawn_by: {},
      };
      expect(piecesOf(bare, WARDEN, {})).toBeNull();
    });

    it('reads the text of the server and tells nothing worn from nothing known', () => {
      expect([...WORN_SLOTS]).toEqual([...WEAR_SLOTS]);
      const slots = (text: string | undefined) =>
        piecesOfWorn(text, WARDEN, wardrobe, items)?.pieces.map(
          ({ slot, family }) => `${slot} ${family}`,
        );
      expect(slots(undefined)).toBeUndefined();
      expect(slots('')).toEqual(['chest plain', 'legs plain', 'hands plain', 'feet plain']);
      expect(slots('guild_helm,ridge_armor,,,')).toEqual([
        'head guild',
        'chest ridge',
        'legs plain',
        'hands plain',
        'feet plain',
      ]);
      // A thing in the wrong slot is nothing, a thing newer than this build is simple clothes.
      expect(slots('guild_boots,,,,')?.[0]).toBe('chest plain');
      expect(slots('moon_helm,,,,')?.[0]).toBe('head plain');
    });

    it('gives the figure of the preset low the colours of the chest and of something on the head', () => {
      const low = (text: string, classId = WARDEN) =>
        piecesOfWorn(text, classId, wardrobe, items)?.low;
      const { families } = wardrobe.classes[WARDEN]!;
      expect(low('')).toEqual({ cloth: null, trim: null, head: null });
      expect(low('leather_cap,quilted_vest,,,')).toEqual({
        cloth: null,
        trim: null,
        head: families.plain!.low.head,
      });
      expect(low('guild_helm,ridge_armor,,,')).toEqual({
        cloth: families.ridge!.low.cloth,
        trim: families.ridge!.low.trim,
        head: families.guild!.low.head,
      });
      // A linen hood is drawn from the set of the mage, on a warden, too.
      expect(low('linen_hood,,,,')?.head).toBe(wardrobe.classes[MAGE]!.families.plain!.low.head);
    });

    it('lets the lines of a whole set breathe, never those of a part of it (R2.4)', () => {
      const breath = (text: string, classId = WARDEN) =>
        piecesOfWorn(text, classId, wardrobe, items)?.breath;
      const whole = 'keeper_helm,keeper_armor,keeper_leggings,keeper_gloves,keeper_boots';
      expect(breath(whole)).toEqual(wardrobe.classes[WARDEN]!.families.keeper!.breath);
      expect(breath(whole)!.high).toBeGreaterThan(1);
      const robe = 'keeper_cowl,keeper_robe,keeper_leggings,keeper_gloves,keeper_boots';
      expect(breath(robe, MAGE)).not.toBeNull();
      // A bare or hidden head, one foreign piece, a whole set of a family without light.
      expect(breath(withoutHead(whole))).toBeNull();
      expect(breath(whole.replace('keeper_boots', 'beacon_boots'))).toBeNull();
      expect(breath(whole.replaceAll('keeper', 'beacon'))).toBeNull();
      expect(breath('')).toBeNull();
    });

    it('has a key that says which models are drawn', () => {
      const key = (classId: string, items = {}) => wornKey(piecesOf(wardrobe, classId, items)!);
      expect(key(WARDEN)).toBe(key(WARDEN, worn('hands', 'item.work_gloves')));
      expect(key(WARDEN)).not.toBe(key(MAGE));
      expect(key(WARDEN)).not.toBe(key(WARDEN, worn('head', 'item.leather_cap')));
    });
  });

  describe('every piece of armour in the content', () => {
    it('has a model for both classes and both bodies', async () => {
      const registry = shippedRegistry(render);
      const armour = Object.values(items.items).filter(({ slot }) =>
        (WORN_SLOTS as readonly (string | null)[]).includes(slot),
      );
      expect(armour).toHaveLength(75);
      for (const { id, slot } of armour) {
        expect(items.items[id]!.look, id).toBeDefined();
        const ids = { [slot!]: id };
        // A name the text of the server cannot carry would undress its wearer.
        expect(decodeWorn(encodeWorn(ids)), id).toEqual(ids);
        for (const classId of [WARDEN, MAGE]) {
          const dressed = piecesOf(wardrobe, classId, wornItemsOf(ids, items))!;
          const piece = dressed.pieces.find((p) => p.slot === slot)!;
          expect(piece.family, id).toBe(items.items[id]!.look);
          expect(render.assets[piece.atlas]?.kind, id).toBe('texture');
          const model = await registry.model(piece.asset);
          for (const body of BODIES) {
            expect(piecesFor(model, body).has(piece.slot), `${id} ${classId} ${body}`).toBe(true);
          }
        }
      }
    });
  });
});
