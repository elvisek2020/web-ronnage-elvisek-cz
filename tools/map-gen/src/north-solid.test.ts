/**
 * M4.17 (docs/milestones/M4.17.md §2 W7, ADR 0060), walkability audit of the old land (z < 1024 without the
 * window 0–256 m): what looks walkable is walkable and what is closed looks closed. The drawn geometry is
 * compared by apps/client/src/render/world/solid-props.test.ts.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { BIOMES, GROUND_TYPES, MAX_WALKABLE_SLOPE, type Biome } from '@ronnage/content-schema';
import {
  CRATER,
  fromSteerUnits,
  SCATTER_THIN,
  SCATTER_THIN_CIRCLES,
  standDensity,
  steerDirection,
  steerStepUnits,
  stepWithCollision,
  toSteerUnits,
} from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ALDER_CAMP,
  BLACK_WATCH,
  CAULDRON,
  COLS,
  DEFAULT_SEED,
  floodFrom,
  generateGreenhollow,
  isTurnedDeck,
  JOIN_Z0,
  LAKE,
  MASSIF_BOWL,
  MASSIF_TRAILS,
  quadSlope,
  REGIONS,
  RIDGES,
  ROWS,
  SOUTH_WAYSTONES,
  STAG_FORD,
  STAG_ISLE,
  WATCH_ARRIVALS,
  WAYSTONES,
  WORLD_MOB_AREAS,
  type GeneratedMap,
  type Point,
} from './index';
import { massifAdd } from './heights';
import { mulberry32 } from './random';
import { ROCK_SLOPE, slopeAt } from './slope-rule';
import { standingCells } from './solid-testing';

let generated: GeneratedMap;
let stands: Uint8Array;
let reached: Uint8Array;
beforeAll(() => {
  generated = generateGreenhollow();
  const { canvas, world, south, totems, ashCamps, campStore, watchTop } = generated;
  stands = standingCells(canvas, world.scatter, [
    ...world.props,
    ...south.props,
    ...totems,
    ...ashCamps,
    ...campStore,
    ...watchTop,
  ]);
  reached = floodFrom(canvas, canvas.indexAt(60, 140));
}, 120_000);

const groundAt = (index: number) =>
  GROUND_TYPES[generated.canvas.ground[index] as number] as string;
const at = (index: number): Point => ({
  x: ((index % COLS) + 0.5) / 2,
  z: (Math.floor(index / COLS) + 0.5) / 2,
});
const biomeOf = (x: number, z: number) =>
  BIOMES[generated.canvas.biome[generated.canvas.indexAt(x, z)] as number] as Biome;
const inWindow = ({ x, z }: Point) => x < 256 && z < 256;
const open = (x: number, z: number) => reached[generated.canvas.indexAt(x, z)] === 1;
const STEPS = [0, 1, -1, COLS, -COLS];

/** Rock is a wall one believes only where it is steep: in the cell or in the quad beside it. */
function steepRock(index: number): boolean {
  const { field } = generated.south;
  return STEPS.some((step) => {
    if (groundAt(index + step) !== 'rock') return false;
    const { x, z } = at(index + step);
    if (slopeAt(field, x, z) > ROCK_SLOPE - 0.05) return true;
    const [i, j] = [Math.floor(x / 4), Math.floor(z / 4)];
    return quadSlope(generated.heights.grid, i, j) > MAX_WALKABLE_SLOPE;
  });
}

/** Why a cell is closed, as one sees it. */
function reason(index: number): 'seen' | 'stands' | 'nothing' {
  const grounds = STEPS.map((step) => groundAt(index + step));
  if (grounds.includes('water') || grounds.includes('snow') || steepRock(index)) return 'seen';
  return stands[index] ? 'stands' : 'nothing';
}

describe('walkability audit: the old land', () => {
  it('has no invisible wall: open land ends at water, steep rock or something that stands there', () => {
    const { canvas } = generated;
    const walls: string[] = [];
    let border = 0;
    for (let row = 1; row < ROWS - 1; row++) {
      for (let col = 1; col < COLS - 1; col++) {
        const index = row * COLS + col;
        if (!canvas.blocked[index] || inWindow(at(index))) continue;
        if (!STEPS.some((step) => canvas.blocked[index + step] === 0)) continue;
        border++;
        if (reason(index) !== 'nothing') continue;
        const { x, z } = at(index);
        walls.push(`${x},${z} ${groundAt(index)}`);
      }
    }
    expect(border).toBeGreaterThan(20_000);
    // 18 543 in release 20261223.1230.
    expect(walls.length, walls.slice(0, 12).join(' | ')).toBeLessThanOrEqual(40);
  });

  it('stops a walk by the keyboard only at something one sees', () => {
    const { canvas } = generated;
    const grid = { cols: COLS, rows: canvas.rows, cellSize: 0.5, blocked: canvas.blocked };
    const rand = mulberry32(417);
    // Steps of less than half a cell: the walk stops exactly where it touches something.
    const step = steerStepUnits(2, 100);
    let walks = 0;
    let ends = 0;
    const nothing: string[] = [];
    while (walks < 20_000) {
      const start = { x: rand() * 1024, z: rand() * 1024 };
      const angle = Math.floor(rand() * 65_536);
      if (inWindow(start) || canvas.blocked[canvas.indexAt(start.x, start.z)]) continue;
      walks++;
      const { dx, dz } = steerDirection(angle);
      let p = { x: toSteerUnits(start.x), z: toSteerUnits(start.z) };
      for (let k = 0; k < 270; k++) {
        const next = stepWithCollision(grid, p.x, p.z, angle, step);
        if (next.blockedX || next.blockedZ) {
          // It slides along the other axis within the step: the cell it touched lies beside one of its ends.
          const touched = [p, next].map((q) => ({
            x: fromSteerUnits(q.x) + (next.blockedX ? Math.sign(dx) * 0.3 : 0),
            z: fromSteerUnits(q.z) + (next.blockedZ ? Math.sign(dz) * 0.3 : 0),
          }));
          const { x, z } = touched[0] as Point;
          if (x > 1 && z > 1 && x < 1023 && z < 1023 && !inWindow({ x, z })) {
            ends++;
            if (touched.every((q) => reason(canvas.indexAt(q.x, q.z)) === 'nothing'))
              nothing.push(`${x.toFixed(1)},${z.toFixed(1)}`);
          }
          break;
        }
        p = next;
      }
    }
    expect(ends).toBeGreaterThan(3000);
    // Release 20261223.1230: 19 % at nothing and 5 % at a crack of ember, measured exactly like this.
    expect(nothing.length / ends, nothing.slice(0, 12).join(' | ')).toBeLessThanOrEqual(0.01);
  });

  it('closes nothing that was open before, except what stands there now', () => {
    const fixture = JSON.parse(
      readFileSync(resolve(import.meta.dirname, 'fixtures/north-before-m417.json'), 'utf8'),
    ) as { blocked: string };
    const before = inflateSync(Buffer.from(fixture.blocked, 'base64'));
    const { canvas } = generated;
    const decks = [...generated.valleyProps, ...generated.world.props].filter(isTurnedDeck);
    const closed: string[] = [];
    let opened = 0;
    for (let index = 0; index < COLS * ROWS; index++) {
      const was = ((before[index >> 3] as number) >> (index & 7)) & 1;
      const is = canvas.blocked[index] as number;
      if (was && !is) opened++;
      if (was || !is) continue;
      const { x, z } = at(index);
      // The camp in the alder wood; the end of the stone ford moved onto the islet, its old edge is lake.
      const camp = ALDER_CAMP.rect;
      if (x > camp.x0 && x < camp.x1 && z > camp.z0 && z < camp.z1) continue;
      if (groundAt(index) === 'water' && nearFord(x, z) < 4) continue;
      if (stands[index]) continue;
      // M6.4: a deck ends where it is drawn, and a hill of the join took this ground (./join.test.ts).
      if (decks.some((deck) => Math.hypot(deck.x - x, deck.z - z) < (deck.width ?? 0) / 2 + 12))
        continue;
      if (z > JOIN_Z0) continue;
      closed.push(`${x},${z} ${groundAt(index)}`);
    }
    expect(opened / 4).toBeGreaterThan(50_000); // m²
    expect(closed.slice(0, 12)).toEqual([]);
  });

  it('keeps ridges, the rim and the walls of the crater closed', () => {
    for (const ridge of RIDGES) {
      const across = [ridge.from + 3, (ridge.from + ridge.to) / 2, ridge.to - 3];
      for (let along = ridge.along[0]; along < ridge.along[1]; along += 0.5) {
        if (ridge.passes.some(([a, b]) => along > a - 4 && along < b + 4)) continue;
        const path = across.map((v) => (ridge.axis === 'x' ? open(v, along) : open(along, v)));
        expect(path.some(Boolean), `${ridge.name} at ${along}`).toBe(false);
      }
    }
    for (let k = 0; k < 720; k++) {
      const angle = (k * Math.PI) / 360;
      const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
      const gap = dx * CAULDRON.gap.x + dz * CAULDRON.gap.z;
      if (gap > 0.9) continue; // Kotelní průrva
      const crest = open(CAULDRON.x + dx * CAULDRON.rimCrest, CAULDRON.z + dz * CAULDRON.rimCrest);
      expect(crest, `crest of the crater at ${k / 2}°`).toBe(false);
    }
    for (let s = 262; s < 1022; s += 0.5) {
      expect(open(2, s) || open(1022, s) || open(s, 2), `rim at ${s}`).toBe(false);
    }
  });
});

const nearFord = (x: number, z: number) => distanceTo(STAG_FORD.points, x, z);

/** True when one walks from a to b by the keyboard without touching a closed cell. */
function straight(a: Point, b: Point): boolean {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  for (let s = 0; s <= length; s += 0.2) {
    if (!open(a.x + ((b.x - a.x) * s) / length, a.z + ((b.z - a.z) * s) / length)) return false;
  }
  return true;
}

describe('places the owner could not walk', () => {
  it('Orlí římsa: a second way leads north of the massif to the ledge', () => {
    // Between trees one steps aside: a corridor 24 m wide must connect the points.
    const way = [
      { x: 816, z: 330 },
      { x: 890, z: 318 },
      { x: 965, z: 318 },
      { x: 994, z: 338 },
      { x: 1000, z: 350 },
    ];
    const { canvas } = generated;
    const inside = canvas.blocked.map((blocked, index) => {
      const { x, z } = at(index);
      if (blocked || z > 370 || z < 290 || x < 800) return 1;
      const near = way.slice(1).some((b, k) => {
        const a = way[k] as Point;
        const l2 = (b.x - a.x) ** 2 + (b.z - a.z) ** 2;
        const t = Math.max(
          0,
          Math.min(1, ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / l2),
        );
        return Math.hypot(a.x + t * (b.x - a.x) - x, a.z + t * (b.z - a.z) - z) < 12;
      });
      return near ? 0 : 1;
    });
    const corridor = Object.assign(Object.create(canvas) as typeof canvas, { blocked: inside });
    const flood = floodFrom(corridor, canvas.indexAt(816.25, 330.25));
    for (const p of way.slice(1)) expect(flood[canvas.indexAt(p.x, p.z)], `${p.x}`).toBe(1);
  });

  it('Popelný kotel: the client draws the cracks of the same crater', () => {
    const { x, z, floorRadius, gap, gapHalfWidth } = CAULDRON;
    expect(CRATER).toMatchObject({ x, z, floorRadius, gap, gapHalfWidth });
  });

  it('Popelný kotel: the whole floor and the ramp are open but for three dead trees at the rim', () => {
    const { canvas } = generated;
    let closed = 0;
    let cells = 0;
    let ember = 0;
    canvas.forCircle(CAULDRON.x, CAULDRON.z, CAULDRON.floorRadius - 5, (index) => {
      cells++;
      if (groundAt(index) === 'ember') ember++;
      if (canvas.blocked[index]) closed++;
    });
    expect(cells).toBeGreaterThan(13_000);
    expect(ember).toBeGreaterThan(900); // a net, not a few scribbles
    expect(closed).toBeLessThanOrEqual(12); // three trunks of 2 × 2 cells
    // (The wall rises within the last metres: rock.) From anywhere on the floor straight to the elite in the middle, and in from the road over the ramp.
    let blockedRays = 0;
    for (let k = 0; k < 360; k++) {
      const angle = (k * Math.PI) / 180;
      const from = { x: 900 + 34 * Math.cos(angle), z: 900 + 34 * Math.sin(angle) };
      if (!straight(from, { x: 900, z: 900 })) blockedRays++;
    }
    expect(blockedRays).toBeLessThanOrEqual(9);
    for (const side of [-6.5, 0, 6.5]) {
      const [nx, nz] = [-CAULDRON.gap.z * side, CAULDRON.gap.x * side];
      const ramp = (r: number) => ({
        x: CAULDRON.x + CAULDRON.gap.x * r + nx,
        z: CAULDRON.z + CAULDRON.gap.z * r + nz,
      });
      expect(straight(ramp(66), ramp(20)), `ramp ${side} m aside`).toBe(true);
    }
  });

  it('Kamenná lávka leads from the shore to the statue and round it', () => {
    const { points } = STAG_FORD;
    for (let k = 1; k < points.length; k++) {
      expect(straight(points[k - 1] as Point, points[k] as Point), `leg ${k}`).toBe(true);
    }
    for (let k = 0; k < 72; k++) {
      const angle = (k * Math.PI) / 36;
      const [x, z] = [STAG_ISLE.x + 3.5 * Math.cos(angle), STAG_ISLE.z + 3.5 * Math.sin(angle)];
      expect(open(x, z), `${x}, ${z}`).toBe(true);
    }
    expect(open(547, 451.5)).toBe(true); // the quest object
    expect(generated.south.field.at(547, 451.5)).toBeGreaterThan(LAKE.surface + 0.12);
  });

  it('Černé olšiny: one gets through everywhere, and the camp lies at the trail', () => {
    let land = 0;
    let free = 0;
    for (let z = 770; z < 985; z += 1) {
      for (let x = 40; x < 330; x += 1) {
        land++;
        if (open(x, z)) free++;
      }
    }
    expect(free / land).toBeGreaterThan(0.95);
    const { person, rect } = ALDER_CAMP;
    expect(open(person.x, person.z)).toBe(true);
    expect(open((rect.x0 + rect.x1) / 2, rect.z1 - 1)).toBe(true);
  });
});

describe('massifs and the mesa (ADR 0060)', () => {
  it('got no way over them: only the bowl and the ledge path lie inside, and no feet reach the top of Černá Hláska', () => {
    const { canvas, world } = generated;
    expect(world.problems).toEqual([]);
    let onMesa = 0;
    // R2.4: open up there, but only for whoever comes through the portal.
    const [top] = WATCH_ARRIVALS as readonly [Point];
    const above = floodFrom(canvas, canvas.indexAt(top.x, top.z));
    let openMesa = 0;
    let core = 0;
    const inside: string[] = [];
    canvas.forRect({ x0: 700, z0: 300, x1: 1024, z1: 640 }, (index, x, z) => {
      const mesa = Math.hypot(x - BLACK_WATCH.x, z - BLACK_WATCH.z) < BLACK_WATCH.topRadius - 2;
      if (mesa && reached[index]) onMesa++;
      if (mesa && above[index]) openMesa++;
      if (massifAdd(x, z, DEFAULT_SEED) < 12) return;
      core++;
      if (!reached[index]) return;
      const bowl = Math.hypot(
        (x - MASSIF_BOWL.x) / (MASSIF_BOWL.rx + 4),
        (z - MASSIF_BOWL.z) / (MASSIF_BOWL.rz + 4),
      );
      if (bowl > 1 && MASSIF_TRAILS.every((trail) => distanceTo(trail, x, z) > 12))
        inside.push(`${x},${z}`);
    });
    expect(core).toBeGreaterThan(20_000);
    expect(onMesa).toBe(0);
    expect(openMesa).toBeGreaterThan(2200);
    expect(inside.length, inside.slice(0, 12).join(' | ')).toBe(0);
  });
});

/** Distance of (x, z) from a polyline. */
const distanceTo = (points: readonly Point[], x: number, z: number) =>
  Math.min(
    ...points.slice(1).map((b, k) => {
      const a = points[k] as Point;
      const l2 = (b.x - a.x) ** 2 + (b.z - a.z) ** 2;
      const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / l2));
      return Math.hypot(a.x + t * (b.x - a.x) - x, a.z + t * (b.z - a.z) - z);
    }),
  );

describe('open woods', () => {
  it('leave room to see and to fight wherever mobs live', () => {
    const { world, canvas } = generated;
    const trunks = [
      ...world.scatter.filter((tree) => tree.blocks !== 'none'),
      ...world.props.filter((prop) => /^(?:tree|rock_large)/.test(prop.model)),
    ];
    let dense = 0;
    let points = 0;
    const count = (name: string, x: number, z: number) => {
      if (canvas.blocked[canvas.indexAt(x, z)]) return;
      const near = trunks.filter((t) => Math.hypot(t.x - x, t.z - z) < 10).length;
      points++;
      if (near >= 6) dense++;
      expect(near, `${name}: trunks within 10 m of (${x}, ${z})`).toBeLessThanOrEqual(8);
    };
    for (const { name, area } of WORLD_MOB_AREAS) {
      for (let z = area.z0 + 2; z < area.z1; z += 3)
        for (let x = area.x0 + 2; x < area.x1; x += 3) count(name, x, z);
    }
    for (const { x: cx, z: cz, radius } of SCATTER_THIN_CIRCLES) {
      for (let z = cz - radius; z <= cz + radius; z += 3)
        for (let x = cx - radius; x <= cx + radius; x += 3)
          if (Math.hypot(x - cx, z - cz) <= radius) count(`circle at ${cx}, ${cz}`, x, z);
    }
    expect(dense / points).toBeLessThan(0.01); // 30 % in release 20261223.1230
  });

  it('thin out exactly the mob areas of the layout and the round spawns of the zone', () => {
    expect(SCATTER_THIN).toEqual(
      WORLD_MOB_AREAS.map(({ area }) => ({ x0: area.x0, z0: area.z0, x1: area.x1, z1: area.z1 })),
    );
    const zone = readFileSync(
      resolve(import.meta.dirname, '../../../content/zones/greenhollow.yaml'),
      'utf8',
    );
    const round = /center: \{ x: ([\d.]+), z: ([\d.]+) \},\s*radius: ([\d.]+)/g;
    const circles = [...zone.matchAll(round)]
      .map(([, x, z, radius]) => ({ x: Number(x), z: Number(z), radius: Number(radius) }))
      .filter((circle) => circle.z < 1024 && !inWindow(circle));
    // M4.18: a mixed group is several spawns in one circle; the list names every circle once.
    const once = [...new Map(circles.map((circle) => [JSON.stringify(circle), circle])).values()];
    expect(once.length).toBeGreaterThan(90);
    expect(SCATTER_THIN_CIRCLES).toEqual(once);
  });

  it('keep the two dark woods dark: stands of trees between the mob areas', () => {
    const { world } = generated;
    const stands = world.scatter.filter(
      (tree) =>
        /^tree/.test(tree.kind) && standDensity(biomeOf(tree.x, tree.z), tree.x, tree.z) > 0.5,
    );
    // 709 until M4.18, whose new groups of creatures got their room.
    expect(stands.length).toBeGreaterThan(660);
    // No two trunks of a stand are neighbours: one walks through it.
    const close = stands.filter((a) =>
      stands.some((b) => a !== b && Math.hypot(a.x - b.x, a.z - b.z) < 2.6),
    );
    expect(close.length / stands.length).toBeLessThan(0.05);
  });
});

describe('waystones', () => {
  it('stand in every region: finding one uncovers its region on the atlas', () => {
    const { canvas } = generated;
    const biomes = new Set(
      [...WAYSTONES, ...SOUTH_WAYSTONES].map(
        ({ x, z }) => BIOMES[canvas.biome[canvas.indexAt(x, z)] as number],
      ),
    );
    for (const { id } of REGIONS) expect(biomes.has(id), id).toBe(true);
    expect(biomes.has('harbor_vale')).toBe(true);
  });
});
