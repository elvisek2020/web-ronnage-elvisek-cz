/** The constants of the scenario `shoals` (P2 to P5) against the content they were taken from. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { MobStateView } from '@ronnage/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Joined } from './m2';
import { distance } from './movement';
import { QUEST_LIMITS } from './quest';
import { calmAt, SHOALS_CONTENT, strikersOf } from './shoals-scenario';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');
const zone = read('content/zones/greenhollow.yaml');
/** Numbers of a flow mapping `{ x: …, z: … }`, in the order they stand. */
const pointsOf = (text: string) =>
  [...text.matchAll(/\{ x: ([\d.]+), z: ([\d.]+) \}/g)].map((at) => ({
    x: Number(at[1]),
    z: Number(at[2]),
  }));

describe('shoals scenario constants (P2 to P5)', () => {
  const { cabin, cenek, chain, hata, lamps, landlord, level, past, quest, tenant } = SHOALS_CONTENT;
  const story = read('content/quests/chapter_9.yaml');
  const questPart = (id: string) => story.split(`- id: ${id}\n`)[1]!.split(/\n {2}- id: /)[0]!;

  it('match the people, and what the order asks for', () => {
    for (const { id, x, z } of [hata, cenek])
      expect(zone).toContain(`{ npc: ${id}, x: ${x}, z: ${z},`);
    expect(questPart(quest)).toContain(`giver: ${cenek.id}\n`);
    expect(questPart(quest)).toContain(`requires: { quests: [${past.at(-1)}] }`);
    expect(questPart(quest)).toContain(`encounter: ${cabin.id} `);
    expect(level).toBeGreaterThanOrEqual(Number(/min_level: (\d+)/.exec(questPart(quest))![1]));
  });

  it('match the cabin, near enough to knock', () => {
    const encounter = read('content/encounters/landlord.yaml');
    expect(encounter).toContain(`id: ${cabin.id}\n`);
    expect(encounter).toContain(`mob: ${cabin.mob}\n`);
    expect(encounter.match(/until_hp:/g)).toHaveLength(cabin.phases);
    const [, at, reach] = /object: \{.*at: (\{.*?\}), use_radius_m: ([\d.]+)/.exec(encounter)!;
    expect(distance(cabin.stand, pointsOf(at!)[0]!)).toBeLessThan(Number(reach));
  });

  it('match the tenant, the open Pan domácí, his lamps and the rent', () => {
    const near = (mob: string, at: { x: number; z: number }) =>
      zone
        .split(/\n {2}- /)
        .filter((row) => row.includes(`mob: ${mob}`))
        .some((row) => pointsOf(row).some((one) => distance(one, at) < 1));
    expect(near(tenant.mob, tenant.at)).toBe(true);
    expect(near(landlord.mob, landlord.at)).toBe(true);
    expect(pointsOf(zone.split(`- id: ${lamps.id}\n`)[1]!.split('burn_s')[0]!)).toEqual(
      lamps.points,
    );
    const contract = read('content/quests/shoals.yaml').split(`- id: ${landlord.contract}\n`)[1]!;
    expect(contract.split('- id: ')[0]).toContain(`mobs: [${landlord.mob}], count: 1`);
  });

  it('match the lamps of the chain', () => {
    const own = read('content/events.yaml').split(`- id: ${chain.id}\n`)[1]!;
    const step = own.split(`      ${chain.first}:\n`)[1]!.split(`      ${chain.next}:\n`)[0]!;
    expect(own).toContain(`start: ${chain.first}\n`);
    expect(step).toContain(`id: ${chain.object}\n`);
    expect(step).toContain(`on_success: { step: ${chain.next} }`);
    expect(step).toContain(`announce_s: ${chain.announceMs / 1000}\n`);
    expect(pointsOf(step.split('points:')[1]!.split('use_s')[0]!)).toEqual(chain.lamps);
  });
});

describe('out of combat at a lamp', () => {
  afterEach(() => void vi.useRealTimers());
  const SELF = 7;
  const [lamp] = SHOALS_CONTENT.lamps.points;
  const crab = (id: number, over: Partial<MobStateView> = {}) =>
    ({
      ...{ id, templateId: 'mob.tenant_crab', x: lamp.x + 1, z: lamp.z, level: 21 },
      ...{ dead: false, targetId: 0, hpPct: 100 },
      ...over,
    }) as MobStateView;

  it('only a living one that fights this character has to go', () => {
    const mobs = [
      crab(1),
      crab(2, { targetId: SELF }),
      crab(3, { targetId: SELF, dead: true }),
      crab(4, { targetId: 8 }),
    ];
    expect(strikersOf(mobs, SELF).map(({ id }) => id)).toEqual([2]);
  });

  it('drives away whoever keeps striking, one after another, then waits for the calm', async () => {
    vi.useFakeTimers();
    const mobs = [crab(1, { targetId: SELF }), crab(2, { targetId: SELF }), crab(3)];
    const attacked: number[] = [];
    const zone = {
      label: 'M',
      lastOwnCombatAt: Date.now(),
      mobs: () => mobs,
      player: () => ({ ...lamp, moving: false }),
      stop: () => undefined,
      attack(id: number) {
        attacked.push(id);
        zone.lastOwnCombatAt = Date.now();
        mobs[id - 1] = crab(id, { dead: true, targetId: SELF });
      },
    };
    // As the crab of Dvorek: a blow every two seconds for as long as it lives.
    const blows = setInterval(() => {
      if (strikersOf(mobs, SELF).length > 0) zone.lastOwnCombatAt = Date.now();
    }, 2_000);
    const from = Date.now();
    let tookMs = 0;
    const done = calmAt({ zone, self: SELF } as unknown as Joined, lamp).then(() => {
      tookMs = Date.now() - from;
    });
    await vi.advanceTimersByTimeAsync(30_000);
    clearInterval(blows);
    await done;
    expect(attacked).toEqual([1, 2]);
    expect(tookMs).toBeGreaterThan(QUEST_LIMITS.calm);
    expect(tookMs).toBeLessThan(QUEST_LIMITS.calm + 3_000);
  });
});
