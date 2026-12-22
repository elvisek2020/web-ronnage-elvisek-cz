import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createKeyedSeeds, KEYED_SEED_KEY_BYTES } from '../src/rooms/keyed-seeds';

/**
 * Keyed seeds of the zone room (security review of M5 loot): drop rolls are seeded by
 * HMAC-SHA256 of a secret per-room key, not by the public 31-bit sim seed.
 */
describe('createKeyedSeeds', () => {
  const key = Buffer.alloc(KEYED_SEED_KEY_BYTES, 7);

  it('is HMAC-SHA256 of stream:a:b, first 4 bytes as uint32, deterministic per key', () => {
    const seeds = createKeyedSeeds(key);
    const expected = createHmac('sha256', key).update('loot:120:42').digest().readUInt32BE(0);
    expect(seeds.seed('loot', 120, 42)).toBe(expected);
    expect(createKeyedSeeds(key).seed('loot', 120, 42)).toBe(expected);
    expect(seeds.seed('loot', 121, 42)).not.toBe(expected);
    expect(seeds.seed('loot', 120, 43)).not.toBe(expected);
    expect(seeds.seed('other', 120, 42)).not.toBe(expected);
  });

  it('draws a fresh random key per instance by default', () => {
    const a = createKeyedSeeds();
    const b = createKeyedSeeds();
    const rolls = (s: ReturnType<typeof createKeyedSeeds>) =>
      Array.from({ length: 8 }, (_, i) => s.seed('loot', i, 1));
    expect(rolls(a)).not.toEqual(rolls(b));
    for (const v of rolls(a)) {
      expect(Number.isInteger(v) && v >= 0 && v <= 0xffff_ffff).toBe(true);
    }
  });

  it('refuses keys shorter than 128 bits', () => {
    expect(() => createKeyedSeeds(Buffer.alloc(8))).toThrow(/at least 16 bytes/);
  });
});
