import { describe, expect, it } from 'vitest';
import {
  createFog,
  encodeFog,
  fogSize,
  isRevealed,
  loadFogGrid,
  revealAround,
  revealedCount,
} from './fog';

describe('M6.3: the map fog of the zone that grew south', () => {
  it('keeps every explored cell of the 1024 m zone and leaves the coast unexplored', () => {
    const old = createFog(1024, 1024);
    revealAround(old, 60, 140, 30);
    revealAround(old, 1000, 1010, 30);
    const { cols, rows } = fogSize(1024, 1536);
    expect(rows * 2).toBe(cols * 3);
    const loaded = loadFogGrid(encodeFog(old), cols, rows);
    expect(loaded?.migrated).toBe(true);
    const fog = loaded!.fog;
    expect(revealedCount(fog)).toBe(revealedCount(old));
    for (let row = 0; row < old.rows; row++)
      for (let col = 0; col < old.cols; col++)
        if (isRevealed(old, col, row)) expect(isRevealed(fog, col, row)).toBe(true);
    // The new land can be explored and survives the next load.
    expect(revealAround(fog, 508, 1299, 30)).toBeGreaterThan(0);
    const again = loadFogGrid(encodeFog(fog), cols, rows);
    expect(again?.migrated).toBe(false);
    expect(revealedCount(again!.fog)).toBe(revealedCount(fog));
  });
});
