/** The constants of the scenario `answers` (R3) against the content they were taken from. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ANSWERS_CONTENT, isAsked } from './answers-scenario';
import { distance } from './movement';
import { SUMMIT_CONTENT } from './summit-scenario';

const pathOf = (path: string) =>
  fileURLToPath(new URL(`../../../content/${path}`, import.meta.url));
const read = (path: string) => readFileSync(pathOf(path), 'utf8');
const { third, prices, level, staffLevel, quest, candle, lamp, fights } = ANSWERS_CONTENT;

describe('answers scenario constants (R3)', () => {
  const branches = read('branches.yaml');

  it('match the buttons, their prices and that every old one is known at the level of the staff', () => {
    expect(branches).toContain(`level: ${level}\n`);
    const [, edge] = branches.split('id: branch.edge\n');
    const own = edge!.split('class.rune_mage')[0]!;
    expect(own.match(/- \{ place: /g)).toHaveLength(third.rank);
    expect(own).toContain(`place: ${third.place}, form: ${third.form}, sp: ${prices[1]} }`);
    expect(own).toContain(`, sp: ${prices[0]} }`);
    const file = (id: string) => read(`skills/${id.replace('skill.', '')}.yaml`);
    const needed = Number(/^level_required: (\d+)/m.exec(file(third.place))![1]);
    expect(needed).toBeLessThanOrEqual(staffLevel);
    // An attack turns into something for oneself: pressed without an enemy only the form can land.
    expect(file(third.place)).toContain('target: enemy');
    expect(file(third.form)).toContain('target: self');
  });

  // Asleep in R3.1: no question, no quest, no lamp.
  it.skipIf(!isAsked())(
    'match the trial: its quest, its lamp, its two fights and the candle',
    () => {
      expect(branches).toContain(`question: { quest: ${quest.id}, candle: ${candle.id} }`);
      const chapter = read('quests/chapter_8.yaml');
      expect(chapter).toContain(`id: ${quest.id}\n`);
      expect(chapter).toContain(`giver: ${ANSWERS_CONTENT.alzbeta.id}\n`);
      expect(chapter).toContain(`requires: { quests: [${SUMMIT_CONTENT.quest.id}] }`);
      expect(chapter).toContain(`currency: ${quest.gold}\n`);
      for (const npc of [ANSWERS_CONTENT.libuse.id, SUMMIT_CONTENT.ignac.id])
        expect(chapter).toContain(`kind: talk, npc: ${npc} }`);
      expect(read(`items/${candle.id.replace('item.', '')}.yaml`)).toContain(
        `price: ${candle.price}\n`,
      );
      const shop = ANSWERS_CONTENT.oldrich.shop.replace('shop.', '');
      expect(read(`shops/${shop}.yaml`)).toContain(`item: ${candle.id} }`);
      for (const [answer, { id, mob, phases, stand }] of Object.entries(fights)) {
        const file = `encounters/${id.replace('encounter.', '')}.yaml`;
        expect(existsSync(pathOf(file)), file).toBe(true);
        const fight = read(file);
        expect(fight).toContain(`mob: ${mob}\n`);
        expect(fight).toContain(`lends: ${answer}\n`);
        expect(fight.match(/until_hp:/g)).toHaveLength(phases);
        expect(fight).toContain(`at: { x: ${lamp.x}, z: ${lamp.z} }`);
        const gap = distance(stand, lamp);
        expect(gap).toBeGreaterThan(1);
        expect(gap).toBeLessThan(3);
      }
    },
  );

  it('match where people stand and which stone is beside them', () => {
    const zone = read('zones/greenhollow.yaml');
    const { alzbeta, hynek, libuse, oldrich } = ANSWERS_CONTENT;
    for (const { id, x, z } of [alzbeta, hynek, libuse, oldrich])
      expect(zone).toContain(`{ npc: ${id}, x: ${x}, z: ${z},`);
    for (const { stone, x, z } of [alzbeta, libuse, oldrich]) {
      const at = new RegExp(`\\{ id: ${stone}, name_key: \\S+ x: ([\\d.]+), z: ([\\d.]+)`).exec(
        zone,
      )!;
      expect(distance({ x: Number(at[1]), z: Number(at[2]) }, { x, z }), stone).toBeLessThan(20);
    }
  });
});
