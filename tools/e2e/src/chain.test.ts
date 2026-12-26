/** The constants of the scenario `chain` (R2.3) against the content they were taken from. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHAIN_CONTENT } from './chain-scenario';
import { distance } from './movement';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');
const events = read('content/events.yaml');
const part = (id: string) => events.split(`- id: ${id}\n`)[1]!.split('\n  - id: ')[0]!;

describe('chain scenario constants (R2.3)', () => {
  const { drill, drillNameKey, step, notice, object, fire, guard, reward, level, start, real } =
    CHAIN_CONTENT;

  it('match the drill: one fire, one guard, a symbolic reward, only by a command', () => {
    const own = part(drill);
    expect(own).toContain(`name_key: ${drillNameKey}\n`);
    expect(own).toContain(`start: ${step}\n`);
    expect(own).toContain(`notice_key: ${notice}\n`);
    expect(own).toMatch(new RegExp(`id: ${object},`));
    expect(own).toContain(`points: [{ x: ${fire.x}, z: ${fire.z} }]`);
    expect(own).toContain(`mob: ${guard}, count: 1`);
    for (const [key, amount] of Object.entries(reward)) expect(own).toContain(`${key}: ${amount},`);
    expect(own).not.toContain('presence:');
    expect(own).toContain('min_level: 1\n');
  });

  it('nobody of the scenario can start the real chain, which starts by itself', () => {
    const own = part(real);
    expect(own).toContain('presence: { area: ash_waste');
    expect(Number(/min_level: (\d+)/.exec(own)![1])).toBeGreaterThan(level);
  });

  it('they join out of sight of the guard, a few steps from the fire', () => {
    expect(distance(start, fire)).toBeGreaterThan(12);
    expect(distance(start, fire)).toBeLessThan(25);
  });
});
