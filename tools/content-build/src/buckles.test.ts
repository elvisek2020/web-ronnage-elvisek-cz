/** V3 (ADR 0097): the numbers of the seven buckles are the table of the design (_docs, §7; docs/milestones/V3.md), and what `checkBuckles` refuses. */
import { resolve } from 'node:path';
import {
  BUCKLE_MAX_STEPS,
  EQUIP_SLOTS,
  npcGuideOf,
  type BuckleRules,
  type ContentBundle,
  type ItemStats,
} from '@ronnage/content-schema';
import { BUCKLE_WIRE_LIMITS } from '@ronnage/protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkBuckles, type BucklesInput } from './buckles';
import { checkContent } from './index';

let bundle: ContentBundle;
let rules: BuckleRules;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  bundle = result.bundle;
  rules = bundle.balance.buckles!;
});

/** What all seven add together, step after step. */
const TABLE: Record<string, readonly ItemStats[]> = {
  'class.warden': [
    { patk: 3, pdef: 4, mdef: 2, max_hp: 14 },
    { patk: 6, pdef: 8, mdef: 4, max_hp: 28 },
    { patk: 10, pdef: 13, mdef: 7, max_hp: 46 },
  ],
  'class.rune_mage': [
    { matk: 4, pdef: 2, mdef: 3, max_hp: 8, max_mp: 10 },
    { matk: 8, pdef: 4, mdef: 6, max_hp: 16, max_mp: 20 },
    { matk: 13, pdef: 7, mdef: 10, max_hp: 26, max_mp: 34 },
  ],
};

describe('content/balance.yaml, buckles', () => {
  it('sleeps: no smith in the guide of the client, so no tab', () => {
    expect(rules).toMatchObject({ enabled: false, min_level: 20, grain: 'item.glowing_grain' });
    expect(bundle.npcs['npc.smith_radim']?.buckles).toBe(true);
    const people = Object.values(npcGuideOf(bundle).zones).flat();
    expect(people.filter(({ buckles }) => buckles)).toEqual([]);
    const awake = {
      ...bundle,
      balance: { ...bundle.balance, buckles: { ...rules, enabled: true } },
    };
    const smiths = Object.values(npcGuideOf(awake).zones).flat();
    expect(smiths.filter(({ buckles }) => buckles).map(({ id }) => id)).toEqual([
      'npc.smith_radim',
    ]);
  });

  it.each(Object.entries(TABLE))('%s: the sums over the seven places', (classId, table) => {
    const places = Object.entries(rules.bonus).find(([id]) => id === classId)![1];
    const sum: Record<string, number> = {};
    const sums = table.map((_, i) => {
      for (const slot of EQUIP_SLOTS) {
        const added = Object.entries(places[slot][i]!);
        // Nobody pays for nothing: every step of every place gives at least one point.
        expect(
          added.reduce((all, [, n]) => all + n, 0),
          `${slot} ${i + 1}`,
        ).toBeGreaterThan(0);
        for (const [stat, n] of added) sum[stat] = (sum[stat] ?? 0) + n;
      }
      return { ...sum };
    });
    expect(sums).toEqual(table);
  });

  it('has room for more steps on the wire and in the database', () => {
    expect(BUCKLE_WIRE_LIMITS.maxSteps).toBe(BUCKLE_MAX_STEPS);
    expect(rules.steps.length).toBeLessThanOrEqual(BUCKLE_MAX_STEPS);
  });
});

describe('checkBuckles', () => {
  const loaded = <T extends { id: string }>(items: Readonly<Record<string, T>>) =>
    new Map(
      Object.values(items).map((value) => [
        value.id,
        { value, source: { file: `${value.id}.yaml`, lineOf: () => 1 } },
      ]),
    );
  const input = (buckles: BuckleRules | undefined, over: object = {}): BucklesInput =>
    ({
      balance: {
        value: { ...bundle.balance, buckles },
        source: { file: 'balance.yaml', lineOf: () => 1 },
      },
      items: loaded(bundle.items),
      classes: loaded(bundle.classes),
      npcs: loaded(bundle.npcs),
      dropTables: loaded(bundle.drop_tables),
      shops: loaded(bundle.shops),
      quests: bundle.quests,
      invalidIds: new Set(),
      ...over,
    }) as unknown as BucklesInput;
  const messages = (...args: Parameters<typeof input>) =>
    checkBuckles(input(...args)).map(({ message }) => message);

  it('is content with the sleeping ones, and wants somebody and something to wake them', () => {
    expect(messages(rules)).toEqual([]);
    expect(messages({ ...rules, enabled: true })).toEqual([
      'no quest, drop or shop gives item.glowing_grain',
    ]);
    // Pearls are given by the board of Háta.
    const awake = { ...rules, enabled: true, grain: 'item.sea_pearl' as const };
    expect(messages(awake)).toEqual([]);
    expect(messages(awake, { npcs: new Map() })).toEqual([
      'nobody tempers buckles (`buckles: true` of an NPC)',
    ]);
  });

  it('names a grain that is none and a class without buckles', () => {
    expect(messages({ ...rules, grain: 'item.nothing' })).toEqual([
      'unknown items reference "item.nothing"',
    ]);
    expect(messages({ ...rules, grain: 'item.beacon_helm' })).toEqual([
      'item.beacon_helm does not stack',
    ]);
    const { 'class.warden': warden } = rules.bonus as Record<string, BuckleRules['bonus'][never]>;
    expect(messages({ ...rules, bonus: { 'class.warden': warden! } })).toEqual([
      'class.rune_mage has no buckles',
    ]);
    expect(messages(undefined)).toEqual(['balance.yaml has no part "buckles"']);
  });
});
