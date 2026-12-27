import { describe, expect, it } from 'vitest';
import {
  BUCKLE_CLIENT_MESSAGE_SCHEMAS,
  BUCKLE_WIRE_LIMITS,
  BuckleTemperSchema,
  decodeBuckles,
  encodeBuckles,
  parseBuckles,
} from './buckles';
import { CLIENT_MESSAGE_RATE_LIMITS } from './client-messages';
import { EQUIP_SLOTS, INVENTORY_MUTATION_RATE_LIMIT, INVENTORY_REASONS } from './inventory';

describe('V3: buckles on the wire', () => {
  it('one intent, once a second, out of the budget of the bag', () => {
    expect(Object.keys(BUCKLE_CLIENT_MESSAGE_SCHEMAS)).toEqual(['buckle_temper']);
    expect(CLIENT_MESSAGE_RATE_LIMITS.buckle_temper).toBe(1);
    expect(INVENTORY_MUTATION_RATE_LIMIT.types).toContain('buckle_temper');
    expect(INVENTORY_REASONS).toContain('temper');
  });

  it.each([
    ['the first step', { slot: 'chest', step: 1, total: 2500 }, true],
    ['the last one the wire knows', { slot: 'feet', step: 9, total: 1 }, true],
    ['one more', { slot: 'feet', step: BUCKLE_WIRE_LIMITS.maxSteps + 1, total: 1 }, false],
    ['no step', { slot: 'feet', step: 0, total: 1 }, false],
    ['half a step', { slot: 'feet', step: 1.5, total: 1 }, false],
    ['for free', { slot: 'feet', step: 1, total: 0 }, false],
    ['a place nobody has', { slot: 'tail', step: 1, total: 1 }, false],
    ['a slot key', { slot: 'equip:feet', step: 1, total: 1 }, false],
    ['a stranger field', { slot: 'feet', step: 1, total: 1, grains: 0 }, false],
  ])('%s', (_, message, fits) => {
    expect(BuckleTemperSchema.safeParse(message).success).toBe(fits);
  });

  it('the steps of the owner are whole or nothing', () => {
    expect(parseBuckles({ steps: {} })).toEqual({ steps: {} });
    expect(parseBuckles({ steps: { head: 2, feet: 3 } })).toEqual({ steps: { head: 2, feet: 3 } });
    for (const bad of [{ steps: { tail: 1 } }, { steps: { head: 0 } }, { steps: [] }, {}, null])
      expect(parseBuckles(bad), JSON.stringify(bad)).toBeNull();
  });

  it('the text everybody sees: a digit for each place, empty without any', () => {
    expect(encodeBuckles({})).toBe('');
    expect(encodeBuckles({ right_hand: 3, chest: 1, feet: 2 })).toBe('3001002');
    for (const steps of [
      {},
      { hands: 9 },
      Object.fromEntries(EQUIP_SLOTS.map((slot) => [slot, 3])),
    ])
      expect(decodeBuckles(encodeBuckles(steps))).toEqual(steps);
    for (const bad of ['', '3', '30010021', '300100x', '-001002', undefined as unknown as string])
      expect(decodeBuckles(bad), String(bad)).toEqual({});
  });
});
