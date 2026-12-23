import type { ZoneScene } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { FIREFLY_CELL_M, fireflyGround } from './firefly-ground';

/** 32 m wide; grass, with cobble in the right half and water below z 1104. */
function scene(depth: number): ZoneScene {
  const cell = 4;
  const [cols, rows] = [8, depth / cell];
  const runs: number[] = [];
  for (let row = 0; row < rows; row++) {
    if (row * cell >= 1104) runs.push(cols, 2);
    else runs.push(cols / 2, 0, cols / 2, 1);
  }
  return {
    ground: { cols, rows, cell_size_m: cell, palette: ['grass', 'cobble', 'water'], runs },
  } as unknown as ZoneScene;
}

describe('ground of the fireflies (M6.3)', () => {
  it('closes streets and the sea of the coast and leaves the old zone alone', () => {
    const mask = fireflyGround(scene(1200));
    expect(mask).not.toBeNull();
    if (!mask) return;
    const at = (x: number, z: number) =>
      mask.data[Math.floor(z / FIREFLY_CELL_M) * mask.cols + Math.floor(x / FIREFLY_CELL_M)];
    expect(at(6, 1060)).toBe(255);
    expect(at(26, 1060)).toBe(0);
    expect(at(6, 1150)).toBe(0);
    expect(at(26, 500)).toBe(255);
    expect([mask.width, mask.depth]).toEqual([32, 1200]);
  });

  it('is not needed on a map without a coast', () => {
    expect(fireflyGround(scene(512))).toBeNull();
  });
});
