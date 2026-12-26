/**
 * The camps of the Popeláři (docs/milestones/R2.md §14.2): whoever is careful meets two of them and wins alone, and the
 * Popelmistr with his bellringer is a fight for one draught. Real content, real places, everybody of the camps at home.
 *
 * Needs the behaviour of `pack_call.band`, `ai.wander_m` and `ai.skill_gap_s` (lane „rules“): without them everybody strolls up to 6 m and
 * nobody comes to help.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { applyDamage, castingOf, healFull, Mob, Position } from '@ronnage/sim';
import { contextOf } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  attackersOf,
  campFight,
  enterCamps,
  pairsOf,
  peopleAt,
  type CampResult,
  type Pair,
} from './camps';
import { HANDS } from './duel';
import type { GearTier } from './economy';

const MASTER = 'mob.ash_master';
const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
/** Gear of a shop at that level (`GEAR_TIERS`). */
const SHOP: readonly (readonly [level: number, gear: GearTier['name']])[] = [
  [17, 'highland'],
  [18, 'highland'],
  [19, 'beacon'],
];
const STROLL_S = 600;
/** Share of the fights in which somebody of another pair joined. */
const MAX_CROWDED = 0.02;

let content: ContentBundle;
let pairs: Pair[];
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  pairs = pairsOf(content);
}, 120_000);

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const sayOf = (fights: CampResult[]) => {
  const won = fights.filter((fight) => fight.won);
  return (
    `${won.length}/${fights.length} won, ${mean(fights.map((f) => f.seconds)).toFixed(0)} s, ` +
    `${(100 * mean(won.map((f) => f.hpLeft))).toFixed(0)} % HP left, draught in ` +
    `${fights.filter((f) => f.drank).length}, at most ${Math.max(...fights.map((f) => f.most))} at once, ` +
    `${mean(fights.map((f) => f.marked)).toFixed(1)} of ${mean(fights.map((f) => f.marks)).toFixed(1)} marks`
  );
};

describe('camps of the Popeláři', () => {
  it('have ten pairs, one of them with the Popelmistr', () => {
    expect(pairs).toHaveLength(10);
    expect(pairs.filter(({ mobs }) => mobs.includes(MASTER))).toHaveLength(1);
  });

  describe.each(Object.keys(HANDS))('%s', (classId) => {
    it.each(SHOP)('beats every ordinary pair alone at level %i in %s', (level, gear) => {
      const lines: string[] = [];
      const all: CampResult[] = [];
      for (const pair of pairs.filter(({ mobs }) => !mobs.includes(MASTER))) {
        const fights = SEEDS.map((seed) =>
          campFight({ content, pair, classId, level, gear, seed }),
        );
        all.push(...fights);
        lines.push(`(${pair.at.x}, ${pair.at.z}) ${pair.mobs.join(' + ')}: ${sayOf(fights)}`);
        expect(
          fights.filter(({ won }) => won).length / fights.length,
          lines.at(-1),
        ).toBeGreaterThanOrEqual(0.9);
      }
      const summary = `${classId} ${level} ${gear}: ${sayOf(all)}\n${lines.join('\n')}`;
      expect(
        mean(all.filter(({ won }) => won).map(({ hpLeft }) => hpLeft)),
        summary,
      ).toBeGreaterThanOrEqual(0.5);
      // Whoever comes from outside has two on him. A shieldbearer whose run ends beside the next pair may wake it: 13 of 4 800 fights
      // of a warden, so that alone is no fault, more of it is.
      const crowded = all.filter(({ most }) => most > 2);
      expect(crowded.length / all.length, summary).toBeLessThanOrEqual(MAX_CROWDED);
    });

    it('beats the Popelmistr and his bellringer at level 19 with one draught', () => {
      const pair = pairs.find(({ mobs }) => mobs.includes(MASTER))!;
      const fights = [...SEEDS, ...SEEDS.map((seed) => seed + 100)].map((seed) =>
        campFight({ content, pair, classId, level: 19, gear: 'beacon', seed }),
      );
      const summary = `${classId}: ${sayOf(fights)}`;
      expect(
        fights.filter(({ won }) => won).length / fights.length,
        summary,
      ).toBeGreaterThanOrEqual(0.8);
      expect(mean(fights.map(({ marks }) => marks)), summary).toBeGreaterThan(1);
    });
  });

  it('call two and never three, however long they strolled', () => {
    for (const pair of pairs) {
      // Somebody stands near enough to keep them awake, and far enough not to be seen.
      const { sim, player } = enterCamps(
        { content, classId: 'class.warden', level: 19, gear: 'beacon', seed: 7 },
        { x: pair.camp.x + 30, z: pair.camp.z },
      );
      const { world } = sim;
      for (let i = 0; i < STROLL_S * 10; i++) sim.step();
      const camp = world.query(Mob).filter((mob) => {
        const { homeX, homeZ } = world.require(mob, Mob);
        return Math.hypot(homeX - pair.camp.x, homeZ - pair.camp.z) < 20;
      });
      for (const mob of camp) {
        const { homeX, homeZ } = world.require(mob, Mob);
        const { x, z } = world.require(mob, Position);
        expect(Math.hypot(x - homeX, z - homeZ), 'strolls').toBeLessThanOrEqual(1.6);
      }
      const people = peopleAt(sim, pair);
      expect(people).toHaveLength(2);
      const ctx = contextOf(sim);
      applyDamage(ctx, people[0]!, 1, player);
      expect(attackersOf(sim, player).sort((a, b) => a - b)).toEqual(
        [...people].sort((a, b) => a - b),
      );
    }
  });

  it('nobody begins a second skill within the gap', () => {
    const master = pairs.find(({ mobs }) => mobs.includes(MASTER))!;
    const { sim, player } = enterCamps(
      { content, classId: 'class.warden', level: 19, gear: 'beacon', seed: 3 },
      { x: master.at.x - 4, z: master.at.z - 4 },
    );
    const { world, clock } = sim;
    const [leader] = peopleAt(sim, master).slice(-1);
    const gapMs = content.mobs[MASTER]!.ai.skill_gap_s! * 1000;
    let [endedAtMs, casting, casts] = [Number.NEGATIVE_INFINITY, false, 0];
    for (let i = 0; i < 900; i++) {
      sim.step();
      // Endless health: only their rhythm counts here.
      healFull(contextOf(sim), player);
      const now = castingOf(world, leader!) !== null;
      if (now && !casting) {
        expect(clock.nowMs - endedAtMs).toBeGreaterThanOrEqual(gapMs);
        casts += 1;
      }
      if (!now && casting) endedAtMs = clock.nowMs;
      casting = now;
    }
    expect(casts).toBeGreaterThan(3);
  });
});
