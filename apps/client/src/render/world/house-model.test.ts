import type { MapProp } from '@ronnage/content-schema';
import type { BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { housePartsLocal } from './house-model';
import { houseShape } from './prop-placement';

const house = (rot: number, width: number, depth: number): MapProp => ({
  model: 'house',
  ...{ x: 10, z: 20, rot, scale: 1, width, depth, height: 5 },
});

/** Heights of the faces that look straight up. */
function lids(geometry: BufferGeometry): number[] {
  const [position, normal] = [geometry.getAttribute('position'), geometry.getAttribute('normal')];
  return Array.from({ length: position.count }, (_, i) => i)
    .filter((i) => normal.getY(i) > 0.999)
    .map((i) => position.getY(i));
}

describe('a house whose roof gives way to the camera', () => {
  it.each([house(0, 12, 9), house(1, 8.5, 11), house(0, 6, 6)])(
    'shows one lid, the walls, never two at one height that flicker',
    (prop) => {
      const parts = housePartsLocal(prop, 3);
      const wall = Math.max(...parts.wall.flatMap(({ geometry }) => lids(geometry)));
      const timber = Math.max(...parts.timber.flatMap(({ geometry }) => lids(geometry)));
      const { walls } = houseShape(prop);
      expect(wall - timber).toBeGreaterThan(0.005);
      // … and under a whole roof nothing of it is seen: it ends at the eaves.
      expect(wall - walls).toBeLessThan(0.02);
    },
  );
});
