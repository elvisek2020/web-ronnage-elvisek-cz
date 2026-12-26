/** The constants of the scenario `ashfolk` (R2.2) against the content they were taken from. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ASHFOLK_CONTENT, isAfter } from './ashfolk-scenario';
import { distance } from './movement';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');
const zone = read('content/zones/greenhollow.yaml');
const chapter = read('content/quests/chapter_7.yaml');
const part = (id: string) => chapter.split(`- id: ${id}\n`)[1]!.split('\n  - id: ')[0]!;

describe('ashfolk scenario constants (R2.2)', () => {
  const { drahomira, blanka, ignac, footprints, stone, burnt, pair, people, past, level } =
    ASHFOLK_CONTENT;

  it('match the people and the pair of the zone', () => {
    for (const { id, x, z } of [drahomira, blanka, ignac]) {
      expect(zone).toContain(`{ npc: ${id}, x: ${x}, z: ${z},`);
    }
    for (const mob of pair.mobs) {
      expect(zone).toContain(
        `{ mob: ${mob}, count: 1, center: { x: ${pair.at.x}, z: ${pair.at.z} }, radius: 1 }`,
      );
      expect(read(`content/mobs/${mob.slice(4)}.yaml`)).toContain('band: ash_people');
    }
    expect(distance(pair.outside, pair.at)).toBeGreaterThan(12);
  });

  it('match the three quests, their gold and their things', () => {
    for (const { id, gold } of [footprints, stone, burnt]) {
      const quest = part(id);
      expect(quest).toContain(`min_level: ${level}`);
      expect(quest).toContain(`currency: ${gold}\n`);
      expect(quest).toContain('xp: 0\n');
    }
    expect(part(footprints.id)).toContain(`requires: { quests: [${past.at(-1)}] }`);
    expect(part(stone.id)).toContain(
      `kind: deliver, item: ${stone.scarf}, count: ${stone.scarves} }`,
    );
    expect(part(stone.id)).toContain(`count: ${stone.kills},`);
    for (const id of people) expect(part(stone.id)).toContain(id);
    for (const { x, z } of footprints.points) expect(chapter).toContain(`{ x: ${x}, z: ${z} }`);
    for (const { object, goal, x, z } of burnt.things) {
      expect(part(burnt.id)).toContain(`{ id: ${goal}, kind: use, object: ${object}, count: 1 }`);
      expect(chapter).toMatch(
        new RegExp(`id: ${object}, model: ${object}, points: \\[\\{ x: ${x}, z: ${z} \\}\\]`),
      );
    }
  });

  it('whoever announces an attack is still after the player, though it has no target meanwhile', () => {
    const mob = { dead: false, targetId: 0, casting: '' };
    expect(isAfter(mob, 7)).toBe(false);
    expect(isAfter({ ...mob, targetId: 7 }, 7)).toBe(true);
    expect(isAfter({ ...mob, casting: pair.casts[0] }, 7)).toBe(true);
    expect(isAfter({ ...mob, casting: pair.casts[0], dead: true }, 7)).toBe(false);
  });
});
