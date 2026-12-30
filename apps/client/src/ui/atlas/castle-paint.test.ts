import type { WorldGuideArea, ZoneScene } from '@ronnage/content-schema';
import { CASTLE, CASTLE_FLOORS, CASTLE_WAYSTONE, castlePlaceAt } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { tinyScene } from '../../render/scene-fixture';
import { CASTLE_COLORS } from '../nav/palette';
import { minimapRasterSpec } from '../nav/raster-spec';
import { atlasDrawings } from './atlas-town';
import { CASTLE_PAINT_ORDER, castleBoxes, type CastlePaint } from './castle-paint';

const withCastle: ZoneScene = { ...tinyScene(), floors: [...CASTLE_FLOORS] };

describe('the castle on the maps (H1)', () => {
  const boxes = castleBoxes(withCastle);
  /** What lies on top at a point. */
  const paintAt = (x: number, z: number): CastlePaint | null =>
    boxes.findLast(({ x0, z0, x1, z1 }) => x >= x0 && x <= x1 && z >= z0 && z <= z1)?.paint ?? null;

  it('shows walls where nobody passes and floors where one walks', () => {
    const open: ReadonlySet<CastlePaint | null> = new Set<CastlePaint | null>([
      ...['garden', 'court', 'walk', 'room', 'bridge', 'stairs', 'tower'],
      null,
    ] as (CastlePaint | null)[]);
    const wrong: string[] = [];
    for (let x = 895.25; x < 1013; x += 0.5)
      for (let z = 489.25; z < 603; z += 0.5) {
        const place = castlePlaceAt(x, z);
        // The moat is water of the map, painted with every other.
        if (place === null || place === 'moat') continue;
        // The waystone has a mark of its own (`waystoneMarks`), the court goes on under it.
        if (Math.hypot(x - CASTLE_WAYSTONE.x, z - CASTLE_WAYSTONE.z) < 0.6) {
          expect(paintAt(x, z)).toBe('court');
          continue;
        }
        const paint = paintAt(x, z);
        if ((place !== 'solid') !== open.has(paint)) wrong.push(`${x},${z}: ${place} as ${paint}`);
      }
    expect(wrong).toEqual([]);
  });

  it('knows stairs, the way on the walls and the top of the tower', () => {
    const at = (x: number, z: number) => paintAt(CASTLE.x + x, CASTLE.z + z);
    expect(at(-22, 24.5)).toBe('stairs');
    expect(at(-5, -18)).toBe('stairs');
    expect(at(0, -28)).toBe('walk');
    expect(at(-34, -28)).toBe('walk');
    expect(at(25, 4)).toBe('tower');
    expect(at(6, -17)).toBe('room');
    expect(at(10, -17)).toBe('furniture');
    expect(at(-21, -17)).toBe('room');
    expect(at(0, 40)).toBe('bridge');
    expect(at(0, 10)).toBe('well');
  });

  it('is on the quick raster, too, and only where the castle is', () => {
    const size = { width: 0, depth: 0 };
    const plain = minimapRasterSpec(tinyScene(), size).ops.length;
    const ops = minimapRasterSpec(withCastle, size).ops.slice(plain);
    expect(ops).toHaveLength(boxes.length);
    expect(ops[0]).toMatchObject({ kind: 'rect', color: CASTLE_COLORS.garden });
    expect(castleBoxes(tinyScene())).toEqual([]);
    expect(CASTLE_PAINT_ORDER).toHaveLength(Object.keys(CASTLE_COLORS).length);
  });

  it('has its name beside it', () => {
    const area = (id: string, x: number, z: number, side: number): WorldGuideArea => ({
      ...{ id, nameKey: id, kind: 'landmark', levelRange: null },
      rect: { x, z, width: side, depth: side },
    });
    const areas = [area('strazov_bastion', 983, 496, 10), area('strazov', 896, 494, 100)];
    expect([...atlasDrawings(withCastle, areas)]).toEqual([
      ['strazov', expect.objectContaining({ x: CASTLE.x, z: CASTLE.z })],
    ]);
    expect(atlasDrawings(tinyScene(), areas).size).toBe(0);
  });
});
