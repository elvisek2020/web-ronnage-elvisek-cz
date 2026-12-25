import type { CharacterSummary, EquipSlotName } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import type { PlayerSnapshot } from '../net';
import { hasContent, shippedCatalogs } from '../render/figures/wardrobe/shipped-fixture';
import { DEFAULT_SETTINGS } from '../settings';
import { figureSubject, type FigureSource } from './figure-subject';
import type { InventoryModel } from './inventory-model';

describe.skipIf(!hasContent)('the own figure of the character window', () => {
  const items = hasContent ? shippedCatalogs().items : null;
  const character = { classId: 'class.warden', appearance: { hair: 'long' } } as unknown;
  const self = { appearance: '', weapon: 'item.oak_cudgel', offhand: '', worn: 'leather_cap,,,,' };

  function source(worn: Partial<Record<EquipSlotName, string>> | null, hideHead = false) {
    const model = {
      loaded: worn !== null,
      equipped: (slot: EquipSlotName) => worn?.[slot] && { itemId: worn[slot] },
    } as unknown as InventoryModel;
    const settings = {
      ...DEFAULT_SETTINGS,
      interface: { ...DEFAULT_SETTINGS.interface, hideHead },
    };
    return {
      character: character as CharacterSummary,
      self: self as PlayerSnapshot,
      model,
      items,
      classes: [{ id: 'class.warden', color: '#123456' }],
      settings: { get: () => settings },
    } satisfies FigureSource;
  }

  it('wears what lies on the body, never what the class begins with', () => {
    const worn = { chest: 'item.guild_armor', left_hand: 'item.wooden_buckler' } as const;
    expect(figureSubject(source(worn))).toMatchObject({
      color: '#123456',
      equipped: { weapon: null, offhand: 'asset.shield_buckler' },
      worn: ',guild_armor,,,',
    });
    expect(figureSubject(source({})).worn).toBe('');
  });

  it('follows the state until the bag is known, and says nothing when nobody has', () => {
    expect(figureSubject(source(null))).toMatchObject({
      equipped: { weapon: 'asset.weapon_oak_cudgel', offhand: null },
      worn: 'leather_cap,,,,',
    });
    expect(figureSubject({ ...source(null), self: undefined })).not.toHaveProperty('worn');
  });

  it('is bareheaded when the helmet is hidden, unless a helmet is being tried on', () => {
    const worn = { head: 'item.guild_helm', chest: 'item.guild_armor' } as const;
    expect(figureSubject(source(worn, true)).worn).toBe(',guild_armor,,,');
    expect(figureSubject(source(worn, true), 'item.leather_cap').worn).toBe(
      'leather_cap,guild_armor,,,',
    );
    expect(figureSubject(source(worn, true), 'item.ridge_armor').worn).toBe(',ridge_armor,,,');
  });

  it('tries on one piece at its own place, also a weapon, and never a draught', () => {
    const worn = { right_hand: 'item.oak_cudgel', head: 'item.guild_helm' } as const;
    const tried = figureSubject(source(worn), 'item.apprentice_staff');
    expect(tried.equipped).toEqual({ weapon: 'asset.apprentice_staff', offhand: null });
    expect(tried.worn).toBe('guild_helm,,,,');
    expect(figureSubject(source(worn), 'item.healing_draught')).toEqual(
      figureSubject(source(worn)),
    );
    expect(figureSubject(source(worn), 'item.of_tomorrow')).toEqual(figureSubject(source(worn)));
  });
});
