/**
 * R2.3 (./camp-store): the wagons stand where the last step of the chain is fought, in nobody's way, and are what they look like.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { nearestOnPolyline } from './canvas';
import {
  CAMP_STORE,
  floodFrom,
  generateGreenhollow,
  PATHS,
  ROADS,
  type GeneratedMap,
  type Point,
} from './index';
import { solidCells } from './south-solid';

let generated: GeneratedMap;
let content: ContentBundle;
beforeAll(async () => {
  generated = generateGreenhollow();
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
}, 120_000);

const metres = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

describe('the store of the camp U Hlásky', () => {
  it('stands inside the gate the Popeláři march to', () => {
    const chain = content.events!.chains!.find(({ id }) => id === 'event.foreign_fire')!;
    const step = chain.steps['store']!;
    if (step.kind !== 'defend') throw new Error('the store is not defended');
    const camp = content.zones[chain.zone]!.areas.find(({ id }) => id === 'hlaska_camp')!.rect;
    for (const { x, z } of CAMP_STORE) {
      expect(metres({ x, z }, step.target)).toBeLessThan(16);
      expect(x > camp.x && x < camp.x + camp.width && z > camp.z && z < camp.z + camp.depth).toBe(
        true,
      );
    }
  });

  it('closes its own cells and nothing behind them', () => {
    const { canvas, north, campStore } = generated;
    const reached = floodFrom(canvas, canvas.indexAt(60, 140));
    expect(campStore).toHaveLength(CAMP_STORE.length);
    for (const prop of campStore) {
      const own = campStore.flatMap((other) => solidCells({ canvas }, other));
      const cells = solidCells({ canvas }, prop);
      expect(cells.length).toBeGreaterThan(3);
      for (const index of cells)
        expect([canvas.blocked[index], north.blocked[index]]).toEqual([1, 1]);
      canvas.forCircle(prop.x, prop.z, 2.6, (index) => {
        if (canvas.blocked[index] || own.includes(index)) return;
        expect(reached[index], `beside (${prop.x}, ${prop.z})`).toBe(1);
      });
    }
  });

  it('leaves the way through the gate, the people and the stops of the walkers alone', () => {
    const zone = content.zones['zone.greenhollow']!;
    const people = zone.npcs.flatMap((npc) => [npc, ...(npc.route?.stops ?? [])]);
    const lines = [...ROADS.map(({ points }) => points), ...PATHS];
    for (const { x, z } of CAMP_STORE) {
      expect(Math.min(...people.map((person) => metres(person, { x, z })))).toBeGreaterThan(3.4);
      for (const line of lines) expect(nearestOnPolyline(line, x, z).distance).toBeGreaterThan(3);
    }
  });
});
