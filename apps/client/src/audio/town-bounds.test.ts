import type { MapProp, ZoneScene } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { isInsideTown, townBounds, townSpots } from './town-bounds';

const RULES = { town_fallback_radius_m: 30 };
const ZONE = { spawnX: 60, spawnZ: 140 };

function prop(
  model: MapProp['model'],
  x: number,
  z: number,
  extra: Partial<MapProp> = {},
): MapProp {
  return { model, x, z, rot: 0, scale: 1, ...extra };
}

function sceneWith(props: MapProp[]): ZoneScene {
  return {
    id: 'map.test',
    source: 'test.tmj',
    width_m: 256,
    depth_m: 256,
    ground: { cell_size_m: 256, cols: 1, rows: 1, palette: ['grass'], runs: [1, 0] },
    spawns: [],
    areas: [],
    props,
  };
}

describe('townBounds', () => {
  it('boxes the footprints of the wall and gate props (width along x, depth along z, × scale)', () => {
    const scene = sceneWith([
      prop('wall', 30, 100, { width: 12, depth: 1 }),
      prop('wall', 90, 180, { width: 1, depth: 12, scale: 2 }),
      prop('gate', 60, 100, { width: 4, depth: 2 }),
      prop('house', 500, 500, { width: 50, depth: 50 }),
      prop('tree_oak', -100, -100),
    ]);
    expect(townBounds(ZONE, scene, RULES)).toEqual({
      kind: 'box',
      minX: 24,
      maxX: 91,
      minZ: 99,
      maxZ: 192,
    });
  });

  it('turns the footprint by rot (a wall along z stays on its line)', () => {
    const bounds = townBounds(
      ZONE,
      sceneWith([prop('wall', 50, 100, { width: 12, depth: 1, rot: -Math.PI / 2 })]),
      RULES,
    );
    expect(bounds.kind).toBe('box');
    if (bounds.kind !== 'box') return;
    expect(bounds.minX).toBeCloseTo(49.5, 6);
    expect(bounds.maxX).toBeCloseTo(50.5, 6);
    expect(bounds.minZ).toBeCloseTo(94, 6);
    expect(bounds.maxZ).toBeCloseTo(106, 6);
  });

  it('fits the greenhollow walls, so the beginner route east of the gate is field', () => {
    // Snapshot of the town walls of map.greenhollow (tools/map-gen, M4.2): rows along x at
    // z 100.5 and 171.5, columns along z (rot -1.571) at x 24.5 and 95.5, gate in the east wall.
    const turned = { depth: 1, rot: -1.571 };
    const scene = sceneWith([
      ...[30, 42, 54, 66, 78, 90].flatMap((x) => [
        prop('wall', x, 100.5, { width: 12, depth: 1 }),
        prop('wall', x, 171.5, { width: 12, depth: 1 }),
      ]),
      ...[106.833, 118.5, 130.167, 141.833, 153.5, 165.167].map((z) =>
        prop('wall', 24.5, z, { ...turned, width: 11.67 }),
      ),
      ...[106.167, 116.5, 126.833, 145.167, 155.5, 165.833].map((z) =>
        prop('wall', 95.5, z, { ...turned, width: 10.33 }),
      ),
      prop('gate', 95.5, 136, { width: 8, depth: 1.2, rot: -1.571 }),
    ]);
    const bounds = townBounds(ZONE, scene, RULES);
    expect(bounds.kind).toBe('box');
    if (bounds.kind !== 'box') return;
    expect(bounds.minX).toBeCloseTo(24, 2);
    expect(bounds.maxX).toBeCloseTo(96.1, 2);
    expect(bounds.minZ).toBeCloseTo(100, 2);
    expect(bounds.maxZ).toBeCloseTo(172, 2);

    const padding = 4; // content/audio.yaml rules.town_padding_m
    // Inside the walls: town when entering and when staying.
    expect(isInsideTown(bounds, { x: 60, z: 136 }, 0)).toBe(true);
    expect(isInsideTown(bounds, { x: 94, z: 136 }, 0)).toBe(true);
    // M4.2 beginner route (M4.2.md §5): gate fork S1, waypoint, meadow corner S2 – field after
    // leaving the town, not only near the meadow.
    for (const point of [
      { x: 103.5, z: 131.5 },
      { x: 104, z: 112 },
      { x: 101.5, z: 97 },
    ]) {
      expect(isInsideTown(bounds, point, padding)).toBe(false);
      expect(isInsideTown(bounds, point, 0)).toBe(false);
    }
  });

  it('treats a wall without a footprint as a point', () => {
    expect(
      townBounds(ZONE, sceneWith([prop('wall', 10, 20), prop('gate', 30, 40)]), RULES),
    ).toEqual({ kind: 'box', minX: 10, maxX: 30, minZ: 20, maxZ: 40 });
  });

  it('falls back to a circle around the spawn without a scene or without walls', () => {
    const circle = { kind: 'circle', x: 60, z: 140, radius: 30 };
    expect(townBounds(ZONE, null, RULES)).toEqual(circle);
    expect(townBounds(ZONE, sceneWith([prop('house', 60, 140, { width: 8 })]), RULES)).toEqual(
      circle,
    );
  });
});

describe('townSpots (M6.3)', () => {
  const rect = (x: number, z: number, width: number, depth: number) => ({ x, z, width, depth });
  const AREAS = [
    { kind: 'town', rect: rect(24, 100, 72, 72) },
    { kind: 'landmark', rect: rect(300, 300, 20, 20) },
    { kind: 'town', rect: rect(370, 380, 40, 40) },
    { kind: 'town', rect: rect(428, 1224, 266, 218) },
  ] as const;
  const scene = sceneWith([
    prop('wall', 24.5, 136, { width: 1, depth: 72 }),
    prop('gate', 95.5, 136, { width: 1, depth: 8 }),
    prop('town_wall', 530, 1232, { width: 12, depth: 1.8 }),
    prop('quay_wall', 526, 1404, { width: 11, depth: 1 }),
  ]);

  it('keeps the walls of the start town and adds the rectangle of every other town area', () => {
    const spots = townSpots(ZONE, scene, RULES, AREAS);
    expect(spots.map((spot) => spot.context)).toEqual(['town', 'town', 'port']);
    expect(spots[0]?.bounds).toEqual(townBounds(ZONE, scene, RULES));
    expect(spots[1]?.bounds).toEqual({ kind: 'box', minX: 370, maxX: 410, minZ: 380, maxZ: 420 });
  });

  it('never lets the walls of the port stretch the start town over the field between them', () => {
    const spots = townSpots(ZONE, scene, RULES, AREAS);
    const at = (x: number, z: number) =>
      spots.find((spot) => isInsideTown(spot.bounds, { x, z }, 0))?.context ?? 'field';
    expect(at(60, 140)).toBe('town');
    expect(at(520, 1300)).toBe('port');
    for (const [x, z] of [
      [300, 700],
      [500, 1100],
      [520, 1200],
    ] as const) {
      expect(at(x, z)).toBe('field');
    }
  });

  it('has only the start town without a guide or a map', () => {
    expect(townSpots(ZONE, null, RULES, [])).toEqual([
      { bounds: { kind: 'circle', x: 60, z: 140, radius: 30 }, context: 'town' },
    ]);
  });
});

describe('isInsideTown', () => {
  const box = { kind: 'box', minX: 0, maxX: 100, minZ: 0, maxZ: 50 } as const;
  const circle = { kind: 'circle', x: 0, z: 0, radius: 10 } as const;

  it('needs strictly inside without padding (entering)', () => {
    expect(isInsideTown(box, { x: 50, z: 25 }, 0)).toBe(true);
    expect(isInsideTown(box, { x: 100, z: 25 }, 0)).toBe(false);
    expect(isInsideTown(box, { x: 50, z: 0 }, 0)).toBe(false);
    expect(isInsideTown(circle, { x: 9.9, z: 0 }, 0)).toBe(true);
    expect(isInsideTown(circle, { x: 10, z: 0 }, 0)).toBe(false);
  });

  it('accepts the padded edge (staying)', () => {
    expect(isInsideTown(box, { x: 104, z: 25 }, 4)).toBe(true);
    expect(isInsideTown(box, { x: 104.1, z: 25 }, 4)).toBe(false);
    expect(isInsideTown(box, { x: 50, z: -4 }, 4)).toBe(true);
    expect(isInsideTown(circle, { x: 0, z: 14 }, 4)).toBe(true);
    expect(isInsideTown(circle, { x: 0, z: 14.1 }, 4)).toBe(false);
  });
});
