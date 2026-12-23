import type { MapProp, PropStyle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { boatMirrorGeometry, createBoatMirrors, planBoatMirrors } from './boat-mirrors';
import { planTownSectors } from './town-plan';

const boat = (x: number, style?: PropStyle): MapProp => ({
  model: 'boat',
  x,
  z: 20,
  rot: 0.4,
  scale: 1,
  width: 2,
  depth: 6,
  height: style === 'boat_sail' ? 12 : 1.4,
  ...(style ? { style } : {}),
});
const water = (x: number) => (x < 100 ? 0.2 : Number.NEGATIVE_INFINITY);
const plan = (props: MapProp[]) => planBoatMirrors(planTownSectors(props), water);

describe('boats on the water (M6.3)', () => {
  it('takes the boats that float, not those ashore and not the buoys', () => {
    const boats = plan([
      boat(10),
      boat(20, 'boat_sail'),
      boat(30, 'boat_upturned'),
      boat(40, 'boat_buoys'),
      boat(150),
    ]);
    expect(boats.map(({ x }) => x)).toEqual([10, 20]);
    expect(boats[0]).toMatchObject({ level: 0.2, mast: 0 });
    expect(boats[1]?.mast).toBe(12);
  });

  it('lies flat on the water, soft at the rim, and knows the height of every point', () => {
    const boats = plan([boat(10), boat(20, 'boat_sail')]);
    const geometry = boatMirrorGeometry(boats)!;
    const position = geometry.getAttribute('position');
    const mirror = geometry.getAttribute('mirror');
    for (let i = 0; i < position.count; i++) {
      expect(position.getY(i)).toBeCloseTo(0.2);
      expect(mirror.getZ(i)).toBeGreaterThan(0);
      // Only full or empty directions: the shader tells hull points by them.
      const out = Math.hypot(mirror.getX(i), mirror.getY(i));
      expect(Math.min(Math.abs(out), Math.abs(out - 1))).toBeLessThan(1e-5);
      // The outermost points are the ones without any cover.
      const far = Math.hypot(position.getX(i) - boats[0]!.x, position.getZ(i) - boats[0]!.z);
      if (i < 37 && far > boats[0]!.length / 2 + 0.3) expect(mirror.getW(i)).toBe(0);
    }
    // Few enough to be free on every quality.
    expect(geometry.getIndex()!.count / 3 / boats.length).toBeLessThan(70);
  });

  it('is nothing without a boat', () => {
    const uniforms = {} as Parameters<typeof createBoatMirrors>[1];
    expect(createBoatMirrors([], uniforms)).toBeNull();
  });
});
