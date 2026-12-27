/**
 * M4.16 (docs/milestones/M4.16.md §10): the invasion is worth coming to at every level and beats neither
 * quests nor daily contracts. Real content, expected values, the same model as economy.test.ts; plus who
 * is rewarded, played with the real modules.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { chainOf, type ContentBundle, type Invasion } from '@ronnage/content-schema';
import {
  buyUnitPrice,
  eventRewardFor,
  lampThanksFor,
  type EventRewardAmounts,
} from '@ronnage/shared';
import {
  contributionsOf,
  Dead,
  EventMob,
  EVENTS_COMMANDS,
  eventRunOf,
  findPlayerEntity,
  GAME_MODULES,
  PRESENCE_COMMANDS,
  SKILLS_COMMANDS,
  COMBAT_COMMANDS,
  Position,
  type EntityId,
  type Simulation,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { goldPerLevel } from './economy';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';
/** Levels below the cap; there is nothing to earn at the cap itself. */
const CAP = 23;
const LEVELS = Array.from({ length: CAP - 1 }, (_, i) => i + 1);
/** M6.1.md §3: a daily contract gives this share of a level, three a day. */
const CONTRACT_SHARE = 0.045;

let content: ContentBundle;
let raid: Invasion;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  raid = content.events!.invasions.find(({ id }) => id === 'event.ashen_raid')!;
});

const payOf = (level: number, classId: string): EventRewardAmounts =>
  eventRewardFor(
    raid.reward,
    { level, classId },
    { xpToNext: content.balance.progression.xp_to_next, items: content.items },
  );

/** Shop price of the drawn item in expectation (base price when nobody sells it). */
function itemValue(pays: EventRewardAmounts): number {
  const weights = pays.items.reduce((sum, { weight }) => sum + weight, 0);
  return pays.items.reduce((sum, entry) => {
    const item = content.items[entry.item]!;
    const prices = Object.values(content.shops)
      .filter((shop) => shop.stock.some((ware) => ware.item === item.id))
      .map((shop) => buyUnitPrice(item, shop));
    const price = prices.length > 0 ? Math.min(...prices) : item.price;
    return sum + (raid.reward.item_chance * entry.weight * entry.qty * price) / weights;
  }, 0);
}

describe.each([WARDEN, MAGE])('what a raid pays to %s', (classId) => {
  it('XP is just under one daily contract at every level', () => {
    for (const level of LEVELS) {
      const share = payOf(level, classId).xp / content.balance.progression.xp_to_next[level - 1]!;
      const label = `level ${level}: ${(100 * share).toFixed(2)} %`;
      if (level >= 3) {
        expect(share, label).toBeGreaterThanOrEqual(0.035);
        expect(share, label).toBeLessThanOrEqual(CONTRACT_SHARE);
      }
      // The first two levels pass in minutes: never more than one small quest.
      expect(share, label).toBeLessThanOrEqual(0.3);
    }
    expect(content.balance.xp_curve.max_level).toBe(CAP);
    expect(payOf(CAP, classId)).toMatchObject({
      ...{ xp: 0, currency: payOf(CAP - 1, classId).currency },
    });
  });

  it('gold follows the income of the level and never falls', () => {
    for (const level of LEVELS) {
      const { currency } = payOf(level, classId);
      const share = currency / goldPerLevel(content, level);
      const label = `level ${level}: ${currency} gold, ${(100 * share).toFixed(1)} %`;
      if (level >= 3) {
        expect(share, label).toBeGreaterThanOrEqual(0.03);
        expect(share, label).toBeLessThanOrEqual(0.07);
      }
      expect(currency, label).toBeGreaterThanOrEqual(
        payOf(Math.max(1, level - 1), classId).currency,
      );
    }
  });

  it('everybody draws something usable, worth at most a fifth of the income from level 8', () => {
    for (const level of [...LEVELS, CAP]) {
      const pays = payOf(level, classId);
      expect(pays.items.length, `level ${level}`).toBeGreaterThan(0);
      for (const { item: id } of pays.items) {
        const item = content.items[id]!;
        expect(item.req_level, `${id} at level ${level}`).toBeLessThanOrEqual(level);
        if (item.classes) expect(item.classes, id).toContain(classId);
      }
      if (level < 8 || level === CAP) continue;
      const share = itemValue(pays) / goldPerLevel(content, level);
      expect(share, `level ${level}: ${(100 * share).toFixed(1)} %`).toBeLessThanOrEqual(0.2);
    }
  });

  it('the raids of a week stay below the contracts of a day', () => {
    const raids = content
      .events!.schedule.invasions.filter(({ event }) => event === raid.id)
      .reduce((sum, { days }) => sum + days.length, 0);
    expect(raids).toBe(2);
    for (const level of LEVELS.slice(2)) {
      const next = content.balance.progression.xp_to_next[level - 1]!;
      expect(raids * payOf(level, classId).xp).toBeLessThan(3 * CONTRACT_SHARE * next);
    }
  });
});

/** The steps of the dearest way through each chain, and how many ways there are. */
const CHAINS = [
  {
    // R2.3: the smoke lost, the store held, the Popelmistr caught.
    ...{ id: 'event.foreign_fire', ways: 5 },
    longest: [
      ['smoke', false],
      ['store', true],
      ['trail', true],
    ],
  },
  {
    // P5 (docs/milestones/T2.md §3.5): the lamps lit, the boat held until the sea lifts it.
    ...{ id: 'event.high_water', ways: 4 },
    longest: [
      ['lamps', true],
      ['stranded', true],
    ],
  },
] as const;
describe.each(CHAINS.flatMap((one) => [WARDEN, MAGE].map((classId) => ({ classId, ...one }))))(
  'what $id pays to $classId',
  ({ classId, id, longest: LONGEST, ways: WAYS }) => {
    const chain = () => chainOf(content.events, id)!;
    /** Levels the chain is for, below the cap. */
    const levels = () => LEVELS.filter((level) => level >= chain().min_level);
    const stepPay = (step: string, level: number, isWon: boolean) => {
      const { reward } = chain().steps[step]!;
      const rules = { xpToNext: content.balance.progression.xp_to_next, items: content.items };
      const { xp, currency, items } = eventRewardFor(reward, { level, classId }, rules);
      const part = isWon ? 1 : chain().failure_share;
      const weights = items.reduce((sum, { weight }) => sum + weight, 0);
      const draughts = items.reduce((sum, entry) => {
        const { price } = content.items[entry.item]!;
        return sum + (reward.item_chance * entry.weight * entry.qty * price) / weights;
      }, 0);
      return { xp: part * xp, gold: part * currency, draughts: part * draughts };
    };
    const wholeWay = (level: number) =>
      LONGEST.map(([step, isWon]) => stepPay(step, level, isWon)).reduce((sum, pay) => ({
        xp: sum.xp + pay.xp,
        gold: sum.gold + pay.gold,
        draughts: sum.draughts + pay.draughts,
      }));

    it('no way through it is longer than the one measured here', () => {
      const { steps, start } = chain();
      const ways = (from: string): string[] =>
        (['on_success', 'on_failure'] as const).flatMap((end) => {
          const own = `${from} ${end === 'on_success' ? 'won' : 'lost'}`;
          const next = steps[from]![end].step;
          return next === undefined ? [own] : ways(next).map((rest) => `${own}, ${rest}`);
        });
      const all = ways(start);
      expect(all).toHaveLength(WAYS);
      expect(all).toContain(
        LONGEST.map(([step, isWon]) => `${step} ${isWon ? 'won' : 'lost'}`).join(', '),
      );
      expect(Math.max(...all.map((way) => way.split(',').length))).toBe(LONGEST.length);
    });

    it('a whole chain: at most 8 % of a level and 7 % of its gold, but worth more than one contract', () => {
      for (const level of levels()) {
        const { xp, gold, draughts } = wholeWay(level);
        const share = xp / content.balance.progression.xp_to_next[level - 1]!;
        const income = goldPerLevel(content, level);
        const label = `level ${level}: ${(100 * share).toFixed(2)} % XP, ${((100 * gold) / income).toFixed(2)} % gold, draughts ${((100 * draughts) / income).toFixed(2)} %`;
        expect(share, label).toBeLessThanOrEqual(0.08);
        expect(share, label).toBeGreaterThanOrEqual(CONTRACT_SHARE);
        expect(gold / income, label).toBeLessThanOrEqual(0.07);
        expect(gold / income, label).toBeGreaterThanOrEqual(0.03);
        // The draughts are what the fights cost, not an income.
        expect(draughts / income, label).toBeLessThanOrEqual(0.1);
      }
    });

    it('every step pays the same and a lost one 40 % of it', () => {
      expect(chain().failure_share).toBe(0.4);
      for (const level of levels()) {
        const pays = Object.keys(chain().steps).map((step) => stepPay(step, level, true));
        for (const pay of pays) expect(pay).toEqual(pays[0]);
      }
      expect(stepPay(chain().start, CAP, true)).toMatchObject({ xp: 0 });
    });
  },
);

describe('what the lamps of Dvorek pay to whoever only lights them', () => {
  it('as much as one step of the chain of the shoals at every level, once a tide', () => {
    const [group] = content.zones[raid.zone]!.lamps!;
    const { xp_to_next: xpToNext } = content.balance.progression;
    const { lamps } = chainOf(content.events, 'event.high_water')!.steps;
    for (const level of [...LEVELS, CAP]) {
      const { xp, sp } = lampThanksFor(group!.thanks!, level, xpToNext);
      const step = eventRewardFor(
        lamps!.reward,
        { level, classId: MAGE },
        { xpToNext, items: content.items },
      );
      expect({ xp, sp }, `level ${level}`).toEqual({ xp: step.xp, sp: step.sp });
    }
    // The creature they quiet comes with a phase of the tide, so it is beaten once in each.
    const homes = content.zones[raid.zone]!.spawns.filter(({ mob }) => mob === group!.quiets.mob);
    expect(homes.map(({ count, phase }) => [count, phase])).toEqual([
      [1, { from: 'flood', to: 'ebb' }],
    ]);
  });
});

describe('who is rewarded', () => {
  interface Fighter {
    id: string;
    classId: string;
    level: number;
  }
  const spawn = (sim: Simulation, { id, classId, level }: Fighter, x: number, z: number) => {
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: id,
        name: id,
        classId,
        zoneId: raid.zone,
        position: { x, z, heading: 0 },
        progress: { level, xp: 0, sp: 0 },
      },
    });
  };

  it('beginners with two blows and a healer who only helps, beside ten strong wardens', () => {
    const sim = createTestSimulation({ modules: GAME_MODULES, content, seed: 42 });
    autoCommitInventory(sim);
    const strong = Array.from({ length: 10 }, (_, i) => ({
      id: `strong-${i}`,
      classId: WARDEN,
      level: 15,
    }));
    const small = [0, 1].map((i) => ({ id: `small-${i}`, classId: WARDEN, level: 2 }));
    const healer = { id: 'healer', classId: MAGE, level: 15 };
    const watcher = { id: 'watcher', classId: WARDEN, level: 15 };
    const { x, z } = raid.spawn.center;
    strong.forEach((who, i) => spawn(sim, who, x + (i % 5) - 2, z + (i < 5 ? 3 : -3)));
    small.forEach((who, i) => spawn(sim, who, x + i, z));
    spawn(sim, healer, x, z + 5);
    spawn(sim, watcher, x - 6, z);
    sim.step();
    const entity = (who: Fighter): EntityId => findPlayerEntity(sim.world, who.id)!;
    sim.enqueue({ type: EVENTS_COMMANDS.start, actor: null, payload: { eventId: raid.id } });
    while (eventRunOf(sim.world)?.phase !== 'running') sim.step();

    /** Resolved blows (also a miss) of each beginner: two that hit, then it stands by. */
    const blows = new Map<EntityId, number>();
    const rewards: Record<string, { xp: number; currency: number }> = {};
    const nearest = (from: EntityId): EntityId | undefined => {
      const at = sim.world.require(from, Position);
      return sim.world
        .query(EventMob, Position)
        .filter((mob) => !sim.world.has(mob, Dead))
        .map((mob) => ({ mob, p: sim.world.require(mob, Position) }))
        .sort(
          (a, b) => Math.hypot(a.p.x - at.x, a.p.z - at.z) - Math.hypot(b.p.x - at.x, b.p.z - at.z),
        )
        .at(0)?.mob;
    };
    let helped = 0;
    for (let tick = 0; tick < 6000 && eventRunOf(sim.world)?.phase === 'running'; tick++) {
      if (tick % 5 === 0) {
        for (const who of small) {
          const e = entity(who);
          const mob = nearest(e);
          if (sim.world.has(e, Dead) || mob === undefined) continue;
          sim.enqueue(
            (blows.get(e) ?? 0) < 2
              ? { type: COMBAT_COMMANDS.attack, actor: e, payload: { entityId: mob } }
              : { type: COMBAT_COMMANDS.target, actor: e, payload: { entityId: null } },
          );
        }
        // The strong ones wait for the two blows of the beginners, else nothing is left to hit.
        if ([...blows.values()].filter((n) => n >= 2).length === 2) {
          for (const who of strong) {
            const e = entity(who);
            const mob = nearest(e);
            if (mob === undefined) continue;
            sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: e, payload: { entityId: mob } });
          }
          const patient = strong[helped++ % strong.length]!;
          for (const skillId of ['skill.ward_rune', 'skill.mending_rune']) {
            sim.enqueue({
              type: SKILLS_COMMANDS.use,
              actor: entity(healer),
              payload: { skillId, targetId: entity(patient) },
            });
          }
        }
      }
      for (const event of sim.step().events) {
        if (event.type === 'combat.attack_resolved' && !event.payload.miss) {
          const { src } = event.payload;
          if (small.some((who) => entity(who) === src)) blows.set(src, (blows.get(src) ?? 0) + 1);
        }
        if (event.type === 'events.rewards_planned') {
          for (const { characterId, xp, currency } of event.payload.rewards) {
            rewards[characterId] = { xp, currency };
          }
        }
      }
    }
    const points = Object.fromEntries(
      contributionsOf(sim.world).map((c) => [c.characterId, c.points]),
    );
    expect(eventRunOf(sim.world)?.outcome).toBe('success');
    const text = JSON.stringify(points);
    for (const who of [...small, healer]) expect(rewards, text).toHaveProperty(who.id);
    expect(rewards, text).not.toHaveProperty(watcher.id);
    expect(rewards['small-0']).toEqual({
      xp: payOf(2, WARDEN).xp,
      currency: payOf(2, WARDEN).currency,
    });
  });
});
