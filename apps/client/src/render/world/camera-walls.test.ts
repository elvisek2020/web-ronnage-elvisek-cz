import type { MapProp } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { cameraWallsOf, visitWalls, wallDistance } from './camera-walls';

const prop = (model: MapProp['model'], extra: Partial<MapProp> = {}): MapProp => ({
  model,
  x: 50,
  z: 50,
  rot: 0,
  scale: 1,
  ...extra,
});
const flat = () => 2;

describe('camera walls (M4.14)', () => {
  it('takes solid buildings only, tops above the ground they stand on', () => {
    const walls = cameraWallsOf(
      {
        props: [
          prop('wall', { width: 12, depth: 1, height: 3.5 }),
          prop('tree_oak'),
          prop('bush'),
          prop('fence', { width: 12, depth: 0.2, height: 1.2 }),
          prop('house', { width: 12, depth: 10, height: 5 }),
        ],
      },
      flat,
    );
    expect(walls).toHaveLength(2);
    expect(walls[0]?.top).toBeGreaterThan(2 + 3.5);
    expect(walls[1]?.top).toBeGreaterThan(2 + 4.5);
  });

  it('a gate blocks with its posts, not in the opening', () => {
    const walls = cameraWallsOf(
      { props: [prop('gate', { width: 8, depth: 1.2, height: 5 })] },
      flat,
    );
    expect(walls).toHaveLength(2);
    const hit = (x: number) => {
      let nearest: number | null = null;
      visitWalls(walls, x, 40, 0, 1, 30, (distance) => (nearest = distance));
      return nearest;
    };
    expect(hit(50)).toBeNull();
    expect(hit(54.6)).toBeCloseTo(9.25, 5);
    expect(hit(45.4)).toBeCloseTo(9.25, 5);
  });

  it('M6.3: leaves the town to the fade of its buildings', () => {
    const props = (['town_house', 'inn', 'town_wall', 'round_tower', 'town_gate'] as const).map(
      (model) => prop(model),
    );
    expect(cameraWallsOf({ props }, flat)).toHaveLength(0);
  });

  it('measures the entry distance, also of a turned box', () => {
    const [wall] = cameraWallsOf({ props: [prop('wall', { width: 12, depth: 1 })] }, flat);
    expect(wallDistance(wall!, 50, 40, 0, 1, 30)).toBeCloseTo(9.5);
    expect(wallDistance(wall!, 50, 40, 0, 1, 9)).toBeNull(); // beyond the reach
    expect(wallDistance(wall!, 50, 40, 0, -1, 30)).toBeNull(); // behind
    expect(wallDistance(wall!, 57, 40, 0, 1, 30)).toBeNull(); // beside
    expect(wallDistance(wall!, 50, 50, 0, 1, 30)).toBeNull(); // starts inside
    const [turned] = cameraWallsOf(
      { props: [prop('wall', { width: 12, depth: 1, rot: Math.PI / 2 })] },
      flat,
    );
    expect(wallDistance(turned!, 50, 40, 0, 1, 30)).toBeCloseTo(4);
    expect(wallDistance(turned!, 40, 50, 1, 0, 30)).toBeCloseTo(9.5);
  });
});
