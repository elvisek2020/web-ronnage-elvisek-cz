import { encodeGroundRuns, type WorldGuideWaystone, type ZoneScene } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { exploredShare } from '../atlas/atlas-model';
import { createFog, encodeFog, isRevealed, revealAround, revealedCount } from './fog';
import { knownRegions, paperOf, shownFog, zoneRegionsOf } from './known-regions';

const stone = (id: string, x: number, z: number, knownByDefault = false): WorldGuideWaystone => ({
  id,
  nameKey: `waystone.${id}.name`,
  x,
  z,
  knownByDefault,
});

/** 160 × 160 m = 20 × 20 cells: `valley` west of a jagged border at column 8, `glades` east of it. */
const COLS = 20;
const border = (row: number) => 8 + (row % 2);
const cells = Array.from({ length: COLS * COLS }, (_, i) =>
  i % COLS < border(Math.floor(i / COLS)) ? 0 : 1,
);
const BIOME: NonNullable<ZoneScene['biome']> = {
  cell_size_m: 8,
  cols: COLS,
  rows: COLS,
  palette: ['valley', 'glades'],
  runs: encodeGroundRuns(cells),
};
const STONES = [stone('lipovec', 20, 80, true), stone('hvozd', 120, 80)];
const regions = zoneRegionsOf({ biome: BIOME }, STONES);

const paperAt = (fog: { paper: Uint8Array; cols: number }, col: number, row: number) =>
  fog.paper[row * fog.cols + col];

describe('regions of known waystones (M4.17)', () => {
  it('a stone known by default counts for everybody, the others once found', () => {
    if (!regions) throw new Error('no regions');
    expect([...knownRegions(regions, new Set())]).toEqual([0]);
    expect([...knownRegions(regions, new Set(['hvozd', 'unknown_id']))].sort()).toEqual([0, 1]);
  });

  it('only the region where everybody begins is given; another stone everybody knows needs a visit', () => {
    const port = zoneRegionsOf({ biome: BIOME }, [...STONES, stone('kotvin', 140, 20, true)]);
    if (!port) throw new Error('no regions');
    const own = createFog(160, 160);
    // `discoveries` of the server names them from the first message on.
    const told = new Set(['lipovec', 'kotvin']);
    expect([...knownRegions(port, told, own)]).toEqual([0]);
    revealAround(own, 20, 80, 40);
    expect([...knownRegions(port, told, own)]).toEqual([0]);
    // It travelled there: the stone lies within its first steps.
    revealAround(own, 137, 22, 40);
    expect([...knownRegions(port, told, own)].sort()).toEqual([0, 1]);
  });

  it('a stone taught by a quest opens its land with the first visit, too', () => {
    const port = { ...stone('kotvin', 140, 20), taught: true as const };
    const taught = zoneRegionsOf({ biome: BIOME }, [...STONES, port]);
    if (!taught) throw new Error('no regions');
    const own = createFog(160, 160);
    expect([...knownRegions(taught, new Set(['kotvin']), own)]).toEqual([0]);
    revealAround(own, 137, 22, 40);
    expect([...knownRegions(taught, new Set(['kotvin']), own)].sort()).toEqual([0, 1]);
  });

  it('there are none without region cells or stones; a stone outside uncovers nothing', () => {
    expect(zoneRegionsOf({}, STONES)).toBeNull();
    expect(zoneRegionsOf(null, STONES)).toBeNull();
    expect(zoneRegionsOf({ biome: BIOME }, [])).toBeNull();
    const far = zoneRegionsOf({ biome: BIOME }, [stone('far', 900, -5, true)]);
    expect(far && knownRegions(far, new Set()).size).toBe(0);
  });

  it('uncovers exactly the odd shape of the region and leaves the stored fog alone', () => {
    const own = createFog(160, 160);
    revealAround(own, 150, 150, 20);
    const stored = encodeFog(own);
    const shown = shownFog(own, regions, new Set([0]));
    for (let row = 0; row < COLS; row++) {
      for (let col = 0; col < COLS; col++) {
        const wanted = col < border(row) || isRevealed(own, col, row);
        expect(isRevealed(shown, col, row)).toBe(wanted);
      }
    }
    expect(encodeFog(own)).toBe(stored);
    expect(shown.bits).not.toBe(own.bits);
  });

  it('fades over three rows at unseen land, not at the edge of the map', () => {
    const shown = shownFog(createFog(160, 160), regions, new Set([0]));
    const row = 10; // border at column 8
    expect([4, 5, 6, 7, 8].map((col) => paperAt(shown, col, row))).toEqual([0, 0, 77, 166, 255]);
    expect(paperAt(shown, 0, 0)).toBe(0);
  });

  it('nothing is „prozkoumáno“ before the first step, everything with all stones', () => {
    const gift = zoneRegionsOf({ biome: BIOME }, [
      stone('a', 5, 5, true),
      stone('b', 155, 155, false),
    ]);
    const at = (own: ReturnType<typeof createFog>, found: string[]) =>
      exploredShare(shownFog(own, gift, knownRegions(gift!, new Set(found))));
    expect(at(createFog(160, 160), [])).toBe(0);
    expect(at(createFog(160, 160), ['b'])).toBe(1);
    const own = createFog(160, 160);
    revealAround(own, 150, 150, 20);
    expect(at(own, [])).toBeGreaterThan(0);
    expect(at(own, [])).toBeLessThan(0.3);
    revealAround(own, 5, 5, 20); // steps in the region everybody sees count, too
    expect(at(own, [])).toBeGreaterThan(0.03);
  });

  it('two known neighbours have no seam, and own steps end the fade', () => {
    const own = createFog(160, 160);
    const both = shownFog(own, regions, new Set([0, 1]));
    expect(both.paper.every((share) => share === 0)).toBe(true);
    expect(revealedCount(both)).toBe(COLS * COLS);
    // The character walked over the border: no veil lies across its way.
    revealAround(own, 64, 84, 40);
    const walked = shownFog(own, regions, new Set([0]));
    expect([5, 6, 7, 8, 9].map((col) => paperAt(walked, col, 10))).toEqual([0, 0, 0, 0, 0]);
  });

  it('without regions it is the own fog', () => {
    const own = createFog(160, 160);
    revealAround(own, 60, 60, 40);
    const shown = shownFog(own, null, new Set());
    expect([...shown.bits]).toEqual([...own.bits]);
    expect([...paperOf(shown)]).toEqual([...paperOf(own)]);
  });
});
