/**
 * R2.2 (docs/milestones/R2.md §14.2): the camps of the Popeláři on the real map. A pair has open ground around it to fight and to
 * leave a mark, no tree grows between the tents, whoever comes for the things of chapter 7 meets one pair at most, and the
 * pairs of the generator are the spawns of the zone. How the fights go: tools/sim-runner camps.test.ts.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Zone } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ASH_CAMPS,
  ASH_PAIR_RADIUS_M,
  floodFrom,
  generateGreenhollow,
  SLEEPING_ARCH,
  type GeneratedMap,
  type Point,
} from './index';
import { solidCells } from './south-solid';

const BAND = 'ash_people';
/** Room around the middle of a pair without a single closed cell (m): the largest mark of them is 2.5 m. */
const FIGHT_ROOM_M = 3.5;
/** The largest share of closed cells within 9 m of a pair: enough ways out of a line of 10 × 3 m. */
const MAX_CLOSED_NEAR = 0.12;

let generated: GeneratedMap;
let content: ContentBundle;
let zone: Zone;
let reached: Uint8Array;
beforeAll(async () => {
  generated = generateGreenhollow();
  const { canvas } = generated;
  reached = floodFrom(canvas, canvas.indexAt(60, 140));
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
  zone = content.zones['zone.greenhollow']!;
}, 120_000);

const metres = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const people = () =>
  zone.spawns.flatMap((spawn) =>
    content.mobs[spawn.mob]!.ai.pack_call?.band === BAND && 'center' in spawn ? [spawn] : [],
  );
const pairs = ASH_CAMPS.flatMap((camp) => camp.pairs.map((at) => ({ camp, at })));

describe('camps of the Popeláři', () => {
  it('hold ten pairs, exactly where the zone content puts two different people', () => {
    expect(pairs).toHaveLength(10);
    const spawns = people();
    expect(spawns).toHaveLength(20);
    for (const { camp, at } of pairs) {
      const here = spawns.filter(({ center }) => metres(center, at) === 0);
      expect(here.length, `${camp.id} ${at.x}, ${at.z}`).toBe(2);
      expect(new Set(here.map(({ mob }) => mob)).size).toBe(2);
      for (const { count, radius } of here) expect([count, radius]).toEqual([1, ASH_PAIR_RADIUS_M]);
    }
    const counts = ASH_CAMPS.map(({ id, pairs: own }) => [id, 2 * own.length]);
    expect(counts).toEqual([
      ['main', 8],
      ['south', 6],
      ['east', 6],
    ]);
    // One Popelmistr, with the bellringer beside him.
    const master = spawns.filter(({ mob }) => mob === 'mob.ash_master');
    expect(master).toHaveLength(1);
    expect(
      spawns.find(
        ({ mob, center }) => mob !== 'mob.ash_master' && metres(center, master[0]!.center) === 0,
      )?.mob,
    ).toBe('mob.ash_bellringer');
  });

  it('leave every pair open ground: to fight, and to walk out of a mark', () => {
    const { canvas } = generated;
    for (const { camp, at } of pairs) {
      const where = `${camp.id} ${at.x}, ${at.z}`;
      canvas.forCircle(at.x, at.z, FIGHT_ROOM_M, (index) => expect(reached[index], where).toBe(1));
      let [all, closed] = [0, 0];
      canvas.forCircle(at.x, at.z, 9, (index) => {
        all += 1;
        closed += canvas.blocked[index] as number;
      });
      expect(closed / all, where).toBeLessThan(MAX_CLOSED_NEAR);
    }
  });

  it('stand apart: the pairs of a camp never come within a call of each other', () => {
    for (const { pairs: own } of ASH_CAMPS) {
      for (const [i, a] of own.entries()) {
        for (const b of own.slice(i + 1)) {
          for (const { mob } of people()) {
            const { wander_m: strolls = 0, pack_call } = content.mobs[mob]!.ai;
            const reach = ASH_PAIR_RADIUS_M + strolls;
            expect(metres(a, b) - 2 * reach, mob).toBeGreaterThan(pack_call!.radius_m);
            // And the two of a pair always do.
            expect(2 * reach, mob).toBeLessThanOrEqual(pack_call!.radius_m);
          }
        }
      }
    }
  });

  it('grow no tree and lie on no crack; everything of a camp is within its reach', () => {
    const { canvas, world, south, ashCamps } = generated;
    for (const { id, fire, reach, tents, goods, breaks } of ASH_CAMPS) {
      const trees = [...world.scatter, ...south.scatter].filter(
        (tree) => tree.blocks !== 'none' && metres(tree, fire) < 12,
      );
      expect(trees, id).toEqual([]);
      for (const { x0, z0, x1, z1 } of [...tents, ...breaks]) {
        for (const corner of [
          { x: x0, z: z0 },
          { x: x1, z: z0 },
          { x: x0, z: z1 },
          { x: x1, z: z1 },
        ])
          expect(metres(corner, fire), id).toBeLessThanOrEqual(reach);
      }
      for (const thing of goods) expect(metres(thing, fire), id).toBeLessThanOrEqual(reach);
      expect(ashCamps.filter((prop) => metres(prop, fire) <= reach)).toHaveLength(
        1 + tents.length + goods.length + breaks.length,
      );
      let blocked = 0;
      canvas.forCircle(
        fire.x,
        fire.z,
        reach,
        (index) => (blocked += canvas.blocked[index] as number),
      );
      expect(blocked, id).toBeGreaterThan(60);
    }
  });

  it('nobody walks through the goods', () => {
    const { canvas, ashCamps } = generated;
    const goods = ashCamps.filter(({ model }) => model === 'clutter');
    expect(goods).toHaveLength(8);
    for (const prop of goods) {
      const cells = solidCells({ canvas }, prop);
      const open = cells.filter((index) => !canvas.blocked[index]).length;
      expect(open / cells.length, `${prop.style} ${prop.x}, ${prop.z}`).toBeLessThan(0.3);
    }
  });

  it('the arch stands on two piers, open between them and all around', () => {
    const { canvas } = generated;
    const { at, piers } = SLEEPING_ARCH;
    let closed = 0;
    canvas.forCircle(at.x, at.z, 5, (index, x, z) => {
      const isPier = piers.some((p) => x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1);
      expect(canvas.blocked[index], `${x}, ${z}`).toBe(isPier ? 1 : 0);
      closed += isPier ? 1 : 0;
    });
    expect(closed).toBe(16);
  });
});
