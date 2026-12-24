import { describe, expect, it } from 'vitest';
import { locationCode } from './location-code';

describe('locationCode (M4.18)', () => {
  it('is x-z in whole metres', () => {
    expect(locationCode({ x: 411.7, z: 188.2 })).toBe('412-188');
    expect(locationCode({ x: 0, z: 1535.9 })).toBe('0-1536');
  });
});
