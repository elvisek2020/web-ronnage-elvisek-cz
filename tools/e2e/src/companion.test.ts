import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COMPANION_CONTENT, freshCompanionLog, freshCompanionPlayers, hasHeard } from './companion';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../content/${path}`, import.meta.url)), 'utf8');

describe('companion scenario constants', () => {
  it('match the content', () => {
    const { camp, farM, hedvika, id, lateS, level, quest, stone, tonik } = COMPANION_CONTENT;
    const his = read('companions/tonik.yaml');
    expect(his).toContain(`id: ${id}`);
    expect(his).toContain(`home: { zone: zone.greenhollow, x: ${tonik.x}, z: ${tonik.z},`);
    expect(his).toContain(`id: ${quest}\n  category: side\n  min_level: ${level}`);
    expect(his).toContain('kind: visit, area: honey_meadow');
    expect(his).toContain(`id: ${camp.refusal}, bands: [ash_people]`);
    const zone = read('zones/greenhollow.yaml');
    expect(zone).toContain(`npc: ${hedvika.id}, x: ${hedvika.x}, z: ${hedvika.z},`);
    expect(zone).toMatch(new RegExp(`id: ${stone.id}, .*x: ${stone.x}, z: ${stone.z} `));
    expect(zone).toContain('mob: mob.ash_stoker, count: 1, center: { x: 662, z: 990 }');
    const [, rules = ''] = read('balance.yaml').split(/^companions:$/m);
    expect(rules).toContain(`far_m: ${farM},`);
    expect(rules).toContain(`late_s: ${lateS} }`);
    // 25 m around the camp and 5 m more, before he comes back.
    const fromCamp = ({ x, z }: { x: number; z: number }) => Math.hypot(x - 662, z - 990);
    expect(fromCamp(camp)).toBeLessThan(25);
    expect(fromCamp(camp.outside)).toBeGreaterThan(32);
  });

  it('two valid names on the test domain', () => {
    const { alone, friend } = freshCompanionPlayers(() => 0);
    expect([alone.characterName, friend.characterName]).toEqual(['Samotaaaaaaaa', 'Kumpanaaaaaaa']);
    for (const { email } of [alone, friend]) expect(email).toMatch(/@ronnage\.test$/);
  });
});

it('to hear that one has nobody is to hear nothing', () => {
  const log = freshCompanionLog();
  log.states.push({ own: null });
  log.bodies.push({ body: null });
  expect(hasHeard(log)).toBe(false);
  log.states.push({ own: { id: 'companion.tonik', mood: 'home' } });
  expect(hasHeard(log)).toBe(true);
});
