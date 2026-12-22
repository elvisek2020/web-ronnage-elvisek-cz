import { describe, expect, it } from 'vitest';
import {
  clearFog,
  createFog,
  decodeFog,
  encodeFog,
  FOG_CELL_M,
  FOG_REVEAL_RADIUS_M,
  fogSize,
  isRevealed,
  loadFogGrid,
  migrateFogGrid,
  parseStoredFog,
  revealAround,
  revealedCount,
} from './fog';

describe('fog grid', () => {
  it('uses 8 m cells, rounding the zone size up', () => {
    expect(FOG_CELL_M).toBe(8);
    expect(fogSize(256, 256)).toEqual({ cols: 32, rows: 32 });
    expect(fogSize(250, 9)).toEqual({ cols: 32, rows: 2 });
    expect(fogSize(0, NaN)).toEqual({ cols: 1, rows: 1 });
    expect(createFog(256, 256).bits).toHaveLength(128);
  });

  it('reveals cells whose centre lies within the radius', () => {
    const fog = createFog(256, 256);
    const added = revealAround(fog, 128, 128, FOG_REVEAL_RADIUS_M);
    expect(added).toBeGreaterThan(70);
    expect(added).toBeLessThan(90);
    expect(isRevealed(fog, 16, 16)).toBe(true);
    expect(isRevealed(fog, 15, 15)).toBe(true);
    expect(isRevealed(fog, 16, 21)).toBe(false); // centre 172 m away on z: 44 m > 40 m
    expect(isRevealed(fog, 0, 0)).toBe(false);
    expect(revealedCount(fog)).toBe(added);
    // A second reveal at the same place adds nothing (nothing to save).
    expect(revealAround(fog, 128, 128, FOG_REVEAL_RADIUS_M)).toBe(0);
  });

  it('clips at the zone edges and ignores broken input', () => {
    const fog = createFog(64, 64);
    expect(revealAround(fog, 0, 0, 20)).toBeGreaterThan(0);
    expect(isRevealed(fog, -1, 0)).toBe(false);
    expect(isRevealed(fog, 8, 0)).toBe(false);
    expect(revealAround(fog, NaN, 0, 20)).toBe(0);
    clearFog(fog);
    expect(revealedCount(fog)).toBe(0);
  });
});

describe('fog storage format', () => {
  it('round-trips through the stored JSON', () => {
    const fog = createFog(100, 60);
    revealAround(fog, 30, 30, 40);
    const raw = encodeFog(fog);
    expect(JSON.parse(raw)).toMatchObject({ c: 13, r: 8 });
    const back = decodeFog(raw, 13, 8);
    expect(back).not.toBeNull();
    expect(back && revealedCount(back)).toBe(revealedCount(fog));
    expect(back?.bits).toEqual(fog.bits);
  });

  it('starts empty on a size mismatch or broken data', () => {
    const raw = encodeFog(createFog(64, 64));
    expect(decodeFog(raw, 8, 9)).toBeNull();
    expect(decodeFog(null, 8, 8)).toBeNull();
    expect(decodeFog('not json', 8, 8)).toBeNull();
    expect(decodeFog('[1,2]', 8, 8)).toBeNull();
    expect(decodeFog('{"c":8,"r":8,"b":"%%%"}', 8, 8)).toBeNull();
    expect(decodeFog('{"c":8,"r":8,"b":"AAAA"}', 8, 8)).toBeNull(); // 3 bytes instead of 8
    expect(decodeFog('{"c":8,"r":8,"b":5}', 8, 8)).toBeNull();
  });

  it('rejects set bits past the last cell', () => {
    // 3 × 3 = 9 cells → 2 bytes; byte 2 may only use its lowest bit.
    expect(decodeFog(JSON.stringify({ c: 3, r: 3, b: btoa('\u00ff\u0001') }), 3, 3)).not.toBeNull();
    expect(decodeFog(JSON.stringify({ c: 3, r: 3, b: btoa('\u00ff\u0003') }), 3, 3)).toBeNull();
  });
});

describe('M6.2 fog migration (32 × 32 → 128 × 128, same key)', () => {
  it('copies old cell (c, r) to new cell (c, r) and leaves the new area unexplored', () => {
    const old = createFog(256, 256);
    revealAround(old, 60, 140, FOG_REVEAL_RADIUS_M);
    revealAround(old, 250, 250, 10);
    const next = migrateFogGrid(old, 128, 128);
    expect(next.cols).toBe(128);
    expect(next.rows).toBe(128);
    expect(next.bits).toHaveLength(2048);
    expect(revealedCount(next)).toBe(revealedCount(old));
    for (let row = 0; row < 32; row++) {
      for (let col = 0; col < 32; col++) {
        expect(isRevealed(next, col, row)).toBe(isRevealed(old, col, row));
      }
    }
    expect(isRevealed(next, 32, 31)).toBe(false);
    expect(isRevealed(next, 127, 127)).toBe(false);
    // The source is untouched.
    expect(old.cols).toBe(32);
  });

  it('a stored 32 × 32 grid loads into a 1024 m zone migrated, a 128 × 128 one as is', () => {
    const old = createFog(256, 256);
    revealAround(old, 128, 128, FOG_REVEAL_RADIUS_M);
    const { cols, rows } = fogSize(1024, 1024);
    expect([cols, rows]).toEqual([128, 128]);
    const migrated = loadFogGrid(encodeFog(old), cols, rows);
    expect(migrated?.migrated).toBe(true);
    expect(migrated && revealedCount(migrated.fog)).toBe(revealedCount(old));
    expect(migrated && isRevealed(migrated.fog, 16, 16)).toBe(true);
    const again = loadFogGrid(encodeFog(migrated!.fog), cols, rows);
    expect(again?.migrated).toBe(false);
    expect(again && revealedCount(again.fog)).toBe(revealedCount(old));
    expect(loadFogGrid(null, cols, rows)).toBeNull();
    expect(loadFogGrid('nonsense', cols, rows)).toBeNull();
  });

  it('a bigger stored grid is cropped (never throws)', () => {
    const big = createFog(1024, 1024);
    big.bits.fill(255);
    const small = migrateFogGrid(big, 32, 32);
    expect(revealedCount(small)).toBe(1024);
  });

  it('parseStoredFog rejects bad sizes, lengths and tail bits', () => {
    expect(parseStoredFog('{"c":0,"r":4,"b":""}')).toBeNull();
    expect(parseStoredFog('{"c":2000,"r":2000,"b":""}')).toBeNull();
    expect(parseStoredFog('{"c":4,"r":4,"b":"AAAA"}')).toBeNull();
    // 3 × 3 = 9 cells = 2 bytes; bit 9 (byte 1, bit 1) lies past the end.
    expect(parseStoredFog(JSON.stringify({ c: 3, r: 3, b: btoa('\u0000\u0002') }))).toBeNull();
    expect(parseStoredFog(JSON.stringify({ c: 3, r: 3, b: btoa('\u00ff\u0001') }))?.cols).toBe(3);
  });
});
