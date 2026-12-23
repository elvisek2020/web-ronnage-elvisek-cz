import { describe, expect, it } from 'vitest';
import {
  nearMobs,
  presetFor,
  scatterCell,
  scatterCleared,
  SCATTER_CELL_M,
  SCATTER_CLEARING_WANDER_M,
  SCATTER_CLEARINGS,
  SCATTER_PRESETS,
  SCATTER_SEED,
  STAND_MARGIN_M,
  standDensity,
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

describe('scatter clearings (M6.3, docs/maps.md)', () => {
  const meadow: ScatterLookup = { biomeAt: () => 'harbor_vale', groundAt: () => 'grass' };

  it('are proper rectangles and reach no further than their ragged edge', () => {
    for (const area of SCATTER_CLEARINGS) {
      expect(area.x1).toBeGreaterThan(area.x0);
      expect(area.z1).toBeGreaterThan(area.z0);
    }
    expect(scatterCleared(900, 900)).toBe(true); // the floor of Popelný kotel
    expect(scatterCleared(700, 300)).toBe(false);
  });

  it('keep every tree out of the inside of a clearing', () => {
    for (const area of SCATTER_CLEARINGS) {
      const m = SCATTER_CLEARING_WANDER_M;
      for (let cz = Math.floor(area.z0 / SCATTER_CELL_M); cz * SCATTER_CELL_M < area.z1; cz++) {
        for (let cx = Math.floor(area.x0 / SCATTER_CELL_M); cx * SCATTER_CELL_M < area.x1; cx++) {
          const inside = scatterCell(SCATTER_SEED, cx, cz, meadow).filter(
            ({ x, z }) => x > area.x0 + m && x < area.x1 - m && z > area.z0 + m && z < area.z1 - m,
          );
          expect(inside).toEqual([]);
        }
      }
    }
  });
});

describe('open woods (M4.17, ADR 0060)', () => {
  const cellsOf = (cx0: number, cz0: number, cx1: number, cz1: number, lookup: ScatterLookup) => {
    const out = [];
    for (let cz = cz0; cz < cz1; cz++)
      for (let cx = cx0; cx < cx1; cx++) out.push(...scatterCell(SCATTER_SEED, cx, cz, lookup));
    return out.filter((tree) => tree.blocks !== 'none');
  };
  const perHectare = (trees: number, cells: number) =>
    trees / ((cells * SCATTER_CELL_M ** 2) / 1e4);

  it('keep a trunk every eight metres at most, rarer where mobs live', () => {
    const glade: ScatterLookup = { biomeAt: () => 'glades', groundAt: () => 'forest' };
    const wild = cellsOf(20, 9, 32, 20, glade).filter(({ x, z }) => !nearMobs(x, z, 4));
    expect(perHectare(wild.length, 12 * 11)).toBeLessThan(160);
    // 800–896 × 64–96 lies inside the mob area dusk_forest_2.
    const hunted = cellsOf(25, 2, 28, 3, forest);
    expect(perHectare(hunted.length, 3)).toBeLessThan(90);
  });

  it('gather in stands in the two dark woods, never near mobs', () => {
    const trees = cellsOf(20, 1, 32, 9, forest);
    const inStand = trees.filter(({ x, z }) => standDensity('dusk_forest', x, z) > 0.5);
    expect(inStand.length).toBeGreaterThan(200);
    expect(inStand.some(({ x, z }) => nearMobs(x, z, STAND_MARGIN_M))).toBe(false);
    expect(standDensity('glades', 700, 200)).toBe(0);
    // A clearing between them for every stand: most of the wood is open.
    let covered = 0;
    let points = 0;
    for (let z = 20; z < 280; z += 4)
      for (let x = 600; x < 1000; x += 4) {
        points++;
        if (standDensity('dusk_forest', x, z) > 0.5) covered++;
      }
    expect(covered / points).toBeGreaterThan(0.05);
    expect(covered / points).toBeLessThan(0.35);
  });

  it('are dense only along the western edge of the alder wood', () => {
    const alder: ScatterLookup = { biomeAt: () => 'alder_wood', groundAt: () => 'forest' };
    const west = cellsOf(0, 26, 2, 32, alder);
    const east = cellsOf(8, 28, 11, 32, alder);
    expect(west.length / 12).toBeGreaterThan(1.5 * (east.length / 12));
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
