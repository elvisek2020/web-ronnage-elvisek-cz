/**
 * H1 (docs/milestones/H1.md §10, ADR 0102): the castle Strážov on the real map. Every floor is walked on and every step can be climbed;
 * one comes on foot from Pobořená brána to every part, and round the walls there is one way with one gate; nobody lives where a
 * mage could shoot him from up there; and the land around is the old one to the last cell.
 */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import {
  createFloorField,
  GROUND_TYPES,
  MAX_FLOOR_STEP_M,
  MAX_WALKABLE_SLOPE,
  type ContentBundle,
  type FloorField,
  type Zone,
} from '@ronnage/content-schema';
import {
  CASTLE,
  CASTLE_FLOORS,
  CASTLE_FURNITURE,
  CASTLE_LAND,
  CASTLE_MOAT,
  CASTLE_ROOMS,
  CASTLE_ROAD,
  CASTLE_TERRACE,
  CASTLE_WARD,
  CASTLE_WAYSTONE,
  castlePlaceAt,
  inCastleRect,
  metresFromStone,
} from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { nearestOnPolyline } from './canvas';
import { castleProps } from './castle';
import { beforeCastle } from './castle-testing';
import {
  COLS,
  floodFrom,
  generateGreenhollow,
  quadSlope,
  ROCK_LARGE_RADIUS_M,
  type GeneratedMap,
  type Point,
} from './index';
import { glenHeights } from './ribbon-testing';
import { slopeAt, WALK_SLOPE } from './slope-rule';

let generated: GeneratedMap;
let content: ContentBundle;
let zone: Zone;
let floors: FloorField;
let reached: Uint8Array;
beforeAll(async () => {
  generated = generateGreenhollow();
  const { canvas } = generated;
  reached = floodFrom(canvas, canvas.indexAt(60, 140));
  floors = createFloorField(CASTLE_FLOORS);
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
  zone = content.zones['zone.greenhollow']!;
});

const bouldersOf = (props: ReturnType<typeof castleProps>) =>
  props.filter(({ model }) => model === 'rock_large');
const metres = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
/** Height of whoever stands at a point (m over the sea). */
const heightOf = (x: number, z: number) => floors.at(x, z) ?? generated.heights.grid.at(x, z);
const spot = (x: number, z: number): Point => ({ x: CASTLE.x + x, z: CASTLE.z + z });

/** Middles of the parts of the design (§3), and the ways one takes to them. */
const PARTS = {
  'outer gate': { x: 898, z: 589 },
  ward: { x: 945, z: 595 },
  garden: { x: 948, z: 593.3 },
  bridge: { x: 954, z: 572 },
  court: spot(0, 16),
  'bunk room': spot(-27, 1.5),
  hall: spot(7, -14),
  kitchen: spot(22, -17),
  chamber: spot(-13.5, -18),
  library: spot(-22, -18),
  terrace: spot(12, -30.5),
  'north-western bastion': spot(-34, -28),
  'north-eastern bastion': spot(34, -28),
  'south-western bastion': spot(-34, 28),
  'south-eastern bastion': spot(34, 28),
  'top of the tower': spot(26, 4),
} as const;

/** Lengths (m) of the shortest ways on foot from a point (8 neighbours, no corner cut), over cells that `allowed` lets through. */
function waysFrom(from: Point, allowed: (x: number, z: number) => boolean = () => true) {
  const { canvas } = generated;
  const far = new Map<number, number>([[canvas.indexAt(from.x, from.z), 0]]);
  const rings: number[][] = [[...far.keys()]];
  const free = (index: number) =>
    canvas.blocked[index] === 0 &&
    allowed(((index % COLS) + 0.5) / 2, (Math.floor(index / COLS) + 0.5) / 2);
  for (let k = 0; k < rings.length && k < 4 * 700; k++) {
    for (const index of rings[k] ?? []) {
      const here = far.get(index) as number;
      if (Math.floor(here * 4) < k) continue;
      for (const [dc, dr] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ] as const) {
        const next = index + dc + dr * COLS;
        if (!free(next)) continue;
        if (dc !== 0 && dr !== 0 && !(free(index + dc) && free(index + dr * COLS))) continue;
        const length = here + (dc !== 0 && dr !== 0 ? Math.SQRT1_2 : 0.5);
        if (length >= (far.get(next) ?? Infinity) - 1e-4) continue;
        far.set(next, length);
        (rings[Math.floor(length * 4)] ??= []).push(next);
      }
    }
  }
  return (to: Point) => far.get(canvas.indexAt(to.x, to.z)) ?? Infinity;
}

/** Every open cell of the castle and its ward. */
function forPlan(fn: (x: number, z: number, index: number) => void): void {
  const { canvas } = generated;
  canvas.forRect(CASTLE_LAND, (index, x, z) => {
    const place = castlePlaceAt(x, z);
    if (!canvas.blocked[index] && place !== null) fn(x, z, index);
  });
}

describe('floors and cells of the castle', () => {
  it('belong together: every floor is open but for the furniture, everything open high up has a floor, nothing is cut off', () => {
    const { canvas } = generated;
    const wrong: string[] = [];
    let floor = 0;
    canvas.forRect(CASTLE_LAND, (index, x, z) => {
      if (floors.at(x, z) !== null) {
        floor++;
        const under = CASTLE_FURNITURE.some((piece) => inCastleRect(piece, x, z));
        if ((canvas.blocked[index] === 1) !== under) wrong.push(`floor ${x}, ${z}`);
      }
      if (!canvas.blocked[index] && !reached[index]) wrong.push(`nobody gets to ${x}, ${z}`);
    });
    forPlan((x, z) => {
      const place = castlePlaceAt(x, z);
      const ground = generated.heights.grid.at(x, z);
      if (place === 'solid') wrong.push(`open masonry ${x}, ${z}`);
      if (place === 'court')
        expect(Math.abs(ground - CASTLE.court), `${x}, ${z}`).toBeLessThan(0.1);
      if (place === 'floor' && ground > (floors.at(x, z) as number) + 0.05)
        wrong.push(`rock through the floor ${x}, ${z}`);
    });
    expect(wrong).toEqual([]);
    expect(floor / 4).toBeGreaterThan(1500); // m²
    // The same floors arrive in the content the server and the client are built from.
    expect(content.maps[zone.map!]!.floors).toHaveLength(CASTLE_FLOORS.length);
  });

  it('carry whoever leans on a wall: up to the last corner of every open cell there is the same floor', () => {
    const fallen: string[] = [];
    const far = 0.25 - 1 / 1024;
    forPlan((x, z) => {
      const here = floors.at(x, z);
      if (here === null) return;
      for (const [cx, cz] of [
        [x - far, z - far],
        [x + far, z - far],
        [x - far, z + far],
        [x + far, z + far],
      ] as const)
        if (Math.abs((floors.at(cx, cz) ?? -Infinity) - here) > MAX_FLOOR_STEP_M)
          fallen.push(`${cx}, ${cz}`);
    });
    expect(fallen).toEqual([]);
  });

  it('carry furniture that leaves room to pass: every piece closes cells of one room, a metre stays between two of them, two between the suits in the court', () => {
    const { canvas } = generated;
    const suits = CASTLE_FURNITURE.filter(({ id }) => id.startsWith('suit'));
    expect(suits).toHaveLength(8);
    suits.forEach(({ x0, x1, z0 }, i) => {
      // Two metres to the next one and to every door and stair.
      if (i > 0) expect(x0 - suits[i - 1]!.x1).toBeGreaterThanOrEqual(2);
      canvas.forRect({ x0, x1, z0, z1: z0 + 1 }, (index) => expect(canvas.blocked[index]).toBe(1));
      for (const door of [-3.7, 10])
        expect(Math.abs((x0 + x1) / 2 - CASTLE.x - door)).toBeGreaterThan(2);
    });
    // The bench of the terrace stands under the sky (its own test below).
    const inside = CASTLE_FURNITURE.filter(
      (one) => !suits.includes(one) && one.id !== 'terrace_bench',
    );
    for (const piece of inside) {
      let cells = 0;
      canvas.forRect(piece, (index, x, z) => {
        if (floors.at(x, z) !== null) cells += canvas.blocked[index] as number;
      });
      expect(cells, piece.id).toBeGreaterThan(0);
      const roomsAt = (at: typeof piece) => {
        const [x, z] = [(at.x0 + at.x1) / 2, (at.z0 + at.z1) / 2];
        return CASTLE_ROOMS.filter((room) => inCastleRect(room, x, z)).map(({ id }) => id);
      };
      const rooms = roomsAt(piece);
      expect(rooms, piece.id).toHaveLength(1);
      for (const other of CASTLE_FURNITURE) {
        if (other === piece || roomsAt(other)[0] !== rooms[0]) continue;
        // Shelves that meet in a corner are one piece.
        const across = Math.max(piece.x0 - other.x1, other.x0 - piece.x1);
        const along = Math.max(piece.z0 - other.z1, other.z0 - piece.z1);
        // … and the head of the table belongs to the table.
        const [a, c] = [piece.id, other.id].map((id) => id.split('_').slice(0, 2).join('_'));
        const one = a === c || (a!.startsWith('library') && c!.startsWith('library'));
        const gap = Math.max(across, along);
        if (!one || gap > 0) expect(gap, `${piece.id}, ${other.id}`).toBeGreaterThanOrEqual(1);
      }
    }
    // Where somebody stands, sleeps or finds something (docs/milestones/H1.md §4): free, with an arm's length around.
    for (const at of [
      spot(22, -17),
      spot(7, -14),
      spot(-22, -18),
      spot(-13.5, -18),
      spot(-27, 1.5),
    ])
      canvas.forCircle(at.x, at.z, 0.9, (index, x, z) =>
        expect(canvas.blocked[index], `${x}, ${z}`).toBe(0),
      );
  });

  it('have no step nobody could climb, also where a floor meets the land', () => {
    const { canvas } = generated;
    let highest = 0;
    forPlan((x, z, index) => {
      for (const [dx, dz, step] of [
        [0.5, 0, 1],
        [0, 0.5, COLS],
      ] as const) {
        if (canvas.blocked[index + step]) continue;
        highest = Math.max(highest, Math.abs(heightOf(x + dx, z + dz) - heightOf(x, z)));
      }
    });
    expect(highest).toBeLessThanOrEqual(MAX_FLOOR_STEP_M);
  });

  it('have a terrace over the waterfall: as high as the wall, open to it over its whole width, and one passes on both sides of the bench', () => {
    const bench = CASTLE_FURNITURE.find(({ id }) => id === 'terrace_bench')!;
    const [whole, front] = CASTLE_TERRACE.floors;
    for (const floor of CASTLE_TERRACE.floors) expect(floor.y).toBe(CASTLE.court + CASTLE.walk);
    expect(whole.width * whole.depth + front.width * front.depth).toBeGreaterThan(48);
    const { canvas } = generated;
    for (let x = whole.x + 0.25; x < whole.x + whole.width; x += 0.5)
      for (const z of [499.25, 499.75])
        expect(canvas.blocked[canvas.indexAt(x, z)], `${x}`).toBe(0);
    expect(bench.x0 - whole.x).toBeGreaterThanOrEqual(2);
    expect(whole.x + whole.width - bench.x1).toBeGreaterThanOrEqual(2);
    expect(bench.z0 - front.z).toBeGreaterThanOrEqual(1);
    expect(499.5 - bench.z1).toBeGreaterThanOrEqual(1.5);
  });

  it('stand over a moat: level water, closed, deep enough before the wall, and no bank lies under it', () => {
    const { canvas, heights } = generated;
    const level = CASTLE.court + CASTLE.water;
    const water = GROUND_TYPES.indexOf('water');
    let cells = 0;
    let deepest = Infinity;
    const wrong: string[] = [];
    for (const arm of CASTLE_MOAT)
      canvas.forRect(arm, (index, x, z) => {
        if (canvas.ground[index] !== water) return;
        cells++;
        const bed = heights.grid.at(x, z);
        deepest = Math.min(deepest, bed);
        if (!canvas.blocked[index] || bed >= level) wrong.push(`${x}, ${z}`);
        for (const step of [1, -1, COLS, -COLS]) {
          const [nx, nz] = [
            x + (step % COLS) / 2,
            z + (Math.abs(step) > 1 ? Math.sign(step) / 2 : 0),
          ];
          if (canvas.ground[index + step] === water || floors.at(nx, nz) !== null) continue;
          if (heights.grid.at(nx, nz) < level) wrong.push(`bank ${nx}, ${nz}`);
        }
      });
    expect(wrong).toEqual([]);
    expect(cells / 4).toBeGreaterThan(900); // m²
    expect(level - deepest).toBeGreaterThan(1.5);
    // The bridge leads over it from bank to bank.
    for (const x of [951, 957]) expect(canvas.ground[canvas.indexAt(x, 568)]).toBe(water);
    expect(floors.at(954, 568)! - level).toBeGreaterThan(4);
  });

  it('leave the ward and the garden their room', () => {
    const area = { garden: 0, ward: 0, court: 0 };
    forPlan((x, z) => {
      const place = castlePlaceAt(x, z);
      if (place === 'garden' || place === 'ward' || place === 'court') area[place] += 0.25;
    });
    expect(area.court).toBeGreaterThan(1950); // design: 2 046, 2 445 and 308 m²
    expect(area.ward).toBeGreaterThan(1900); // the garden took its share of it on 29 Dec 2026
    expect(area.garden).toBeGreaterThan(240);
  });
});

describe('ways in the castle', () => {
  it('lead from Pobořená brána to every part, as far as the design walked them', () => {
    const way = waysFrom({ x: 852, z: 597 });
    for (const [part, at] of Object.entries(PARTS)) expect(way(at), part).toBeLessThan(330);
    expect(way(PARTS.court)).toBeLessThan(150);
    const up = waysFrom(PARTS.court);
    expect(up(PARTS['top of the tower'])).toBeLessThan(115);
  });

  it('go once round on the walls and end on both sides of the only gate', () => {
    const { walk, court } = CASTLE;
    const onWalls = (x: number, z: number) =>
      Math.abs((floors.at(x, z) ?? 0) - court - walk) < 0.61;
    const round = waysFrom(spot(-8.5, 28), onWalls)(spot(8.5, 28));
    // A second gate would cut the round and nobody would get through; a bridge over the gate would make it short.
    expect(round).toBeGreaterThan(200);
    expect(round).toBeLessThan(240);
  });
});

describe('the waystone of the court', () => {
  it('stands under the sky where the plan says, five metres free around it, nothing between it and the gate', () => {
    const { canvas } = generated;
    const { id, x, z } = CASTLE_WAYSTONE;
    expect(zone.waystones!.find((stone) => stone.id === id)).toMatchObject({ x, z });
    // Settled by the owner: it is found by walking there, and nobody returns there after a defeat.
    expect(zone.waystones!.find((stone) => stone.id === id)!.known_by_default).toBe(false);
    expect(zone.respawn_points!.some(({ waystone }) => waystone === id)).toBe(false);
    let closed = 0;
    canvas.forCircle(x, z, 5, (index, cx, cz) => {
      closed += canvas.blocked[index] as number;
      expect(floors.at(cx, cz), `${cx}, ${cz}`).toBeNull();
    });
    expect(closed).toBe(4);
    const gate = spot(0, CASTLE.halfZ);
    for (let t = 0; t < 0.95; t += 0.02) {
      const at = { x: gate.x + (x - gate.x) * t, z: gate.z + (z - gate.z) * t };
      expect(canvas.blocked[canvas.indexAt(at.x, at.z)], JSON.stringify(at)).toBe(0);
    }
  });

  it('is in nobody\u2019s way: from the gate to both doors of the palace and to the stairs, nor in the round of Lampert', () => {
    const gate = spot(0, 26);
    // Middles of the doors (`DOORS`) and the feet of both stairs to the walls.
    for (const door of [spot(-3.7, -8.4), spot(10, -8.4), spot(-28, 24.5), spot(28, 24.5)])
      expect(
        nearestOnPolyline([gate, door], CASTLE_WAYSTONE.x, CASTLE_WAYSTONE.z).distance,
        JSON.stringify(door),
      ).toBeGreaterThan(4);
    const route = zone.npcs.find(({ npc }) => npc === 'npc.night_watch_lampert')!.route!;
    const at = new Map(route.stops.map((stop) => [stop.id, stop]));
    let from: Point = route.stops[0]!;
    for (const { to, via = [] } of route.trips) {
      const way = [from, ...via, at.get(to)!];
      // Beyond the landing ring: he never walks through somebody who has just arrived.
      expect(
        nearestOnPolyline(way, CASTLE_WAYSTONE.x, CASTLE_WAYSTONE.z).distance,
        to,
      ).toBeGreaterThan(content.balance.world!.waystone_arrival_ring_m.max + 1);
      from = at.get(to)!;
    }
  });
});

describe('the way from the waystone', () => {
  it('counts the way down: the stone of Sedlo is nearer to what lies under the cliff, the one of the court to what lies before the gate', () => {
    const rocks = zone.areas.map(({ rect, way_in: way }) => ({ rect, way }));
    const nearest = (place: Point) =>
      zone.waystones!.reduce((a, b) =>
        metresFromStone(b, place, rocks) < metresFromStone(a, place, rocks) ? b : a,
      ).id;
    const walk = waysFrom({ x: CASTLE_WAYSTONE.x, z: CASTLE_WAYSTONE.z + 2 });
    // The spring of Bílá stužka, wolves, the strong ones of the ridge, Orlí římsa.
    for (const under of [
      { x: 974, z: 461 },
      { x: 926, z: 452 },
      { x: 944, z: 398 },
      { x: 1000, z: 350 },
    ]) {
      expect(nearest(under), JSON.stringify(under)).toBe('sedlo');
      // One walks about as far as it says or farther (the ford of Bílá stužka made the way to its pool a little shorter).
      expect(walk(under)).toBeGreaterThan(metresFromStone(CASTLE_WAYSTONE, under, rocks) * 0.85);
    }
    for (const near of [
      { x: 945, z: 595 },
      { x: 982, z: 628 },
      { x: 976, z: 512 },
    ])
      expect(nearest(near), JSON.stringify(near)).toBe('strazov');
  });
});

describe('the area of the castle', () => {
  const area = () => zone.areas.find(({ id }) => id === 'strazov')!;
  const inArea = (x: number, z: number) => {
    const { rect } = area();
    return x >= rect.x && x < rect.x + rect.width && z >= rect.z && z < rect.z + rect.depth;
  };

  it('begins behind the outer gate: nobody discovers it, and no quest counts, at the foot of the cliff', () => {
    const { canvas } = generated;
    const from = waysFrom(
      { x: 898, z: 589 },
      (x, z) => inArea(x, z) || castlePlaceAt(x, z) !== null,
    );
    const outside: string[] = [];
    canvas.forRect(CASTLE_LAND, (index, x, z) => {
      if (canvas.blocked[index]) return;
      if (inArea(x, z) && from({ x, z }) === Infinity) outside.push(`${x}, ${z}`);
      // Court, walls, rooms and garden all belong to it, of the ward everything but the first steps.
      if (castlePlaceAt(x, z) !== null && !inArea(x, z)) expect(x, `${x}, ${z}`).toBeLessThan(910);
    });
    expect(outside).toEqual([]);
  });

  it('has no path into nowhere any more: the mountain comes down to the eastern wall (owner, 29 Dec 2026)', () => {
    const { canvas } = generated;
    canvas.forRect({ x0: 993, z0: 540, x1: 1012, z1: 575 }, (index, x, z) =>
      expect(canvas.blocked[index], `${x}, ${z}`).toBe(1),
    );
  });

  it('its boulders lie on the ground and are closed as every other rock, and the pines stand on the shelf over them', () => {
    const { canvas, heights } = generated;
    const props = castleProps().filter(({ x }) => x > 992);
    const boulders = bouldersOf(props);
    expect(boulders.length).toBeGreaterThan(1);
    for (const { x, z, scale } of boulders) {
      const r = ROCK_LARGE_RADIUS_M * scale!;
      const under = heights.grid.at(x, z);
      canvas.forRect({ x0: x - r, z0: z - r, x1: x + r, z1: z + r }, (index, cx, cz) => {
        const away = Math.hypot(cx - x, cz - z);
        if (away <= r) expect(canvas.blocked[index], `${cx}, ${cz}`).toBe(1);
        // A prop stands as high as the land under its middle: where that falls away before it, it hangs in the air.
        if (away <= r) expect(under - heights.grid.at(cx, cz), `${cx}, ${cz}`).toBeLessThan(0.3);
      });
    }
    for (const { x, z } of props.filter(({ model }) => model === 'tree_pine'))
      for (const [dx, dz] of [
        [0.6, 0],
        [-0.6, 0],
        [0, 0.6],
        [0, -0.6],
      ] as const)
        // prettier-ignore
        expect(heights.grid.at(x, z) - heights.grid.at(x + dx, z + dz), `${x}, ${z}`).toBeLessThan(0.45);
  });

  it('is entered where the road turns off at Pobořená brána, and from there one walks straight to the gate', () => {
    const { way_in: way } = area();
    expect(metres(way!, CASTLE_ROAD[0]!)).toBeLessThan(2);
    const { from } = way!;
    const isFrom = ({ x, z }: Point) =>
      x >= from.x && x < from.x + from.width && z >= from.z && z < from.z + from.depth;
    for (const [name, at] of Object.entries({
      Sedlo: { x: 786, z: 422 },
      cliff: { x: 898, z: 497 },
    }))
      expect(isFrom(at), name).toBe(true);
    for (const at of CASTLE_ROAD) expect(isFrom(at) && !inArea(at.x, at.z)).toBe(false);
    // Sedlo and its wolves: the line to the turning keeps out of their homes and of what they see.
    const sedlo = { x: 786, z: 422 };
    for (const spawn of zone.spawns) {
      if (!('center' in spawn) || content.mobs[spawn.mob]!.ai.type !== 'aggressive') continue;
      const { ai } = content.mobs[spawn.mob]!;
      const sees = (ai.wander_m ?? content.balance.ai.wander_radius_m) + ai.aggro_range;
      const gap = nearestOnPolyline([sedlo, way!], spawn.center.x, spawn.center.z).distance;
      expect(gap - spawn.radius - sees, JSON.stringify(spawn)).toBeGreaterThan(0);
    }
  });
});

describe('neighbours of the castle', () => {
  /** Open cells of the raised floors, for distances: every second one. */
  const raised = () => {
    const cells: Point[] = [];
    generated.canvas.forRect(CASTLE_LAND, (index, x, z) => {
      const high = (floors.at(x, z) ?? 0) - CASTLE.court;
      if (high > 2.5 && !generated.canvas.blocked[index]) cells.push({ x, z });
    });
    return cells;
  };
  const toRect = (r: { x: number; z: number; width: number; depth: number }, p: Point) =>
    Math.hypot(
      Math.max(r.x - p.x, 0, p.x - r.x - r.width),
      Math.max(r.z - p.z, 0, p.z - r.z - r.depth),
    );

  it('nobody lives where a mage could shoot from the walls, calm creatures and those of events included', () => {
    const { skills, ai } = content.balance;
    const reach =
      skills.range_tolerance_m +
      Math.max(
        ...Object.values(content.classes).flatMap((own) =>
          own.skills.map((id) => content.skills[id]!.range_m ?? 0),
        ),
      );
    expect(reach).toBeLessThanOrEqual(18.5);
    const cells = raised();
    const areas = content.maps[zone.map!]!.areas;
    const stroll = (mob: string) => content.mobs[mob]!.ai.wander_m ?? ai.wander_radius_m;
    const near = zone.spawns.flatMap((spawn) => {
      const area = 'area' in spawn ? areas.find(({ name }) => name === spawn.area) : undefined;
      const gap =
        'center' in spawn && spawn.center
          ? Math.min(...cells.map((cell) => metres(cell, spawn.center))) - (spawn.radius ?? 0)
          : area
            ? Math.min(...cells.map((cell) => toRect(area, cell)))
            : Infinity;
      return gap < 100 ? [{ mob: spawn.mob, gap: gap - stroll(spawn.mob) }] : [];
    });
    expect(near.length).toBeGreaterThan(10);
    expect(near.filter(({ gap }) => gap < reach)).toEqual([]);
    // The steps of the chains and the waves of the invasion, wherever the content puts them.
    const places = JSON.stringify(content.events ?? {}).matchAll(/"x":([\d.]+),"z":([\d.]+)/g);
    const events = [...places].map(([, x, z]) => ({ x: Number(x), z: Number(z) }));
    expect(events.length).toBeGreaterThan(10);
    for (const at of events)
      expect(
        Math.min(...cells.map((cell) => metres(cell, at))),
        JSON.stringify(at),
      ).toBeGreaterThan(40);
  });

  it('nobody who attacks ever sees the ward, the garden or the court: a guest of level 1 walks there in peace', () => {
    const cells: Point[] = [];
    forPlan((x, z) => void cells.push({ x, z }));
    const seen = zone.spawns.flatMap((spawn) => {
      const { ai } = content.mobs[spawn.mob]!;
      if (!('center' in spawn) || !spawn.center || ai.type !== 'aggressive') return [];
      const { center, radius = 0 } = spawn;
      if (metres(center, CASTLE) > 150) return [];
      const sight = radius + (ai.wander_m ?? content.balance.ai.wander_radius_m) + ai.aggro_range;
      return cells
        .filter((cell) => metres(cell, center) < sight)
        .map((at) => ({ mob: spawn.mob, at }));
    });
    expect(seen).toEqual([]);
  });

  it('nothing is used or talked to from a floor of another height', () => {
    const { canvas } = generated;
    const talk = content.balance.npc.talk_range_m;
    const things = [
      ...zone.npcs.map(({ npc, x, z }) => ({ id: npc, x, z, reach: talk })),
      ...(zone.portals ?? []).map(({ id, at, use_radius_m }) => ({
        id,
        ...at,
        reach: use_radius_m,
      })),
      // One finds a stone from farther away than one uses it.
      ...(zone.waystones ?? []).map(({ id, x, z }) => ({
        ...{ id: `stone ${id}`, x, z },
        reach: content.balance.world!.waystone_discover_radius_m,
      })),
      ...content.quests!.objects.flatMap(({ id, points }) =>
        points.map(({ x, z }) => ({
          id: id,
          x,
          z,
          reach: content.quests!.rules.use_radius_m,
        })),
      ),
    ].filter(({ x, z }) => inCastleRect(CASTLE_LAND, x, z));
    const wrong: string[] = [];
    for (const { id, x, z, reach } of things) {
      canvas.forCircle(x, z, reach, (index, cx, cz) => {
        if (canvas.blocked[index] || Math.abs(heightOf(cx, cz) - heightOf(x, z)) <= 2.5) return;
        wrong.push(`${id} at ${x}, ${z} from ${cx}, ${cz}`);
      });
    }
    expect(wrong).toEqual([]);
  });

  it('open land is at least 5 m away from the battlements', () => {
    const { canvas } = generated;
    let nearest = Infinity;
    const cells = raised();
    canvas.forRect({ x0: 880, z0: 470, x1: 1024, z1: 563 }, (index, x, z) => {
      if (canvas.blocked[index] || castlePlaceAt(x, z) !== null) return;
      for (const cell of cells) nearest = Math.min(nearest, metres(cell, { x, z }));
    });
    expect(nearest).toBeGreaterThanOrEqual(4.9);
  });
});

describe('the land around the castle', () => {
  const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  /** `NORTH_SHA256` of ./north-frozen.test.ts in release 20261228.1200. */
  const BEFORE = {
    ground: 'fb9362c78d83773d76f98a09d22fd8b533134e2cc340614d61dc6e14e362c03f',
    blocked: '970bb8ccc567ed2195a304d3f806a2dc0b45a4feff86bd64dd937b61420c22be',
    heights: '8d193d114f2d51c9b3e5c5c6d2523f18b63cc8cf54e365e2524a59cc4ee1599b',
  } as const;

  it('is cell by cell the old one: with the castle and its trees taken back the hashes are those of the release before', () => {
    const { north } = beforeCastle(generated);
    const { h } = generated.heights.bare;
    const heights = new Uint8Array(h.length * 2);
    // Read back from the quantised samples (./heights `written`).
    const glen = glenHeights();
    h.forEach((value, k) => {
      const raw = glen.get(k) ?? Math.round((value + 100) * 100);
      heights[2 * k] = raw & 0xff;
      heights[2 * k + 1] = raw >>> 8;
    });
    expect({
      ground: sha256(north.ground),
      blocked: sha256(north.blocked),
      heights: sha256(heights),
    }).toEqual(BEFORE);
  });

  it('changed only inside the land of the castle and under the way up, and what closed there is a wall or became steep', () => {
    const { canvas, bare, heights } = generated;
    const { grid, bare: land } = heights;
    const elsewhere: string[] = [];
    const without: string[] = [];
    const boulders = bouldersOf(castleProps());
    let closed = 0;
    canvas.forAll((index, x, z) => {
      const sameCell = canvas.blocked[index] === bare.blocked[index];
      if (sameCell && canvas.ground[index] === bare.ground[index]) return;
      const inside = inCastleRect(CASTLE_LAND, x, z);
      const onWay = nearestOnPolyline(CASTLE_ROAD, x, z).distance <= 1.6;
      if (!inside && !(onWay && sameCell)) elsewhere.push(`${x}, ${z}`);
      if (sameCell || !canvas.blocked[index]) return;
      closed++;
      const steep =
        quadSlope(grid, Math.floor(x / 4), Math.floor(z / 4)) > MAX_WALKABLE_SLOPE ||
        slopeAt(grid, x, z) > WALK_SLOPE;
      if (steep || ['solid', 'moat'].includes(castlePlaceAt(x, z)!)) return;
      if (boulders.some((one) => metres(one, { x, z }) <= ROCK_LARGE_RADIUS_M * one.scale!)) return;
      // Level ground on the rock outside the walls: nobody gets there any more.
      without.push(`${x}, ${z}`);
    });
    expect(elsewhere).toEqual([]);
    expect(without.length / 4, without.slice(0, 8).join(' | ')).toBeLessThan(40); // m²
    // 849 m² in H1; since 29 Dec 2026 the moat holds water, the strip in the east is mountain and the terrace has a spur of rock.
    expect(closed / 4).toBeLessThan(1700);
    grid.forAll((i, j, x, z) => {
      if (grid.get(i, j) !== land.get(i, j))
        expect(inCastleRect(CASTLE_LAND, x, z), `${x}, ${z}`).toBe(true);
      // The ward lies on the slope as it always was.
      if (inCastleRect(CASTLE_WARD, x, z)) expect(grid.get(i, j)).toBe(land.get(i, j));
    });
  });

  it('has no tree in the castle and none on its way', () => {
    const { world } = generated;
    const near = world.scatter.filter(
      (tree) =>
        inCastleRect(CASTLE_LAND, tree.x, tree.z) ||
        nearestOnPolyline(CASTLE_ROAD, tree.x, tree.z).distance < 2.5,
    );
    expect(near).toEqual([]);
  });
});
