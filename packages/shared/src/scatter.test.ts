import { describe, expect, it } from 'vitest';
import {
  presetFor,
  scatterCell,
  SCATTER_CELL_M,
  SCATTER_PRESETS,
  SCATTER_SEED,
  type ScatterLookup,
} from './scatter';

const forest: ScatterLookup = { biomeAt: () => 'dusk_forest', groundAt: () => 'forest' };

describe('scatterCell (M6.2 shared scatter)', () => {
  it('is deterministic and stays inside its cell', () => {
    const a = scatterCell(20261221, 20, 3, forest);
    const b = scatterCell(20261221, 20, 3, forest);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);
    for (const tree of a) {
      expect(tree.x).toBeGreaterThanOrEqual(20 * SCATTER_CELL_M);
      expect(tree.x).toBeLessThan(21 * SCATTER_CELL_M);
      expect(tree.z).toBeGreaterThanOrEqual(3 * SCATTER_CELL_M);
      expect(tree.z).toBeLessThan(4 * SCATTER_CELL_M);
    }
  });

  it('never scatters in the valley or on roads', () => {
    expect(presetFor('valley', 'forest')).toBeNull();
    expect(presetFor('glades', 'dirt')).toBeNull();
    expect(scatterCell(1, 2, 2, { biomeAt: () => 'valley', groundAt: () => 'grass' })).toEqual([]);
  });

  it('depends on the seed', () => {
    expect(scatterCell(1, 20, 3, forest)).not.toEqual(scatterCell(2, 20, 3, forest));
  });
});

describe('scatter presets (M6.2 §3.7, docs/maps.md)', () => {
  it('blocks at most 1.68 m around a candidate (roads keep a 1.5 m verge)', () => {
    for (const grounds of Object.values(SCATTER_PRESETS)) {
      for (const preset of Object.values(grounds ?? {})) {
        for (const rule of preset?.kinds ?? []) {
          if (rule.blocks === 'round') {
            expect((rule.radiusM ?? 0) * rule.scale[1]).toBeLessThanOrEqual(1.68 + 1e-9);
          }
        }
      }
    }
  });

  it('never blocks on sand, the verge of every road', () => {
    for (const grounds of Object.values(SCATTER_PRESETS)) {
      const sand = grounds?.sand;
      for (const rule of sand?.kinds ?? []) expect(rule.blocks).toBe('none');
    }
  });

  it('exports the seed of the world scatter', () => {
    expect(Number.isInteger(SCATTER_SEED)).toBe(true);
    expect(SCATTER_SEED).toBeGreaterThan(0);
  });
});
