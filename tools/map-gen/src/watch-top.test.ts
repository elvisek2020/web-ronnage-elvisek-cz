/**
 * R2.4 (docs/milestones/R2.md §27.2, design §9.2): the top of Černá Hláska on the real map. Everybody stands there who comes through the
 * portal and nobody else; the guardian has free ground for his marks; what one sees is what stops one; and the way up stands
 * where Ignác waits.
 */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Portal, Zone } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BLACK_WATCH,
  floodFrom,
  generateGreenhollow,
  quadSlope,
  scatterFootprint,
  SLEEPING_ARCH,
  WATCH_ARRIVALS,
  WATCH_TOP,
  type GeneratedMap,
  type Point,
} from './index';
import { GROUND_INDEX } from './canvas';
import { beforeCastle } from './castle-testing';
import { blockedBeforeRimHills, forChangedCells, lampCells } from './solid-testing';
import { solidCells } from './south-solid';

let generated: GeneratedMap;
let content: ContentBundle;
let zone: Zone;
/** Reached on foot from the spawn point, and from the arrival on the top. */
let below: Uint8Array;
let above: Uint8Array;
beforeAll(async () => {
  generated = generateGreenhollow();
  const { canvas } = generated;
  const [top] = WATCH_ARRIVALS as readonly [Point];
  below = floodFrom(canvas, canvas.indexAt(60, 140));
  above = floodFrom(canvas, canvas.indexAt(top.x, top.z));
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
  zone = content.zones['zone.greenhollow']!;
});

const metres = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

describe('the top of Černá Hláska', () => {
  it('is an island: open, within its rim, and nobody walks up or down', () => {
    const { canvas } = generated;
    let cells = 0;
    let farthest = 0;
    let both = 0;
    canvas.forAll((index, x, z) => {
      if (!above[index]) return;
      cells++;
      if (below[index]) both++;
      farthest = Math.max(farthest, metres({ x, z }, BLACK_WATCH));
    });
    expect(both).toBe(0);
    expect(cells / 4).toBeGreaterThan(950); // m²
    expect(farthest).toBeLessThan(WATCH_TOP.flatM);
    // Rock between the rim and the foot: nobody is moved over it (`snap_radius_m` 2, a jump of a skill 8 at most).
    let gap = Infinity;
    const rim: Point[] = [];
    canvas.forAll((index, x, z) => {
      if (above[index] && metres({ x, z }, BLACK_WATCH) > 17) rim.push({ x, z });
    });
    canvas.forCircle(BLACK_WATCH.x, BLACK_WATCH.z, 40, (index, x, z) => {
      if (below[index]) for (const cell of rim) gap = Math.min(gap, metres(cell, { x, z }));
    });
    expect(gap).toBeGreaterThan(5);
  });

  it('is the area `hlaska_top` and nothing else is: the client leads a quest to the arch by it (quest-ways.ts)', () => {
    const { x, z, width, depth } = zone.areas.find(({ id }) => id === 'hlaska_top')!.rect;
    const wrong: string[] = [];
    generated.canvas.forAll((index, cx, cz) => {
      const inside = cx >= x && cx < x + width && cz >= z && cz < z + depth;
      if ((above[index] && !inside) || (below[index] && inside)) wrong.push(`${cx}, ${cz}`);
    });
    expect(wrong).toEqual([]);
  });

  it('lies at one height, 40 m over its foot', () => {
    const { grid } = generated.heights;
    const height = grid.at(WATCH_TOP.bowl.x, WATCH_TOP.bowl.z);
    generated.canvas.forAll((index, x, z) => {
      if (above[index]) expect(Math.abs(grid.at(x, z) - height), `${x}, ${z}`).toBeLessThan(1.7);
    });
    expect(height - grid.at(SLEEPING_ARCH.at.x, SLEEPING_ARCH.at.z)).toBeGreaterThan(35);
    // Round the bowl not a step: the marks of the guardian lie flat.
    for (let j = 148; j < 153; j++)
      for (let i = 184; i < 189; i++) expect(quadSlope(grid, i, j)).toBeLessThan(0.01);
  });

  it('gives the guardian room: hardly anything stands inside his arena, nothing round the bowl', () => {
    const { canvas } = generated;
    const middle = { x: BLACK_WATCH.x, z: BLACK_WATCH.z + 4 };
    let all = 0;
    let closed = 0;
    canvas.forCircle(middle.x, middle.z, 14, (index) => {
      all++;
      closed += canvas.blocked[index] as number;
    });
    expect(closed / all).toBeLessThan(0.02);
    canvas.forCircle(WATCH_TOP.bowl.x, WATCH_TOP.bowl.z, 9, (index, x, z) => {
      const own = metres({ x, z }, WATCH_TOP.bowl) < 1;
      if (!own) expect(above[index], `${x}, ${z}`).toBe(1);
    });
  });

  it('what stands there is closed, and only that', () => {
    const { canvas, watchTop, world } = generated;
    for (const prop of watchTop.filter(({ model }) => ['clutter', 'bench'].includes(model))) {
      const cells = solidCells({ canvas }, prop);
      expect(cells.length).toBeGreaterThanOrEqual(3);
      const open = cells.filter((index) => !canvas.blocked[index]).length;
      expect(open / cells.length, `${prop.model} ${prop.x}, ${prop.z}`).toBeLessThan(0.3);
    }
    for (const { x, z, model } of watchTop.filter(({ model }) => /column|campfire/.test(model)))
      expect(canvas.blocked[canvas.indexAt(x, z)], model).toBe(1);
    // One stands under the arch, right at the rim, and not in its piers.
    const { arch, piers } = WATCH_TOP;
    for (let dz = -3; dz <= 0; dz += 0.5)
      expect(above[canvas.indexAt(arch.x + 0.1, arch.z + dz + 0.1)], `${dz}`).toBe(1);
    for (const { x0, z0, x1, z1 } of piers)
      expect(canvas.blocked[canvas.indexAt((x0 + x1) / 2, (z0 + z1) / 2)]).toBe(1);
    const towers = world.props.filter(({ model }) => model === 'fortress_tower');
    expect(towers.filter((tower) => metres(tower, BLACK_WATCH) < 20)).toHaveLength(1);
    const { tower } = WATCH_TOP;
    canvas.forCircle(tower.x, tower.z, 3.8, (index) => expect(canvas.blocked[index]).toBe(1));
  });

  it('grows nothing, and no creature lives where a mage could shoot it from the rim', () => {
    const { world } = generated;
    expect(world.scatter.filter((tree) => metres(tree, BLACK_WATCH) < 21)).toEqual([]);
    const { skills, ai } = content.balance;
    const reach =
      skills.range_tolerance_m +
      Math.max(
        ...Object.values(content.classes).flatMap((own) =>
          own.skills.map((id) => content.skills[id]!.range_m ?? 0),
        ),
      );
    expect(reach).toBeLessThanOrEqual(18.5);
    const rim: Point[] = [];
    generated.canvas.forAll((index, x, z) => {
      if (above[index] && metres({ x, z }, BLACK_WATCH) > 15) rim.push({ x, z });
    });
    // It strolls around its home, and that lies anywhere in the circle.
    const near = zone.spawns.flatMap((spawn) => {
      const { center, radius = 0 } = 'center' in spawn ? spawn : {};
      if (!center || metres(center, BLACK_WATCH) > 120) return [];
      const stroll = content.mobs[spawn.mob]!.ai.wander_m ?? ai.wander_radius_m;
      const gap = Math.min(...rim.map((cell) => metres(cell, center))) - radius - stroll;
      return [{ mob: spawn.mob, gap }];
    });
    expect(near.length).toBeGreaterThan(5);
    expect(near.filter(({ gap }) => gap < reach)).toEqual([]);
  });
});

describe('the old lamp (R3)', () => {
  const { lamp } = WATCH_TOP;

  it('is where both shadows are called, and everybody who stands at it is well inside their arena', () => {
    const shadows = Object.values(content.encounters!).filter(({ lends }) => lends !== undefined);
    expect(shadows).toHaveLength(2);
    for (const { object, arena } of shadows) {
      expect(object).toEqual({ model: 'old_lamp', at: lamp, use_radius_m: 3 });
      // One step back is no way out (`encounters` ends the fight outside).
      expect(metres(lamp, arena.center) + object.use_radius_m).toBeLessThan(arena.radius - 1);
    }
  });

  it('closes its own four cells and nothing else, beside the bench that has always been there', () => {
    const { canvas, watchTop } = generated;
    const { north } = beforeCastle(generated); // H1
    const cells = lampCells(canvas, watchTop);
    expect(cells).toHaveLength(4);
    for (const index of cells) expect(canvas.blocked[index]).toBe(1);
    // One walks all around it.
    canvas.forCircle(lamp.x, lamp.z, 1.8, (index, x, z) => {
      if (!cells.includes(index)) expect(above[index], `${x}, ${z}`).toBe(1);
    });
    const bench = watchTop.find(({ model }) => model === 'bench')!;
    expect([bench.x, bench.z]).toEqual([730.2, 598.2]);
    // The value of `NORTH_SHA256.blocked` (./north-frozen.test.ts) before the lamp, in release 20261226.1700.
    const blocked = north.blocked.slice();
    for (const index of cells) blocked[index] = 0;
    expect(createHash('sha256').update(blocked).digest('hex')).toBe(
      '394d626ad877542ff62ce4e26eaccea43a188ef85b9d6beaf46a3e8f04b77041',
    );
  });
});

describe('the old land around it', () => {
  const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  /** The one trunk that grew where the herd had lived. */
  const TRUNK = { x: 794.5, z: 605.5 };

  it('is cell by cell the one of R2.3: with the top closed again and one trunk felled the hashes are the old ones', () => {
    const { world } = generated;
    const { north } = beforeCastle(generated); // H1
    const trunks = world.scatter.filter((tree) => metres(tree, TRUNK) < 2);
    expect(trunks).toHaveLength(1);
    const blocked = north.blocked.slice();
    const ground = north.ground.slice();
    north.forCircle(BLACK_WATCH.x, BLACK_WATCH.z, WATCH_TOP.flatM, (index) => {
      blocked[index] = 1;
      ground[index] = GROUND_INDEX.rock;
    });
    for (const index of scatterFootprint(north, trunks[0]!)) blocked[index] = 0;
    // The hills round the valley and the bays of the mountains came later (./rim-hills.test.ts).
    const land = blockedBeforeRimHills();
    forChangedCells((index) => {
      blocked[index] = land[index] as number;
      ground[index] = 255;
    });
    // The values of `NORTH_SHA256` (./north-frozen.test.ts) in R2.3; the ground without the cells named above.
    expect(sha256(ground)).toBe('d4c7207ec40fc423609818a73e65922309f8568b385470381b0de0111a2927bf');
    expect(sha256(blocked)).toBe(
      'f6faa0efdad4211d74687d23b39607761e74ea79ffc0eeaeedb1616ecbc87a1b',
    );
  });
});

describe('the portals of Černá Hláska', () => {
  it('lead where the generator opened the land, with free ground around both ends', () => {
    const { canvas } = generated;
    // The boats of P1 are the other two (./tide.test.ts).
    const arches = zone.portals?.filter(({ look }) => look !== 'boat').map(({ id }) => id);
    expect(arches).toEqual(['hlaska_up', 'hlaska_down']);
    const [up, down] = zone.portals as [Portal, Portal];
    expect(up.at).toEqual(SLEEPING_ARCH.at);
    expect(down.at).toEqual(WATCH_TOP.arch);
    expect(up.requires).toEqual({ quest: 'quest.last_ember' });
    expect(down.requires).toBeUndefined();
    const [top, foot] = WATCH_ARRIVALS as readonly [Point, Point];
    expect([up.arrive, down.arrive]).toEqual([top, foot]);
    canvas.forCircle(top.x, top.z, 4.5, (index) => expect(above[index]).toBe(1));
    canvas.forCircle(foot.x, foot.z, 3, (index) => expect(below[index]).toBe(1));
    // Whoever arrives does not stand in the next arch.
    expect(metres(top, down.at)).toBeGreaterThan(down.use_radius_m + 2);
    expect(metres(foot, up.at)).toBeGreaterThan(up.use_radius_m);
  });

  it('end inside the area with the name of the top, which only the portal reaches', () => {
    const { canvas } = generated;
    const ids = zone.areas.map(({ id }) => id);
    expect(ids.indexOf('hlaska_top')).toBe(ids.indexOf('black_watch') - 1);
    const area = zone.areas.find(({ id }) => id === 'hlaska_top')!;
    expect(area.discover).toBeUndefined();
    const { x: x0, z: z0, width, depth } = area.rect;
    canvas.forRect({ x0, z0, x1: x0 + width, z1: z0 + depth }, (index, x, z) =>
      expect(below[index], `${x}, ${z}`).toBe(0),
    );
    const [top] = WATCH_ARRIVALS as readonly [Point];
    expect(top.x > x0 && top.x < x0 + width && top.z > z0 && top.z < z0 + depth).toBe(true);
  });
});
