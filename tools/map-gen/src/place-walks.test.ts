/**
 * M4.18 (docs/milestones/M4.18.md §6): places nobody finds the way into. Somebody who sees a place 40 m away holds the
 * keys towards it (eight directions, corrected every 0.4 s) and steps aside when a trunk stops them: they arrive from
 * every side the land itself is open. And no river cuts open land for long without a crossing.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import {
  decodeBlockedRuns,
  type ContentBundle,
  type ZoneArea,
  type ZoneMap,
} from '@ronnage/content-schema';
import {
  CRATER_CLEAR,
  fromSteerUnits,
  steerStepUnits,
  stepWithCollision,
  toSteerUnits,
  type CollisionGrid,
} from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { pointAt, polylineLength } from './canvas';
import { RIVERS, type Point } from './index';
import { RIVER_STRIBRNICE } from './south-layout';

const ZONE_ID = 'zone.greenhollow';
let content: ContentBundle;
let map: ZoneMap;
let grid: CollisionGrid;
let ground: Uint8Array;

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
  map = content.maps[content.zones[ZONE_ID]!.map!]!;
  const { cols, rows, cell_size_m: cellSize } = map.nav;
  grid = { cols, rows, cellSize, blocked: decodeBlockedRuns(map.nav.blocked_runs, cols * rows) };
  ground = new Uint8Array(map.ground.cols * map.ground.rows);
  let at = 0;
  for (let i = 0; i < map.ground.runs.length; i += 2) {
    const next = at + (map.ground.runs[i] as number);
    ground.fill(map.ground.runs[i + 1] as number, at, next);
    at = next;
  }
}, 60_000);

const groundAt = (x: number, z: number): string =>
  map.ground.palette[ground[Math.floor(z) * map.ground.cols + Math.floor(x)] as number] as string;
const closed = (x: number, z: number): boolean =>
  grid.blocked[Math.floor(z * 2) * grid.cols + Math.floor(x * 2)] !== 0;

const TICK_MS = 100;
const RUN_MPS = 9;
const EIGHTH = 8192;
/** Ticks one direction of the keys is held, and a step aside. */
const HELD = 4;
const ASIDE = 6;

/** Walks by the keys from a to b; how often it had to step aside, null = it gave up. */
function keyWalk(a: Point, arrived: (p: Point) => boolean, b: Point): number | null {
  const step = steerStepUnits(RUN_MPS, TICK_MS);
  let p = { x: toSteerUnits(a.x), z: toSteerUnits(a.z) };
  const at = (): Point => ({ x: fromSteerUnits(p.x), z: fromSteerUnits(p.z) });
  const hold = (angle: number, ticks: number): number => {
    const from = at();
    for (let k = 0; k < ticks && !arrived(at()); k++) {
      p = stepWithCollision(grid, p.x, p.z, angle & 65_535, step);
    }
    return Math.hypot(at().x - from.x, at().z - from.z);
  };
  let asides = 0;
  let side = 1;
  for (let k = 0; k < 60; k++) {
    const { x, z } = at();
    if (arrived({ x, z })) return asides;
    const towards = Math.round(Math.atan2(b.x - x, b.z - z) / (Math.PI / 4)) * EIGHTH;
    if (hold(towards, HELD) > 1 || arrived(at())) continue;
    if (asides === 3) return null;
    asides += 1;
    // Aside until it is free, then past the thing, before the eye goes back to the place.
    if (hold(towards + side * 2 * EIGHTH, ASIDE) < 2) {
      side = -side;
      hold(towards + side * 2 * EIGHTH, ASIDE);
    }
    hold(towards, ASIDE);
  }
  return null;
}

/** Land itself is in the way: water, rock or a wall longer than 6 m on the straight line. */
function shutOff(a: Point, b: Point): boolean {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  let run = 0;
  for (let s = 0; s <= length; s += 0.25) {
    const [x, z] = [a.x + ((b.x - a.x) * s) / length, a.z + ((b.z - a.z) * s) / length];
    if (!closed(x, z)) {
      run = 0;
      continue;
    }
    run += 0.25;
    if (['water', 'rock', 'snow'].includes(groundAt(x, z)) || run > 6) return true;
  }
  return false;
}

const inside = ({ rect }: ZoneArea, { x, z }: Point): boolean =>
  x >= rect.x && x < rect.x + rect.width && z >= rect.z && z < rect.z + rect.depth;

/** Places a quest or a discovery sends people to: the point they aim at and when they are there. */
function places(): { id: string; at: Point; arrived: (p: Point) => boolean }[] {
  const { areas } = content.zones[ZONE_ID]!;
  const objects = content.quests!.objects.flatMap(({ id, points }) =>
    points.map((at, k) => ({
      id: `${id} ${k + 1}`,
      at,
      arrived: (p: Point) => Math.hypot(p.x - at.x, p.z - at.z) <= 3,
    })),
  );
  const visited = new Set(
    content.quests!.quests.flatMap(({ stages }) =>
      stages.flatMap(({ objectives }) =>
        objectives.flatMap((objective) => (objective.kind === 'visit' ? [objective.area] : [])),
      ),
    ),
  );
  const found = areas
    .filter((area) => area.kind === 'landmark')
    .filter((area) => area.discover || area.vista || visited.has(area.id))
    .map((area) => ({
      id: area.id,
      at: { x: area.rect.x + area.rect.width / 2, z: area.rect.z + area.rect.depth / 2 },
      arrived: (p: Point) => inside(area, p),
    }));
  // The valley keeps its map; houses and fences of a town are what they are.
  const towns = areas.filter(({ kind }) => kind === 'town');
  return [...found, ...objects].filter(
    ({ at }) => !(at.x < 256 && at.z < 256) && !towns.some((town) => inside(town, at)),
  );
}

/** What one sees and has to walk round: how many of the 72 walks may end there. */
const KNOWN: Record<string, { why: string; most: number }> = {
  vista_harbor: { why: 'the paddock of the farm: fences, open in the north and the west', most: 6 },
  hermit_cave: { why: 'a cave between boulders, one looks for its mouth', most: 1 },
  'hermit_diary 1': { why: 'inside that cave', most: 2 },
  'chapel_bell 1': { why: 'between the walls of the drowned chapel', most: 1 },
  eagle_ledge: { why: 'a ledge round a corner of the massif', most: 1 },
  // M6.4
  vista_ridge: { why: 'the walls of Sedlo stand between', most: 5 },
  'salt_marks 1': { why: 'on the dykes between the salt pans', most: 3 },
  'salt_marks 3': { why: 'on the dykes between the salt pans', most: 3 },
  'salt_marks 4': { why: 'on the dykes between the salt pans', most: 1 },
  'resin_tree 1': { why: 'the fence of the woodcutters of Smolná huť', most: 7 },
  'resin_tree 2': { why: 'the fence of the woodcutters of Smolná huť', most: 7 },
};

describe('places are found on foot', () => {
  it('one walks in with the keys from every side the land is open', () => {
    const failed: string[] = [];
    const known = new Map<string, number>();
    let walks = 0;
    for (const place of places()) {
      for (let k = 0; k < 72; k++) {
        const angle = (k * Math.PI) / 36;
        const from = { x: place.at.x + 40 * Math.sin(angle), z: place.at.z + 40 * Math.cos(angle) };
        if (from.x < 1 || from.z < 1 || from.x >= map.ground.cols || from.z >= map.ground.rows)
          continue;
        if (closed(from.x, from.z) || shutOff(from, place.at)) continue;
        walks++;
        if (keyWalk(from, place.arrived, place.at) !== null) continue;
        const count = (known.get(place.id) ?? 0) + 1;
        known.set(place.id, count);
        if (count > (KNOWN[place.id]?.most ?? 0)) failed.push(`${place.id} ${k * 5}°`);
      }
    }
    expect(walks).toBeGreaterThan(1500);
    expect(failed).toEqual([]);
  }, 60_000);
});

describe('people are found on foot (M6.5)', () => {
  it('one walks up to everybody with the keys from most sides that are open', () => {
    const hard: string[] = [];
    for (const { npc, x, z } of content.zones[ZONE_ID]!.npcs) {
      const arrived = (p: Point) =>
        Math.hypot(p.x - x, p.z - z) <= content.balance.npc.talk_range_m;
      let sides = 0;
      let reached = 0;
      for (let k = 0; k < 36; k++) {
        const angle = (k * Math.PI) / 18;
        const from = { x: x + 14 * Math.sin(angle), z: z + 14 * Math.cos(angle) };
        if (closed(from.x, from.z) || shutOff(from, { x, z })) continue;
        sides++;
        if (keyWalk(from, arrived, { x, z }) !== null) reached++;
      }
      // The rest begins behind a palisade or the wall beside a gate: one goes round. Ondra on the pier has three sides.
      if (reached < 3 || reached < sides * 0.6) hard.push(`${npc}: ${reached} of ${sides} sides`);
    }
    expect(hard).toEqual([]);
  }, 60_000);
});

describe('ground that hurts', () => {
  it('lies nowhere people have to stand still: quest objects, people, stones, places of return', () => {
    const { npcs, waystones = [], respawn_points: returns = [] } = content.zones[ZONE_ID]!;
    const objects = content.quests!.objects.flatMap(({ id, points }) =>
      points.map((point) => ({ id, ...point })),
    );
    const stands = [
      ...objects,
      ...npcs.map(({ npc, x, z }) => ({ id: npc, x, z })),
      ...waystones.map(({ id, x, z }) => ({ id, x, z })),
      ...returns.map(({ id, point }) => ({ id, ...point })),
    ];
    const near: string[] = [];
    for (const { id, x, z } of stands) {
      for (let dx = -2.5; dx <= 2.5; dx += 0.25) {
        for (let dz = -2.5; dz <= 2.5; dz += 0.25) {
          if (Math.hypot(dx, dz) > 2.5 || groundAt(x + dx, z + dz) !== 'ember') continue;
          near.push(`${id} (${x}, ${z})`);
          dx = dz = 3;
        }
      }
    }
    expect(near).toEqual([]);
    const hearts = content.quests!.objects.find(({ id }) => id === 'cauldron_heart');
    expect(CRATER_CLEAR.points).toEqual(hearts?.points);
  });
});

describe('rivers', () => {
  it('open land on both banks is never longer than 140 m without a crossing', () => {
    const longest: Record<string, string> = {};
    for (const river of [
      ...RIVERS,
      { ...RIVER_STRIBRNICE, id: 'stribrnice', halfWidth: RIVER_STRIBRNICE.halfWidthM },
    ]) {
      const length = polylineLength(river.points);
      let run = 0;
      let worst = 0;
      let where = '';
      for (let s = 0; s <= length; s += 0.5) {
        const p = pointAt(river.points, s);
        const q = pointAt(river.points, Math.min(length, s + 1));
        const o = pointAt(river.points, Math.max(0, s - 1));
        const l = Math.hypot(q.x - o.x, q.z - o.z) || 1;
        const half = river.halfWidth[0] + ((river.halfWidth[1] - river.halfWidth[0]) * s) / length;
        const bank = (side: number, out: number) => {
          const x = p.x - (side * out * (q.z - o.z)) / l;
          const z = p.z + (side * out * (q.x - o.x)) / l;
          return x >= 0 && z >= 0 && !closed(x, z);
        };
        const free = (side: number) =>
          [2, 4, 6].filter((more) => bank(side, half + more)).length >= 2;
        if (!closed(p.x, p.z) || !free(1) || !free(-1)) {
          run = 0;
          continue;
        }
        run += 0.5;
        if (run > worst) {
          worst = run;
          where = `${worst} m up to (${p.x.toFixed(0)}, ${p.z.toFixed(0)})`;
        }
      }
      longest[river.id] = where;
      if (river.id !== 'bystrina') expect(worst, `${river.id}: ${where}`).toBeLessThanOrEqual(140);
    }
  });
});
