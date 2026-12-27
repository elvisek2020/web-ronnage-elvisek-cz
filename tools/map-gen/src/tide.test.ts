/**
 * P1 (docs/milestones/T1.md §7.1, ADR 0095): the land the tide lays bare, on the compiled map of the real content. What the water does
 * follows from the layer `map.tide`, so the numbers here are those of the simulation and of the client.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import {
  decodeHeightField,
  heightFieldAt,
  type ContentBundle,
  type DecodedHeightField,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import {
  chainLinksOf,
  openGullies,
  openTideGround,
  smoothLine,
  tideKindAt,
  type TideGround,
} from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { mulberry32 } from './random';
import {
  TIDE_ARRIVALS,
  TIDE_BOATS,
  TIDE_CHAIN,
  TIDE_FIND_PLACES,
  TIDE_GULLIES,
  TIDE_NPC_POINTS,
  TIDE_RESPAWN_POINTS,
  TIDE_SEA_M,
  TIDE_SHELF,
  TIDE_STONE,
  TIDE_WAYSTONES,
  type Point,
} from './index';
import { TIDE_Z0 } from './tide-layout';
import { BREATH } from './tide-shape';
import { walkGround, type WalkGround } from './walk-testing';

let content: ContentBundle;
let zone: Zone;
let tide: NonNullable<Zone['tide']>;
let map: ZoneMap;
let walk: WalkGround;
let water: TideGround;
let heights: DecodedHeightField;

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
  zone = content.zones['zone.greenhollow']!;
  tide = zone.tide!;
  map = content.maps[zone.map!]!;
  walk = walkGround(map);
  water = openTideGround(map, tide, content.balance.tide!)!;
  heights = decodeHeightField(map.height!);
});

const heightAt = (x: number, z: number): number => heightFieldAt(heights, x, z);
/** Depth of high water over the ground (m), negative on dry land. */
const depthAt = (x: number, z: number): number =>
  tide.sea_m[0] + (tide.sea_m[1] - tide.sea_m[0]) * water.riseAt(x, z) - heightAt(x, z);
/** Middles of the cells of a metre of the new land. */
function forLand(fn: (x: number, z: number, ground: string) => void): void {
  for (let z = TIDE_Z0 + 0.5; z < zone.size.depth; z++) {
    for (let x = 0.5; x < 800; x++) fn(x, z, walk.groundAt(x, z));
  }
}
const near =
  (at: Point, metres: number) =>
  (p: Point): boolean =>
    Math.hypot(p.x - at.x, p.z - at.z) <= metres;

describe('the numbers of the generator are those of the zone', () => {
  it('sea, gullies, chain and finds', () => {
    expect(tide.sea_m).toEqual(TIDE_SEA_M);
    expect(tide.gullies).toEqual(TIDE_GULLIES);
    expect(tide.chain).toEqual(TIDE_CHAIN);
    expect(tide.finds?.places).toEqual(TIDE_FIND_PLACES);
    expect(tide.finds?.shelf).toEqual({ x: TIDE_SHELF.x, z: TIDE_SHELF.z });
    expect(tide.finds?.ids).toHaveLength(16);
  });

  it('stones, returns, people and the ends of the boat', () => {
    const south = <T extends { z: number }>(list: readonly T[]) => list.filter(({ z }) => z > 1536);
    expect(south(zone.waystones!).map(({ id, x, z }) => ({ id, x, z }))).toEqual(TIDE_WAYSTONES);
    expect(
      zone
        .respawn_points!.filter(({ point }) => point.z > 1536)
        .map(({ id, point }) => ({ id, point })),
    ).toEqual(TIDE_RESPAWN_POINTS);
    expect(
      Object.fromEntries(south(zone.npcs).map(({ npc, x, z }) => [npc.slice(4), { x, z }])),
    ).toEqual(TIDE_NPC_POINTS);
    const boats = zone.portals!.filter(({ look }) => look === 'boat');
    expect(boats.map(({ id }) => id)).toEqual(['boat_out', 'boat_home']);
    expect(boats.map(({ arrive }) => arrive)).toEqual(TIDE_ARRIVALS);
    // One boat waits at each end, and it lies on water also when the sea is gone.
    for (const { at } of boats) {
      const beside = TIDE_BOATS.filter(
        ([x, z, , style]) => style === 'boat_small' && near(at, 8)({ x, z }),
      );
      expect(beside).toHaveLength(1);
      for (const [x, z] of beside) expect(walk.groundAt(x, z)).toBe('water');
    }
  });
});

describe('the surfaces', () => {
  it('slow exactly where 20 cm of water stand over the bottom of the sea', () => {
    const area: Record<string, number> = {};
    const wrong: string[] = [];
    let wet = 0;
    const from = content.balance.tide!.wade_from_m;
    forLand((x, z, ground) => {
      const kind = tideKindAt(water, x, z);
      const depth = depthAt(x, z);
      const bottom = ground === 'tideflat' ? 'shoal' : ground === 'gully' ? 'gully' : 'none';
      if (Math.abs(depth - from) > 0.001 && kind !== (depth >= from ? bottom : 'none'))
        wrong.push(`${x},${z} ${kind}`);
      area[kind] = (area[kind] ?? 0) + 1e-4;
      // The one thing one does not feel although one sees it: the flank of a ridge, a hand's breadth wide.
      if (bottom === 'none' && depth >= from && depth < 1 && !walk.closed(x, z)) wet += 1e-4;
    });
    expect(wrong).toEqual([]);
    expect(area.shoal).toBeGreaterThan(12); // ha
    expect(area.gully).toBeGreaterThan(1.2);
    expect(wet).toBeLessThan(0.2);
  });

  it('dunes and Brodec stay dry, ridges and the way beside the chain never reach above the ankle', () => {
    const flooded: string[] = [];
    let green = 0;
    forLand((x, z, ground) => {
      if (z < 1536 || ground !== 'grass') return;
      green++;
      if (heightAt(x, z) < -0.1) flooded.push(`${x},${z}`);
    });
    expect(green).toBeGreaterThan(5000);
    expect(flooded).toEqual([]);
    for (const line of [TIDE_CHAIN.line, TIDE_CHAIN.tail!])
      for (const [x, z] of smoothLine(line)) expect(depthAt(x, z), `${x}, ${z}`).toBeLessThan(0.2);
    for (const { x, z } of [
      ...TIDE_WAYSTONES,
      ...TIDE_RESPAWN_POINTS.map(({ point }) => point),
      ...Object.values(TIDE_NPC_POINTS),
      TIDE_SHELF,
    ])
      expect(depthAt(x, z), `${x}, ${z}`).toBeLessThan(0);
  });

  it('one never wades farther than 65 m: a dune or a ridge is that near', () => {
    const { cols, rows } = map.ground;
    const steps = new Int16Array(cols * rows).fill(-1);
    const queue: number[] = [];
    forLand((x, z, ground) => {
      const dry = !walk.closed(x, z) && ground !== 'tideflat' && ground !== 'gully';
      if (!dry || depthAt(x, z) > 0.25) return;
      const index = Math.floor(z) * cols + Math.floor(x);
      steps[index] = 0;
      queue.push(index);
    });
    let worst = 0;
    let where = '';
    for (const index of queue) {
      const [x, z] = [(index % cols) + 0.5, Math.floor(index / cols) + 0.5];
      if (water.cover[index] !== 0 && tideKindAt(water, x, z) !== 'none')
        if ((steps[index] as number) > worst) {
          worst = steps[index] as number;
          where = `${x}, ${z}`;
        }
      for (const next of [index - 1, index + 1, index - cols, index + cols]) {
        if (steps[next] !== -1) continue;
        if (walk.closed((next % cols) + 0.5, Math.floor(next / cols) + 0.5)) continue;
        steps[next] = (steps[index] as number) + 1;
        queue.push(next);
      }
    }
    // Steps along the axes are at most √2 longer than the way.
    expect(worst).toBeGreaterThan(20);
    expect(worst, where).toBeLessThanOrEqual(65);
    let forgotten = 0;
    forLand((x, z) => {
      if (tideKindAt(water, x, z) === 'none') return;
      if (steps[Math.floor(z) * cols + Math.floor(x)] === -1 && !walk.closed(x, z)) forgotten++;
    });
    expect(forgotten).toBe(0);
  });

  it('the gullies: every point of a line is current, but where a ridge crosses it, and nothing stands in it', () => {
    const lines = openGullies(tide.gullies);
    const ridges: string[] = [];
    for (const { id, line } of lines) {
      line.forEach(([x, z], i) => {
        if (tideKindAt(water, x, z) === 'gully') return;
        ridges.push(id);
        expect(walk.groundAt(x, z), `${id} ${i}: ${x}, ${z}`).toBe('sand');
        // Never at an end, and the water carries a plank over it.
        expect(i).toBeGreaterThan(2);
        expect(line.length - i).toBeGreaterThan(3);
        expect(depthAt(x, z)).toBeGreaterThan(0.1);
      });
      for (let i = 1; i < line.length; i++) {
        const [[ax, az], [bx, bz]] = [line[i - 1]!, line[i]!];
        const length = Math.hypot(bx - ax, bz - az);
        for (let s = 0; s < length; s += 0.1) {
          const [x, z] = [ax + ((bx - ax) * s) / length, az + ((bz - az) * s) / length];
          expect(walk.closed(x, z), `${id}: (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(false);
        }
      }
    }
    // Slanisková under the ridge to Dlouhá kosa, Brodecká under those to Konec světa and to Východní lavice.
    expect(ridges.sort()).toEqual(['brodec', 'brodec', 'brodec', 'slaniska']);
  });

  it('Nádech is a pool one sees full of water: the client draws none over a bed that falls like a cliff', () => {
    let deepest = 0;
    let steepest = 0;
    for (let z = BREATH.z - 30.5; z < BREATH.z + 30; z++) {
      for (let x = BREATH.x - 30.5; x < BREATH.x + 30; x++) {
        if (walk.groundAt(x, z) !== 'water') continue;
        // As `cliff` of apps/client/src/render/world/water-surfaces.ts, whose limit is 0.45.
        const fall = Math.hypot(
          heightAt(x + 2, z) - heightAt(x - 2, z),
          heightAt(x, z + 2) - heightAt(x, z - 2),
        );
        steepest = Math.max(steepest, fall / 4);
        deepest = Math.min(deepest, heightAt(x, z));
      }
    }
    expect(steepest).toBeLessThan(0.43);
    expect(deepest).toBeLessThan(-4);
  });

  it('the sea stays the sea: in every row 40 m of it in one piece, or the harbour would be a lake', () => {
    const { cols } = map.ground;
    for (let z = 1408.5; z < zone.size.depth; z++) {
      let run = 0;
      let best = 0;
      for (let x = 0.5; x < cols; x++) {
        run = walk.groundAt(x, z) === 'water' ? run + 1 : 0;
        best = Math.max(best, run);
      }
      expect(best, `z ${z}`).toBeGreaterThanOrEqual(40);
    }
    // Nothing rises at the piers of Kotvín.
    for (const [x, z] of [
      [471, 1437],
      [516, 1440],
      [560, 1440],
    ] as const)
      expect(water.riseAt(x, z)).toBe(0);
  });
});

describe('by keys', () => {
  it('the chain is no fence: at most two of a hundred ways across it are given up', () => {
    const middle = smoothLine(TIDE_CHAIN.line);
    const random = mulberry32(9);
    const count = { walks: 0, straight: 0, aside: 0, lost: 0 };
    while (count.walks < 565) {
      const i = 2 + Math.floor(random() * (middle.length - 4));
      const [x, z] = middle[i]!;
      const angle = random() * 2 * Math.PI;
      const [dx, dz] = [9 * Math.sin(angle), 9 * Math.cos(angle)];
      const [from, to] = [
        { x: x + dx, z: z + dz },
        { x: x - dx, z: z - dz },
      ];
      if (walk.closed(from.x, from.z) || walk.closed(to.x, to.z)) continue;
      count.walks++;
      const asides = walk.keyWalk(from, near(to, 2), to);
      if (asides === null) count.lost++;
      else if (asides === 0) count.straight++;
      else count.aside++;
    }
    expect(count.lost / count.walks, JSON.stringify(count)).toBeLessThanOrEqual(0.02);
    expect(count.straight / count.walks, JSON.stringify(count)).toBeGreaterThan(0.5);
  });

  it('from 3 m beside it one runs its whole length without a stop', () => {
    const line = smoothLine(TIDE_CHAIN.line);
    for (const side of [-3, 3]) {
      const beside = line.slice(1, -1).map(([x, z], i): Point => {
        const [[ax, az], [bx, bz]] = [line[i]!, line[i + 2]!];
        const length = Math.hypot(bx - ax, bz - az);
        return { x: x + (side * (bz - az)) / length, z: z - (side * (bx - ax)) / length };
      });
      for (const { x, z } of beside) expect(walk.closed(x, z), `${x}, ${z}`).toBe(false);
    }
  });

  it('the pier of Brodec is found from everywhere on the square, and one comes back', () => {
    const boat = zone.portals!.find(({ id }) => id === 'boat_home')!;
    const [keeper, ferrywoman] = [
      TIDE_NPC_POINTS.tide_keeper_cenek,
      TIDE_NPC_POINTS.ferrywoman_hata,
    ];
    const lost: string[] = [];
    const go = (a: Point, b: Point, metres: number) => {
      if (walk.keyWalk(a, near(b, metres), b) === null) lost.push(`${a.x},${a.z} → ${b.x},${b.z}`);
    };
    // The first six are those of the trial, where three missed a pier of 2.5 m.
    for (const [x, z] of [
      [450, 1652],
      [452, 1662],
      [447, 1666],
      [462, 1656],
      [470, 1660],
      [444, 1663],
      [454, 1646],
      [462, 1664],
      [476, 1652],
    ] as const)
      go({ x, z }, boat.at, boat.use_radius_m);
    for (const to of [TIDE_WAYSTONES[0], keeper, ferrywoman]) go(TIDE_ARRIVALS[0]!, to, 3);
    expect(lost).toEqual([]);
    // Six metres between the timbers.
    for (let x = 493; x < 508; x++) {
      for (let z = 1653.25; z < 1659; z += 0.5) expect(walk.closed(x, z), `${x}, ${z}`).toBe(false);
      for (const z of [1652.75, 1659.25]) expect(walk.closed(x, z), `${x}, ${z}`).toBe(true);
    }
  });

  it('both stones, the stone at the end of the chain and the first link are reached from every open side', () => {
    const lost: string[] = [];
    let walks = 0;
    for (const [name, at, metres] of [
      ['brodec', TIDE_WAYSTONES[0], 5],
      ['cekarna', TIDE_WAYSTONES[1], 5],
      ['the stone', TIDE_STONE, 3.5],
      ['the first link', { x: 258, z: 1441 }, 3],
    ] as const) {
      for (let k = 0; k < 72; k++) {
        const angle = (k * Math.PI) / 36;
        const from = { x: at.x + 40 * Math.sin(angle), z: at.z + 40 * Math.cos(angle) };
        if (walk.closed(from.x, from.z) || walk.shutOff(from, at)) continue;
        walks++;
        if (walk.keyWalk(from, near(at, metres), at) === null) lost.push(`${name} ${k * 5}°`);
      }
    }
    expect(walks).toBeGreaterThan(180);
    expect(lost).toEqual([]);
  });
});

describe('the finds of the ebb', () => {
  it('lie on open sand beside the chain, where high water stands a hand deep', () => {
    const links = chainLinksOf(tide.chain!);
    TIDE_FIND_PLACES.forEach(({ x, z }, i) => {
      const name = `${i}: ${x}, ${z}`;
      expect(walk.groundAt(x, z), name).toBe('sand');
      expect(depthAt(x, z), name).toBeLessThan(0.2);
      const beside = Math.min(...links.map((link) => Math.hypot(link.x - x, link.z - z)));
      expect(beside, name).toBeGreaterThan(2.5);
      expect(beside, name).toBeLessThan(6);
      for (let angle = 0; angle < 2 * Math.PI; angle += Math.PI / 8)
        expect(walk.closed(x + 1.2 * Math.sin(angle), z + 1.2 * Math.cos(angle)), name).toBe(false);
      for (const other of TIDE_FIND_PLACES.slice(0, i))
        expect(Math.hypot(other.x - x, other.z - z), name).toBeGreaterThan(20);
    });
  });
});
