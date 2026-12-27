/**
 * P2 (docs/milestones/T2.md §7.2): the camps of the Bdělí on the real map, by the rules of ./ash-camps.test: the pairs of the generator are the spawns of the zone,
 * each with open ground around it, and the camps lie so far apart that whoever comes to one from outside does not stand in the next. How the
 * fights go: tools/sim-runner vigil.test.ts.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  floodFrom,
  generateGreenhollow,
  VIGIL_CAMPS,
  VIGIL_PAIR_RADIUS_M,
  type GeneratedMap,
  type Point,
} from './index';
import { solidCells } from './south-solid';

const BAND = 'vigil';
const FIGHT_ROOM_M = 3.5;
const MAX_CLOSED_NEAR = 0.12;
/** From the pair of one camp to the nearest of another (m): the walk up to it (17 m) and the eyes of the next ones (7 m), with room for a step aside. */
const BETWEEN_CAMPS_M = 35;

let generated: GeneratedMap;
let content: ContentBundle;
let reached: Uint8Array;
beforeAll(async () => {
  generated = generateGreenhollow();
  const { canvas } = generated;
  reached = floodFrom(canvas, canvas.indexAt(60, 140));
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
});

const metres = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const pairs = VIGIL_CAMPS.flatMap((camp) => camp.pairs.map((at) => ({ camp, at })));

describe('camps of the Bdělí', () => {
  it('hold six pairs, exactly where the zone puts two different people', () => {
    const spawns = content.zones['zone.greenhollow']!.spawns.flatMap((spawn) =>
      content.mobs[spawn.mob]!.ai.pack_call?.band === BAND && 'center' in spawn ? [spawn] : [],
    );
    expect(spawns).toHaveLength(2 * pairs.length);
    for (const { at } of pairs) {
      const here = spawns.filter(({ center }) => metres(center, at) === 0);
      expect(new Set(here.map(({ mob }) => mob)).size, `${at.x}, ${at.z}`).toBe(2);
      for (const { count, radius } of here)
        expect([count, radius]).toEqual([1, VIGIL_PAIR_RADIUS_M]);
    }
  });

  it('leave every pair room, out of a call of the other one and far from the next camp', () => {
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
      for (const other of pairs) {
        if (other.at === at) continue;
        const least = other.camp === camp ? 12 : BETWEEN_CAMPS_M;
        expect(metres(other.at, at), where).toBeGreaterThanOrEqual(least);
      }
    }
  });

  it('have tents and wood that was never lit: every thing on dry sand, closed, within reach', () => {
    const { canvas, south } = generated;
    for (const { fire, goods, id, reach, tents } of VIGIL_CAMPS) {
      const own = south.tideProps.filter((prop) => metres(prop, fire) <= reach);
      expect(own, id).toHaveLength(tents.length + goods.length);
      expect(own.map(({ model }) => model)).not.toContain('campfire');
      expect(goods.find(({ style }) => style === 'firewood')).toMatchObject(fire);
      for (const prop of own) {
        expect(south.field.at(prop.x, prop.z), `${id} ${prop.x}, ${prop.z}`).toBeGreaterThan(-0.1);
        if (prop.model !== 'clutter') continue;
        const cells = solidCells({ canvas }, prop);
        const open = cells.filter((index) => !canvas.blocked[index]).length;
        expect(open / cells.length, `${prop.style} ${prop.x}, ${prop.z}`).toBeLessThan(0.3);
      }
    }
  });
});
