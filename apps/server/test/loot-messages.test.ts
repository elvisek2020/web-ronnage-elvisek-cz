import {
  INVENTORY_REJECT_REASONS,
  LOOT_REJECT_REASONS,
  SIT_STAND_FIRST_I18N_KEY,
} from '@ronnage/protocol';
import { INVENTORY_ERRORS, LOOT_ERRORS } from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import {
  inventoryRejectReasonOf,
  lootRejectedMessage,
  lootRejectReasonOf,
} from '../src/rooms/zone-inventory';

describe('loot and inventory rejection mapping (M5, M4.9)', () => {
  it('maps invalid sim reasons to invalid and unknown ones to failed', () => {
    expect(lootRejectReasonOf('invalid_payload')).toBe('invalid');
    expect(lootRejectReasonOf('invalid_actor')).toBe('invalid');
    expect(lootRejectReasonOf('something_new')).toBe('failed');
    expect(inventoryRejectReasonOf('forbidden')).toBe('invalid');
    expect(inventoryRejectReasonOf('something_new')).toBe('failed');
  });

  it('passes the loot reasons of the same name through', () => {
    for (const reason of Object.keys(LOOT_REJECT_REASONS)) {
      expect(lootRejectReasonOf(reason)).toBe(reason);
    }
  });

  it('maps every sim loot error onto a protocol reason', () => {
    for (const error of Object.values(LOOT_ERRORS)) {
      expect(Object.keys(LOOT_REJECT_REASONS)).toContain(lootRejectReasonOf(error));
    }
    for (const error of Object.values(INVENTORY_ERRORS)) {
      expect(Object.keys(INVENTORY_REJECT_REASONS)).toContain(inventoryRejectReasonOf(error));
    }
  });

  it('M4.9: a held (seated, out of range) pickup is out_of_range with the stand-first key', () => {
    expect(lootRejectReasonOf(LOOT_ERRORS.held)).toBe('out_of_range');
    expect(lootRejectedMessage(42, LOOT_ERRORS.held)).toEqual({
      lootId: 42,
      reason: 'out_of_range',
      i18nKey: SIT_STAND_FIRST_I18N_KEY,
    });
    expect(lootRejectedMessage(null, LOOT_ERRORS.held)).toEqual({
      lootId: null,
      reason: 'out_of_range',
      i18nKey: SIT_STAND_FIRST_I18N_KEY,
    });
    // A plain out-of-range refusal keeps its own text.
    expect(lootRejectedMessage(7, LOOT_ERRORS.out_of_range)).toEqual({
      lootId: 7,
      reason: 'out_of_range',
      i18nKey: LOOT_REJECT_REASONS.out_of_range.i18nKey,
    });
  });
});
