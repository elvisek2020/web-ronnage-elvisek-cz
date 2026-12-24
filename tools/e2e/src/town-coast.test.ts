import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { priceAt } from './town';
import {
  COAST_CONTENT,
  TO_PODMAJACI,
  TO_SOLNICKY,
  TO_THE_RING,
  TO_THE_WRECK,
} from './town-coast-content';
import { standPoint, WORLD_CONTENT } from './world-scenario';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');
const short = (id: string) => id.replace(/^\w+\./, '');
const west = read('content/quests/coast_west.yaml');
const east = read('content/quests/coast_east.yaml');
const port = read('content/quests/coast.yaml');
const zone = read('content/zones/greenhollow.yaml');
/** The block of an entry up to the next one. */
const blockOf = (yaml: string, id: string) => {
  const start = yaml.indexOf(`- id: ${id}\n`);
  expect(start, id).toBeGreaterThan(-1);
  const next = yaml.slice(start + 1).search(/\n\s*- id: (?:quest|contract)\./);
  return yaml.slice(start, next < 0 ? undefined : start + 1 + next);
};

describe('coast steps of the town scenario (M6.4)', () => {
  it('match the people, the shop and the price', () => {
    const { ctirad, vavrinec, blazena, ambroz, zora, fish, gold } = COAST_CONTENT;
    for (const { id, x, z } of [ctirad, vavrinec, blazena, ambroz, zora]) {
      expect(zone).toContain(`npc: ${id}, x: ${x}, z: ${z},`);
    }
    expect(read(`content/npcs/${short(blazena.id)}.yaml`)).toContain(`shop: ${blazena.shop}`);
    const shop = read(`content/shops/${short(blazena.shop)}.yaml`);
    expect(shop).toMatch(new RegExp(`^price_factor: ${fish.factor}$`, 'm'));
    expect(shop).toContain(`item: ${fish.id}\n`);
    expect(read(`content/items/${short(fish.id)}.yaml`)).toMatch(
      new RegExp(`^price: ${fish.price}\\b`, 'm'),
    );
    expect(gold).toBeGreaterThan(priceAt(fish));
  });

  it('match the quests, their points and the XP of the hidden places', () => {
    const { anchor, bludice, salt, storm, level, wreck, ravenStones } = COAST_CONTENT;
    expect(blockOf(west, anchor.id)).toContain(`object: ${anchor.object}`);
    expect(blockOf(west, anchor.id)).toContain(`count: ${anchor.uses}`);
    expect(blockOf(west, bludice.id)).toContain(`object: ${bludice.object}`);
    expect(blockOf(west, salt.id)).toContain(`item: ${salt.item}`);
    expect(blockOf(west, salt.id)).toContain(`count: ${salt.count}`);
    expect(blockOf(east, storm.id)).toContain(storm.mob);
    expect(blockOf(east, storm.id)).toContain(storm.choice);
    const levels = [west, east].flatMap((yaml) =>
      [...yaml.matchAll(/min_level: (\d+)/g)].map((match) => Number(match[1])),
    );
    expect(Math.max(...levels)).toBeLessThanOrEqual(level);
    for (const { x, z } of [...anchor.points, bludice.at]) {
      expect(west).toMatch(new RegExp(`x: ${x},?\\s+z: ${z}\\b`));
    }
    for (const { id, xp } of [wreck, ravenStones]) {
      expect(zone).toMatch(
        new RegExp(`- id: ${id}\\n(?:    .*\\n)*?    discover: \\{ xp: ${xp} \\}`),
      );
    }
  });

  it('knows the three kill contracts of the regions', () => {
    for (const { id, mob, count } of COAST_CONTENT.contracts) {
      expect(blockOf(port, id)).toContain(`mobs: [${mob}], count: ${count} `);
    }
  });

  it('ends its ways at the stones and in the hidden places', () => {
    const { solnicky, podmajaci } = WORLD_CONTENT.waystones;
    expect(TO_SOLNICKY.at(-1)).toMatchObject(standPoint(solnicky));
    expect(TO_PODMAJACI.at(-1)).toMatchObject(standPoint(podmajaci));
    const rectOf = (id: string) =>
      new RegExp(
        `- id: ${id}\\n(?:    .*\\n)*?    rect: \\{ x: (\\d+), z: (\\d+), width: (\\d+), depth: (\\d+) \\}`,
      )
        .exec(zone)!
        .slice(1)
        .map(Number) as [number, number, number, number];
    for (const [id, end] of [
      ['wreck', TO_THE_WRECK.at(-1)!],
      ['raven_stones', TO_THE_RING.at(-1)!],
    ] as const) {
      const [x, z, width, depth] = rectOf(id);
      expect(end.x >= x && end.x < x + width && end.z >= z && end.z < z + depth, id).toBe(true);
    }
  });
});
