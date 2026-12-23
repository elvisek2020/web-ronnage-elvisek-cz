import type { MapProp, WorldGuideArea, ZoneScene } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { atlasDrawings, atlasTownOps } from './atlas-town';

const prop = (model: MapProp['model'], x: number, z: number, extra: Partial<MapProp> = {}) => ({
  model,
  x,
  z,
  rot: 0,
  scale: 1,
  ...extra,
});
const scene = (props: MapProp[]): ZoneScene =>
  ({ id: 'map.town', width_m: 256, depth_m: 256, props }) as unknown as ZoneScene;

describe('town plan on the atlas (M6.3)', () => {
  const ops = atlasTownOps(
    scene([
      prop('town_wall', 50, 20, { width: 12 }),
      prop('town_wall', 20, 50, { width: 12, rot: Math.PI / 2 }),
      prop('round_tower', 20, 20),
      prop('town_gate', 50, 20, { width: 10 }),
      prop('temple', 60, 60, { width: 14, depth: 18, rot: Math.PI / 2 }),
      prop('town_house', 80, 60, { width: 8, depth: 10, style: 'timber', storeys: 2 }),
      prop('lighthouse', 120, 90),
      prop('lamp_post', 70, 70),
    ]),
  );
  const of = (kind: string) => ops.filter((op) => op.kind === kind);

  it('draws roofs first, then the walls, then towers, gates and signs', () => {
    expect(ops.map((op) => op.kind)).toEqual([
      'roof',
      'roof',
      'wall',
      'wall',
      'tower',
      'gate',
      'lighthouse',
    ]);
  });

  it('follows the turn of a wall and enlarges the landmarks', () => {
    const [north, west] = of('wall') as Extract<(typeof ops)[number], { kind: 'wall' }>[];
    expect(north!.x1 - north!.x0).toBeCloseTo(12.4);
    expect(north!.z0).toBeCloseTo(20);
    expect(Math.abs(west!.z1 - west!.z0)).toBeCloseTo(12.4);
    const roofs = of('roof') as Extract<(typeof ops)[number], { kind: 'roof' }>[];
    expect(roofs.at(-1)).toMatchObject({ x: 60, landmark: true });
    expect(roofs.at(-1)!.width).toBeGreaterThan(16);
  });

  it('draws nothing on a map without a walled town', () => {
    expect(atlasTownOps(scene([prop('house', 1, 1), prop('lighthouse', 5, 5)]))).toEqual([]);
  });
});

describe('drawings with a name beside them (M6.3)', () => {
  const area = (
    id: string,
    kind: WorldGuideArea['kind'],
    [x, z, width, depth]: [number, number, number, number],
  ): WorldGuideArea => ({
    id,
    nameKey: id,
    kind,
    levelRange: null,
    rect: { x, z, width, depth },
  });
  const areas = [
    area('mill', 'landmark', [100, 0, 24, 24]),
    area('light', 'landmark', [100, 80, 40, 40]),
    area('suburb', 'landmark', [150, 0, 60, 60]),
    area('barn', 'landmark', [0, 200, 20, 20]),
    area('port', 'town', [10, 10, 180, 180]),
    area('village', 'town', [200, 200, 40, 40]),
  ];
  const houses = [155, 165, 175, 185].map((x) =>
    prop('town_house', x, 30, { width: 8, depth: 6, style: 'timber', storeys: 1 }),
  );
  const walls = [
    prop('town_wall', 50, 20, { width: 60, depth: 2 }),
    prop('town_wall', 20, 50, { width: 60, depth: 2, rot: Math.PI / 2 }),
    prop('town_wall', 80, 50, { width: 60, depth: 2, rot: Math.PI / 2 }),
  ];
  const props = [
    ...walls,
    ...houses,
    prop('windmill', 112, 12),
    prop('lighthouse', 120, 100),
    prop('town_house', 10, 210, { width: 8, depth: 6, style: 'timber', storeys: 1 }),
  ];

  it('finds the walled town, the mill, the lighthouse and the suburb, not a lone house', () => {
    const drawings = atlasDrawings(scene(props), areas);
    expect([...drawings.keys()].sort()).toEqual(['light', 'mill', 'port', 'suburb']);
    // The ring of the walls, not the middle of the area.
    expect(drawings.get('port')).toMatchObject({ x: 50, halfX: 31 });
    expect(drawings.get('suburb')).toMatchObject({ x: 170, z: 30, halfX: 19, halfZ: 3 });
    expect(drawings.get('mill')).toMatchObject({ x: 112, z: 12 });
  });

  it('is empty on a map without a walled town', () => {
    expect(atlasDrawings(scene(props.slice(walls.length)), areas).size).toBe(0);
  });
});
