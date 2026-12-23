import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SteerAckMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  freshTownPlayer,
  priceAt,
  TOWN_CONTENT,
  TOWN_LIMITS,
  TOWN_WALK,
  TOWN_WALL,
  townSlideProblem,
} from './town';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');
const short = (id: string) => id.replace(/^\w+\./, '');
/** The block of a quest in content/quests/coast.yaml. */
const questBlock = (id: string) => {
  const yaml = read('content/quests/coast.yaml');
  const start = yaml.indexOf(`- id: ${id}\n`);
  expect(start, id).toBeGreaterThan(0);
  return yaml.slice(start, yaml.indexOf('\n  - id: ', start + 1));
};

describe('town scenario constants', () => {
  it('match the placed people and their shops', () => {
    const zone = read('content/zones/greenhollow.yaml');
    const { matej, ctirad, judita, matous, krystof } = TOWN_CONTENT;
    for (const { id, x, z } of [matej, ctirad, judita, matous, krystof]) {
      expect(zone).toContain(`npc: ${id}, x: ${x}, z: ${z},`);
    }
    for (const [keeper, ware] of [
      [matous, TOWN_CONTENT.bread],
      [krystof, TOWN_CONTENT.weapon],
    ] as const) {
      expect(read(`content/npcs/${short(keeper.id)}.yaml`)).toContain(`shop: ${keeper.shop}`);
      const shop = read(`content/shops/${short(keeper.shop)}.yaml`);
      expect(shop).toMatch(new RegExp(`^price_factor: ${ware.factor}$`, 'm'));
      expect(shop).toContain(`item: ${ware.id} `);
      expect(read(`content/items/${short(ware.id)}.yaml`)).toMatch(
        new RegExp(`^price: ${ware.price}\\b`, 'm'),
      );
    }
    expect(priceAt(TOWN_CONTENT.bread)).toBe(22);
    expect(priceAt(TOWN_CONTENT.weapon)).toBe(528);
    expect(TOWN_LIMITS.gold).toBeGreaterThan(22 + 528);
  });

  it('match the two quests and the lanterns', () => {
    const { letter, lanterns } = TOWN_CONTENT;
    const first = questBlock(letter.id);
    expect(first).toContain(`min_level: ${letter.level}\n`);
    expect(first).toContain(`giver: ${TOWN_CONTENT.matej.id}\n`);
    expect(first).toContain(`turn_in: ${TOWN_CONTENT.ctirad.id}\n`);
    expect(first).toContain(`xp: ${letter.xp}\n`);
    expect(first).toContain(`currency: ${letter.gold}\n`);
    expect(first).toContain(`item: ${TOWN_CONTENT.bread.id}, qty: ${letter.bread}`);
    const second = questBlock(lanterns.id);
    expect(second).toContain(`min_level: ${lanterns.level}\n`);
    expect(second).toContain(`object: ${lanterns.object}, count: ${lanterns.uses}`);
    const objects = read('content/quests/coast.yaml').split(`id: ${lanterns.object}\n`)[1] ?? '';
    for (const { x, z } of lanterns.points) expect(objects).toContain(`{ x: ${x}, z: ${z} }`);
    expect(lanterns.points).toHaveLength(lanterns.uses);
  });

  it('walk along the plan of the generator', () => {
    const plan = read('tools/map-gen/src/south-town.ts');
    expect(plan).toContain('RIVER_BRIDGE: Rect = rect(626, 1304.5, 650, 1311.5)');
    expect(plan).toContain("id: 'river_gate', at: { x: 616, z: 1308 }");
    expect(plan).toMatch(/PIERS_X[^=]*= \[472, 516, 560\]/);
    // The northern wall: centre line z 1232, 1.8 m thick, open from the next cell on.
    expect(plan).toContain('TOWN_WALL_THICKNESS_M = 1.8');
    expect(TOWN_WALL.faceZ).toBe(1233);
    for (const { x, z } of TOWN_WALK) {
      expect(x > 326 && x < 748 && z > 1232 && z < 1440).toBe(true);
    }
  });
});

describe('town scenario helpers', () => {
  const ack = (x: number, z: number, active = true) =>
    ({ seq: 1, steps: 1, tick: 1, x, z, active }) as SteerAckMessage;

  it('judges a slide along the wall', () => {
    const good = [0, 1, 2, 3, 4, 5].map((k) => ack(500 - k, Math.max(1233, 1236 - k)));
    expect(townSlideProblem(good)).toBeNull();
    expect(townSlideProblem(good.slice(0, 3))).toMatch(/active acks/);
    expect(townSlideProblem([...good, ack(494, 1232.9)])).toMatch(/in the wall/);
    expect(townSlideProblem(good.map((a) => ack(a.x, 1236)))).toMatch(/never reached/);
    expect(townSlideProblem(good.map((a) => ack(500, a.z)))).toMatch(/slid only/);
  });

  it('makes different players on the test domain', () => {
    const [a, b] = [freshTownPlayer('T'), freshTownPlayer('U')];
    expect(a.email).not.toBe(b.email);
    expect(a.email).toMatch(/@ronnage\.test$/);
    expect(a.characterName).toMatch(/^Pristav[a-z]{7}$/);
  });
});
