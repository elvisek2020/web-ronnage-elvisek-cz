/** The constants of the scenario `summit` (R2.4) against the content they were taken from. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { distance } from './movement';
import { SUMMIT_CONTENT } from './summit-scenario';

const pathOf = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const read = (path: string) => readFileSync(pathOf(path), 'utf8');
const zone = read('content/zones/greenhollow.yaml');
const chapter = read('content/quests/chapter_7.yaml');
const board = read('content/quests/foreign_fire.yaml');
const part = (text: string, id: string) =>
  text.split(`- id: ${id}\n`)[1]!.split(/\n {2,6}- id: /)[0]!;

describe('summit scenario constants (R2.4)', () => {
  const { level, start, past, ignac, quest, contract, up, down, encounter } = SUMMIT_CONTENT;

  it('match Ignác and both portals, and one joins beside the lower arch', () => {
    expect(zone).toContain(`{ npc: ${ignac.id}, x: ${ignac.x}, z: ${ignac.z},`);
    for (const { id, at, arrive, castMs } of [up, down]) {
      const portal = part(zone, id);
      expect(portal).toContain(`at: { x: ${at.x}, z: ${at.z} }`);
      expect(portal).toContain(`arrive: { x: ${arrive.x}, z: ${arrive.z} }`);
      expect(portal).toContain(`channel_s: ${castMs / 1000}\n`);
    }
    expect(part(zone, up.id)).toContain(`requires: { quest: ${quest.id} }`);
    expect(distance(start, up.at)).toBeLessThan(12);
  });

  it('match the last quest and the contract, their gold and their things', () => {
    const own = part(chapter, quest.id);
    expect(own).toContain(`min_level: ${level}`);
    expect(own).toContain(`requires: { quests: [${past.at(-1)}] }`);
    expect(own).toContain(`currency: ${quest.gold}\n`);
    expect(own).toContain(`choice: [${quest.piece}, `);
    expect(own).toContain(`kind: encounter, encounter: ${encounter.id} }`);
    expect(own).toContain(`kind: use, object: ${quest.object}, count: 1 }`);
    expect(chapter).toContain(
      `id: ${quest.object}, model: fire_bowl, points: [{ x: ${encounter.bowl.x}, z: ${encounter.bowl.z} }]`,
    );
    const daily = part(board, contract.id);
    expect(daily).toContain(`encounter: ${encounter.id} }`);
    expect(daily).toContain(`currency: ${contract.gold}, `);
    expect(daily).toContain(`{ item: ${contract.ember}, qty: ${contract.embers} }`);
  });

  it('match the fight: his place, his bowl and how many phases he has', () => {
    const file = 'content/encounters/kept_flame.yaml';
    expect(existsSync(pathOf(file)), file).toBe(true);
    const fight = read(file);
    expect(fight).toContain(`id: ${encounter.id}\n`);
    expect(fight).toContain(`mob: ${encounter.mob}\n`);
    expect(fight).toContain(`at: { x: ${encounter.bowl.x}, z: ${encounter.bowl.z} }`);
    expect(fight.match(/until_hp:/g)).toHaveLength(encounter.phases);
    const gap = distance(encounter.stand, encounter.bowl);
    expect(gap).toBeGreaterThan(1);
    expect(gap).toBeLessThan(3);
  });
});
