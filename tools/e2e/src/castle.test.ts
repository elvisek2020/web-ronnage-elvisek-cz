/** The constants of the scenario `castle` (H1) against the content they were taken from. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CASTLE_CONTENT } from './castle-scenario';
import { distance } from './movement';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');
const zone = read('content/zones/greenhollow.yaml');

describe('castle scenario constants (H1)', () => {
  const { area, discoverXp, greeting, kunhuta, questsFrom, toCourt, toGate, toKitchen, toTower } =
    CASTLE_CONTENT;
  const own = zone.split(`- id: ${area}\n`)[1]!.split(/\n {2}- /)[0]!;

  it('match the area, its discovery and Kunhuta', () => {
    expect(own).toContain(`discover: { xp: ${discoverXp} }`);
    const [, x, z, width, depth] =
      /rect: \{ x: ([\d.]+), z: ([\d.]+), width: ([\d.]+), depth: ([\d.]+) \}/
        .exec(own)!
        .map(Number);
    const isInside = (at: { x: number; z: number }) =>
      at.x >= x! && at.x < x! + width! && at.z >= z! && at.z < z! + depth!;
    expect(toGate.filter(isInside)).toEqual([]);
    expect([...toCourt, ...toKitchen, ...toTower].filter((at) => !isInside(at))).toEqual([]);
    expect(zone).toContain(`{ npc: ${kunhuta.id}, x: ${kunhuta.x}, z: ${kunhuta.z},`);
    expect(distance(toKitchen.at(-1)!, kunhuta)).toBeGreaterThan(1);
    // Below the first quest she greets a stranger, whatever else she says to those who came unsent.
    const dialogue = read('content/dialogues/keykeeper_kunhuta.yaml');
    expect(dialogue).toMatch(
      /first_visit: true, quest_open: quest\.light_in_the_castle \}, node: first/,
    );
    expect(dialogue).toContain(`level_min: ${questsFrom}`);
    expect(greeting.endsWith('.first')).toBe(true);
  });

  it('walk in legs the server plans at once', () => {
    const way = [...toGate, ...toCourt, ...toKitchen, ...toTower];
    way.slice(1).forEach((at, i) => expect(distance(way[i]!, at)).toBeLessThan(110));
  });
});
