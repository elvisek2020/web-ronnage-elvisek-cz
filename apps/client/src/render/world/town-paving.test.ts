/** M6.3: paving of a walled town read from its props, and the bed of a harbour beside its masonry. */
import type { MapProp } from '@ronnage/content-schema';
import type { CollisionGrid } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { COAST, coastGround, coastScene } from './fake-coast';
import { HARBOUR_BED_M } from './harbour-bed';
import { DEFAULT_TERRAIN_DETAIL, tileChannels, tileFragmentCode } from './terrain-world-material';
import { createTerrainHeights } from './terrain-heights';
import { buildTileArrays, planTerrainChannels } from './terrain-tiles';
import { insidePaving, pavingColorGlsl, townPavingOf } from './town-paving';

const prop = (model: MapProp['model'], x: number, z: number, extra: Partial<MapProp> = {}) => ({
  model,
  x,
  z,
  rot: 0,
  scale: 1,
  ...extra,
});

const TOWN: MapProp[] = [
  prop('town_wall', 100, 100),
  prop('town_wall', 200, 150),
  prop('town_wall', 150, 90),
  prop('town_gate', 150, 90, { width: 6 }),
  prop('fountain', 150, 140, { width: 5, depth: 5 }),
  prop('quay_wall', 150, 191.25, { width: 12 }),
  prop('quay_wall', 160, 200, { width: 12, rot: Math.PI / 2 }),
];

describe('town paving', () => {
  it('reads the walls, the square, the main streets and the quay from the props', () => {
    const paving = townPavingOf(TOWN)!;
    expect(insidePaving(paving, 150, 120)).toBe(true);
    expect(insidePaving(paving, 90, 120)).toBe(false);
    expect(paving.quayZ).toBe(190);
    expect(paving.fountain).toEqual({ x: 150, z: 140, radius: 2.5 });
    // One street from the gate, one from the quay; both end at the edge of the square.
    expect(paving.streets).toHaveLength(2);
    for (const street of paving.streets) {
      expect(Math.hypot(street.x1 - 150, street.z1 - 140)).toBeCloseTo(19.5);
    }
    expect(townPavingOf([prop('fountain', 1, 1)])).toBeNull();
    expect(townPavingOf([prop('town_wall', 1, 1)])).toBeNull();
  });

  it('wears a track from the crane to the doors of the warehouses near it', () => {
    const paving = townPavingOf([
      ...TOWN,
      prop('crane', 130, 188),
      prop('warehouse', 120, 170, { width: 12, depth: 10 }),
      prop('warehouse', 190, 170, { width: 12, depth: 10 }),
    ])!;
    expect(townPavingOf(TOWN)?.tracks).toEqual([]);
    expect(paving.tracks).toEqual([{ x0: 130, z0: 186, x1: 120, z1: 175.6 }]);
    expect(pavingColorGlsl(paving)).toContain('pvRut');
    expect(pavingColorGlsl(townPavingOf(TOWN)!)).not.toContain('pvRut');
  });

  it('changes the tile shader only on a map with a walled town', () => {
    const plan = planTerrainChannels(null);
    const channels = tileChannels(plan, [], DEFAULT_TERRAIN_DETAIL, 6, () => null);
    const code = (paving: Parameters<typeof tileFragmentCode>[3]) =>
      tileFragmentCode(channels, DEFAULT_TERRAIN_DETAIL, plan.channelOf.rock, paving);
    expect(code(null)).not.toContain('terrainTown');
    const town = code({ layout: townPavingOf(TOWN)!, channel: plan.channelOf.cobble });
    expect(town).toContain('terrainPave = blend');
    expect(town).toContain('pvQuay');
  });

  it('cuts ground borders sharper inside the walls', () => {
    const heights = createTerrainHeights(coastScene());
    const plan = planTerrainChannels(null);
    const paving = townPavingOf([
      prop('town_wall', 40, 60),
      prop('town_wall', 120, 88),
      prop('fountain', 80, 75, { width: 4 }),
    ]);
    const mixed = (sharp: boolean) => {
      const tile = buildTileArrays(
        heights,
        plan,
        { tx: 1, tz: 1, step: 1 },
        null,
        sharp ? paving : null,
      );
      let n = 0;
      for (let i = 0; i < tile.gridVertices; i++) {
        const cobble = tile.splatA[i * 4 + plan.channelOf.cobble]!;
        if (cobble > 0 && cobble < 255) n++;
      }
      return n;
    };
    expect(mixed(true)).toBeLessThan(mixed(false) * 0.75);
  });
});

describe('harbour bed', () => {
  const cellSize = 0.5;
  const cols = COAST.width * 2;
  const rows = COAST.depth * 2;
  const blocked = Uint8Array.from({ length: cols * rows }, (_, i) => {
    const x = ((i % cols) + 0.5) * cellSize;
    const z = (Math.floor(i / cols) + 0.5) * cellSize;
    return coastGround(x, z) === 'water' ? 1 : 0;
  });
  const collision: CollisionGrid = { cols, rows, cellSize, blocked };

  it('falls away right behind the masonry and never under a walkable cell', () => {
    const plain = createTerrainHeights(coastScene());
    const heights = createTerrainHeights(coastScene(), undefined, { collision });
    // Beside the pier (x 78–82) and in front of the quay (z 90).
    expect(heights.groundAt(85, 96)).toBeCloseTo(HARBOUR_BED_M, 1);
    expect(heights.groundAt(70, 93)).toBeCloseTo(HARBOUR_BED_M, 1);
    for (const [x, z] of [
      [80, 100],
      [78.2, 105],
      [70, 89.8],
      [90, 85],
    ] as const) {
      expect(heights.groundAt(x, z), `${x}, ${z}`).toBeCloseTo(plain.groundAt(x, z), 5);
    }
    // A natural beach keeps its slope.
    expect(heights.groundAt(125, 92)).toBeCloseTo(plain.groundAt(125, 92), 5);
  });
});
