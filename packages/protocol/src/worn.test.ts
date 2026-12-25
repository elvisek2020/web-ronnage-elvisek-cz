import { describe, expect, it } from 'vitest';
import { decodeWorn, encodeWorn, WORN_LIMITS, WORN_SLOTS } from './worn';

describe('worn clothes on the wire', () => {
  it('names five items head to feet and is empty for a character without any', () => {
    expect(encodeWorn({ chest: 'item.guild_armor', head: 'item.guild_helm' })).toBe(
      'guild_helm,guild_armor,,,',
    );
    expect(encodeWorn({ feet: 'item.worn_boots' })).toBe(',,,,worn_boots');
    expect(encodeWorn({})).toBe('');
  });

  it('comes back as it went in', () => {
    const worn = { head: 'item.linen_hood', legs: 'item.wool_trousers', feet: 'item.worn_boots' };
    expect(decodeWorn(encodeWorn(worn))).toEqual(worn);
    expect(decodeWorn('')).toEqual({});
  });

  it('fits the longest names', () => {
    const id = `item.${'a'.repeat(WORN_LIMITS.maxNameLength)}`;
    const worn = Object.fromEntries(WORN_SLOTS.map((slot) => [slot, id]));
    expect(encodeWorn(worn).length).toBeLessThanOrEqual(WORN_LIMITS.maxLength);
    expect(decodeWorn(encodeWorn(worn))).toEqual(worn);
  });

  it('never throws and drops what does not belong there', () => {
    expect(encodeWorn({ head: 'mob.wolf', chest: 'item.a,b', legs: 'item.Bad' })).toBe('');
    expect(decodeWorn('__proto__,A b,ok,,,extra')).toEqual({ legs: 'item.ok' });
    expect(decodeWorn('x'.repeat(WORN_LIMITS.maxLength + 1))).toEqual({});
    expect(decodeWorn(undefined as unknown as string)).toEqual({});
  });
});
