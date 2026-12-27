/**
 * M6.4 (docs/milestones/M6.4.md §8.1, §13): every creature of Slaniska and Vraní útesy against both classes at its level, at
 * every place where it lives, and the boss of the cape against one, two and three. The numbers of the ladder are checked by
 * ./tempo.test, the general rules of a fight by ./hunt.test.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Mob } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GearTier } from './economy';
import { MAGE, partyFight, placesOf, WARDEN, type PartyFight, type PartyResult } from './party';

const ZONE_ID = 'zone.greenhollow';
const BOSS = 'mob.storm_aurochs';
const FIRST_COAST_Z = 1024;
/** From here on it is the shoals, ./shoal-creatures.test. */
const SHOALS_Z = 1536;
/** x of the meadows of Kotvín, which have their fights in ./hunt.test. */
const MEADOWS = { from: 326, to: 750 };
const RUNS = 20;

let content: ContentBundle;
/** Ordinary creatures and rare guests of the two regions. */
let ordinary: Mob[];
let rare: Mob[];

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  const ids = new Set(
    content.zones[ZONE_ID]!.spawns.flatMap((spawn) =>
      spawn.rare ? [spawn.mob, spawn.rare.mob] : [spawn.mob],
    ).filter((id) =>
      placesOf(content, ZONE_ID, id).some(
        ({ x, z }) => z >= FIRST_COAST_Z && z < SHOALS_Z && (x <= MEADOWS.from || x >= MEADOWS.to),
      ),
    ),
  );
  const mobs = [...ids].map((id) => content.mobs[id]!);
  ordinary = mobs.filter(({ rank }) => rank === 'normal');
  rare = mobs.filter(({ rank, id }) => rank === 'rare' && id !== BOSS);
});

const fights = (options: Omit<PartyFight, 'content' | 'zoneId' | 'seed'>): PartyResult[] =>
  Array.from({ length: RUNS }, (_, i) =>
    partyFight({
      place: i % placesOf(content, ZONE_ID, options.mob.id).length,
      ...options,
      content,
      zoneId: ZONE_ID,
      seed: i + 1,
    }),
  );
const wins = (results: PartyResult[]) => results.filter(({ won }) => won).length;
const mean = (results: PartyResult[], of: (r: PartyResult) => number) =>
  results.reduce((sum, r) => sum + of(r), 0) / results.length;
const line = (name: string, results: PartyResult[]) =>
  `${name}: ${wins(results)} of ${RUNS}, ${mean(results, (r) => r.seconds).toFixed(0)} s, ${(
    100 * mean(results, (r) => r.hpLeft)
  ).toFixed(0)} % health left`;

describe('the creatures of the two regions (M6.4)', () => {
  it('are eleven kinds of their own, two of the ash country and two rare guests', () => {
    expect(ordinary.map(({ id }) => id.slice(4)).sort()).toEqual([
      'ash_crawler',
      'basalt_shell',
      'brine_boar',
      'brine_crab',
      'brine_frog',
      'cinder_beetle',
      'cliff_ibex',
      'cliff_vole',
      'gale_wolf',
      'salt_viper',
      'storm_stag',
      'tide_hornet',
      'wreck_weaver',
    ]);
    expect(rare.map(({ id }) => id.slice(4)).sort()).toEqual(['brine_matriarch', 'wreck_lady']);
  });

  it.each([WARDEN, MAGE])(
    '%s of their level wins alone, in the gear of the shop and without a draught',
    (classId) => {
      const broken: string[] = [];
      for (const mob of ordinary) {
        const { level } = mob;
        const results = fights({ mob, party: [classId], level, gear: 'highland', draughts: 0 });
        const took = mean(results, (r) => r.seconds);
        // Won, neither in two blows nor in an endless one, and with health for the next.
        if (wins(results) < RUNS || took < 4 || took > 45 || mean(results, (r) => r.hpLeft) < 0.5)
          broken.push(line(`${mob.id} ${level}`, results));
      }
      expect(broken).toEqual([]);
    },
    180_000,
  );

  it.each([WARDEN, MAGE])(
    '%s of their level beats the rare guests alone, but it takes its time',
    (classId) => {
      for (const mob of rare) {
        const results = fights({ mob, party: [classId], level: mob.level, gear: 'highland' });
        expect(wins(results), line(mob.id, results)).toBeGreaterThanOrEqual(RUNS * 0.8);
        expect(mean(results, (r) => r.seconds)).toBeGreaterThan(15);
      }
    },
    180_000,
  );
});

describe('Bouřný tur of quest.storm_on_cliffs', () => {
  const against = (party: string[], level: number, gear: GearTier['name'], draughts: number) =>
    // R2.1: they leave four of five of his charges.
    fights({ mob: content.mobs[BOSS]!, party, level, gear, draughts, dodge: 0.8 });

  it('nobody beats him alone, not even at the top level, in the best gear and with three draughts', () => {
    for (const classId of [WARDEN, MAGE]) {
      const results = against([classId], 20, 'beacon', 3);
      expect(wins(results), line(classId, results)).toBeLessThanOrEqual(RUNS * 0.1);
    }
  });

  it('any three of the level of the quest beat him in the gear of the shop', () => {
    const quest = content.quests!.quests.find(({ id }) => id === 'quest.storm_on_cliffs')!;
    expect(quest).toMatchObject({ group: true, min_level: 19 });
    for (const party of [
      [WARDEN, WARDEN, WARDEN],
      [WARDEN, WARDEN, MAGE],
      [WARDEN, MAGE, MAGE],
      [MAGE, MAGE, MAGE],
    ]) {
      const results = against(party, quest.min_level, 'highland', 2);
      expect(wins(results), line(party.join(' '), results)).toBeGreaterThanOrEqual(RUNS * 0.9);
      expect(mean(results, (r) => r.seconds)).toBeGreaterThan(30);
    }
  });

  it('two at the top level can do it as well', () => {
    const results = against([WARDEN, MAGE], 20, 'beacon', 2);
    expect(wins(results), line('two', results)).toBeGreaterThanOrEqual(RUNS / 2);
  });
});
