/**
 * M4.18 (docs/milestones/M4.18.md §6): places nobody finds the way into. Somebody who sees a place 40 m away holds the
 * keys towards it (eight directions, corrected every 0.4 s) and steps aside when a trunk stops them: they arrive from
 * every side the land itself is open. And no river cuts open land for long without a crossing.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, ZoneArea, ZoneMap } from '@ronnage/content-schema';
import { CASTLE_LAND, CRATER_CLEAR, inCastleRect } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { pointAt, polylineLength } from './canvas';
import { RIVERS, type Point } from './index';
import { RIVER_STRIBRNICE } from './south-layout';
import { walkGround, type WalkGround } from './walk-testing';

const ZONE_ID = 'zone.greenhollow';
let content: ContentBundle;
let map: ZoneMap;
let walk: WalkGround;
const groundAt: WalkGround['groundAt'] = (x, z) => walk.groundAt(x, z);
const closed: WalkGround['closed'] = (x, z) => walk.closed(x, z);
const keyWalk: WalkGround['keyWalk'] = (a, arrived, b) => walk.keyWalk(a, arrived, b);
const shutOff: WalkGround['shutOff'] = (a, b) => walk.shutOff(a, b);

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
  map = content.maps[content.zones[ZONE_ID]!.map!]!;
  walk = walkGround(map);
});

const inside = ({ rect }: ZoneArea, { x, z }: Point): boolean =>
  x >= rect.x && x < rect.x + rect.width && z >= rect.z && z < rect.z + rect.depth;

/** H1: rooms and walls of the castle: nobody walks straight at what lies there from 40 m away, one goes from door to door (own test below). */
const inCastle = ({ x, z }: Point): boolean => inCastleRect(CASTLE_LAND, x, z);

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
  return [...found, ...objects.filter(({ at }) => !inCastle(at))].filter(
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
  // H1
  strazov_lookout: {
    why: 'one looks for the stairs to the walls, they begin beside the gate',
    most: 17,
  },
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
  });
});

describe('people are found on foot (M6.5)', () => {
  it('one walks up to everybody with the keys from most sides that are open', () => {
    const hard: string[] = [];
    for (const { npc, x, z } of content.zones[ZONE_ID]!.npcs) {
      if (inCastle({ x, z })) continue;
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
  });
});

describe('the castle from door to door (H1)', () => {
  /** Where one comes from: the door of the room, the last step of the stairs, the wall before the bastion, the way through the ward. */
  const FROM: Record<string, Point> = {
    'castle_spoon 1': { x: 931.8, z: 530.5 }, // bunk room
    'castle_spoon 2': { x: 920, z: 588 }, // the way through the ward
    'castle_spoon 3': { x: 920, z: 588 },
    'castle_spoon 4': { x: 951.5, z: 591 }, // garden, once one is in
    'castle_spoon 5': { x: 928, z: 557 },
    'castle_spoon 6': { x: 936.6, z: 511 }, // library
    'castle_spoon 7': { x: 980, z: 501 },
    'castle_spoon 8': { x: 974.5, z: 530 }, // top of the tower
    'bastion_fire 1': { x: 928, z: 557 },
    'bastion_fire 2': { x: 920, z: 509 },
    'bastion_fire 3': { x: 980, z: 501 },
    'bastion_fire 4': { x: 988, z: 549 },
    'service_book 1': { x: 936.6, z: 511 },
    'banner_hook 1': { x: 964, z: 519 }, // hall
    'npc.keykeeper_kunhuta': { x: 972, z: 515.6 }, // kitchen
    'npc.night_watch_lampert': { x: 954, z: 557 }, // through the gate
  };

  it('whoever stands in the door walks straight to what is in the room', () => {
    const { npc: people } = content.balance;
    const goals = [
      ...content.quests!.objects.flatMap(({ id, points }) =>
        points.map((at, k) => ({ id: `${id} ${k + 1}`, at, reach: 3 })),
      ),
      ...content.zones[ZONE_ID]!.npcs.map(({ npc, x, z }) => ({
        ...{ id: npc, at: { x, z } },
        reach: people.talk_range_m,
      })),
    ].filter(({ at }) => inCastle(at));
    expect(goals.map(({ id }) => id).sort()).toEqual(Object.keys(FROM).sort());
    const hard = goals.filter(
      ({ id, at, reach }) =>
        closed(FROM[id]!.x, FROM[id]!.z) ||
        keyWalk(FROM[id]!, (p) => Math.hypot(p.x - at.x, p.z - at.z) <= reach, at) === null,
    );
    expect(hard.map(({ id }) => id)).toEqual([]);
  });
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
