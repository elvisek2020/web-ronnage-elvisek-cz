import type { CollisionGrid } from '@ronnage/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { nearestSpot, SPOT_INTERVAL_MS, SpotVisit, type Spot } from './spot-visit';

const ARCH: Spot = { id: 'arch', x: 20, z: 20, useRadiusM: 3 };
let self: { x: number; z: number } | null;
let said: string[];
let sends: boolean;
let walks: boolean;
let visit: SpotVisit<Spot>;

beforeEach(() => {
  self = { x: 20, z: 40 };
  [said, sends, walks] = [[], true, true];
  visit = new SpotVisit<Spot>({
    self: () => self,
    grid: () => null,
    moveTo(x, z) {
      // Every own walk is told to everybody, also to this one.
      visit.cancel();
      said.push(`walk ${x} ${z}`);
      return walks;
    },
    use({ id }) {
      said.push(`use ${id}`);
      return sends;
    },
  });
});

describe('the way to an arch or a bowl (R2.4)', () => {
  it('at hand it is used at once, from farther on arrival, once', () => {
    visit.interact(ARCH, 0);
    visit.update(10);
    self = { x: 20, z: 22.9 };
    visit.update(20); // at the very edge the server might still say „too far“
    self = { x: 20, z: 22.3 };
    visit.update(30);
    visit.update(40);
    expect(said).toEqual(['walk 20 20', 'use arch']);
    visit.interact(ARCH, 30 + SPOT_INTERVAL_MS - 1);
    expect(said).toHaveLength(2);
    visit.interact(ARCH, 30 + SPOT_INTERVAL_MS);
    expect(said.at(-1)).toBe('use arch');
  });

  it('another intent forgets it, and so does a walk that was refused', () => {
    visit.interact(ARCH, 0);
    visit.cancel();
    self = { x: 20, z: 21 };
    visit.update(10);
    walks = false;
    self = { x: 20, z: 40 };
    visit.interact(ARCH, 20);
    self = { x: 20, z: 21 };
    visit.update(30);
    expect(said).toEqual(['walk 20 20', 'walk 20 20']);
  });

  it('what did not go out can be asked again at once', () => {
    self = { x: 20, z: 21 };
    sends = false;
    visit.interact(ARCH, 0);
    visit.interact(ARCH, 1);
    expect(said).toEqual(['use arch', 'use arch']);
  });

  it('walks beside what is solid, on the side it comes from', () => {
    const cols = 80;
    const blocked = new Uint8Array(cols * cols);
    for (let row = 38; row <= 41; row += 1)
      for (let col = 38; col <= 41; col += 1) blocked[row * cols + col] = 1;
    const grid = { cols, rows: cols, cellSize: 0.5, blocked } as unknown as CollisionGrid;
    const solid = new SpotVisit<Spot>({
      self: () => self,
      grid: () => grid,
      moveTo: (x, z) => (said.push(`${x.toFixed(1)} ${z.toFixed(1)}`), true),
      use: () => true,
    });
    solid.interact(ARCH, 0);
    const [x, z] = said[0]!.split(' ').map(Number);
    expect(x).toBeCloseTo(20, 0);
    expect(z).toBeGreaterThanOrEqual(21);
    expect(z).toBeLessThan(22);
  });

  it('the nearest one within its own reach', () => {
    const other: Spot = { ...ARCH, id: 'other', x: 26 };
    const reach = ({ useRadiusM }: Spot) => useRadiusM;
    expect(nearestSpot([ARCH, other], { x: 22, z: 20 }, reach)?.id).toBe('arch');
    expect(nearestSpot([ARCH, other], { x: 23.5, z: 20 }, reach)?.id).toBe('other');
    expect(nearestSpot([ARCH, other], { x: 40, z: 20 }, reach)).toBeNull();
  });
});
