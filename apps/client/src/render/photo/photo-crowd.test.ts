import { describe, expect, it } from 'vitest';
import { decodeWorn } from '@ronnage/protocol';
import { hasContent, shippedCatalogs } from '../figures/wardrobe/shipped-fixture';
import { crowdOf, CrowdWalk } from './photo-crowd';

const MIDDLE = { x: 100, z: 200 };

describe.skipIf(!hasContent)('the crowd of the photo mode (M6.5)', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);

  it('is the same every time, mixed, and wears only what its classes may wear', () => {
    const people = crowdOf(50, items, render, MIDDLE);
    expect(crowdOf(50, items, render, MIDDLE)).toEqual(people);
    expect(new Set(people.map(({ snapshot }) => snapshot.id)).size).toBe(50);
    expect(new Set(people.map(({ snapshot }) => snapshot.worn)).size).toBe(50);
    for (const { snapshot } of people) {
      const worn = Object.values(decodeWorn(snapshot.worn!));
      expect(worn.length).toBeGreaterThan(0);
      for (const id of [...worn, snapshot.weapon, snapshot.offhand].filter(Boolean)) {
        const { classes } = items.items[id]!;
        expect(classes === null || classes.includes(snapshot.classId), id).toBe(true);
      }
    }
    // Nobody stands inside of somebody else or of the figure in the middle.
    const places = [{ dx: 0, dz: 0 }, ...people];
    places.forEach((a, i) => {
      for (const b of places.slice(i + 1)) {
        expect(Math.hypot(a.dx - b.dx, a.dz - b.dz)).toBeGreaterThan(1);
      }
    });
  });

  it('stands still or walks round the middle, ten positions a second', () => {
    const people = crowdOf(3, items, render, MIDDLE);
    const still = new CrowdWalk(people, MIDDLE, 0);
    expect(still.step(1000)).toEqual(people.map(({ snapshot }) => snapshot));
    expect(still.step(2000)).toEqual([]);

    const walk = new CrowdWalk(people, MIDDLE, 5);
    const [first] = walk.step(1000);
    expect(walk.step(1050)).toEqual([]);
    const [second] = walk.step(1100);
    expect(second!.moving).toBe(true);
    const way = Math.hypot(second!.x - first!.x, second!.z - first!.z);
    expect(way).toBeCloseTo(0.5, 1);
    // It looks where it goes (heading 0 = +z).
    const heading = Math.atan2(second!.x - first!.x, second!.z - first!.z);
    expect(Math.abs(Math.sin(heading - second!.heading))).toBeLessThan(0.2);
  });
});
