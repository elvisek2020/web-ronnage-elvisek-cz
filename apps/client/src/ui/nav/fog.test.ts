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
