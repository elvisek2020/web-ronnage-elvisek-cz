/**
 * HN (docs/milestones/HN-PV1.md §7, §9): is Nikdo a good fight at every level that may call him? Real content, GAME_MODULES and hands on the top of Hláska, the
 * best gear of the shops, three grand draughts. Two things are asked for and both have to be done: leave his marks, and lead him under the lamp and pull. A mage
 * plays it twice, with healing in the bag and with tonics of mana, which are worth more to her: the bands hold for both.
 * When a cell leaves its band, a number of the content moves, never the band.
 *
 * A hundred fights are a cell. The suite stops as soon as the band is out of doubt (`isSettled`), mostly after twenty: all of them take half an hour.
 * After a change of his numbers set `FIRST_LOOK` to `FIGHTS` once and write the table anew (HN-PV1.md §9).
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { encounterSkillsOf, type ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  NOBODY,
  type NobodyFight,
  nobodyFights,
  nobodyLine,
  nobodyNumbers,
  type NobodyOptions,
} from './nobody';

const FIGHTS = 100;
const FIRST_LOOK = 20;
const NEXT_LOOK = 10;
/** So much health of his is left (0 to 1) when nobody would call it close. */
const FAR_FROM_WON = 0.15;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

interface Band {
  atLeast: number;
  atMost: number;
}

/** Between which shares the truth lies in 19 of 20 cases (Wilson), after `won` of `n` fights. */
function likely(won: number, n: number): [low: number, high: number] {
  const z = 1.96;
  const p = won / n;
  const middle = p + z ** 2 / (2 * n);
  const width = z * Math.sqrt((p * (1 - p)) / n + z ** 2 / (4 * n ** 2));
  return [(middle - width) / (1 + z ** 2 / n), (middle + width) / (1 + z ** 2 / n)];
}

/** Whether more fights would hardly change the answer. Of a band of 0 % one victory is the answer, or that in no fight he was anywhere near it. */
function isSettled(all: readonly NobodyFight[], { atLeast, atMost }: Band): boolean {
  const won = all.filter(({ result }) => result === 'won').length;
  if (atMost === 0) return won > 0 || all.every(({ guardianLeft }) => guardianLeft > FAR_FROM_WON);
  const [low, high] = likely(won, all.length);
  return (atLeast === 0 || low >= atLeast) && (atMost === 1 || high <= atMost);
}

function cell(who: Omit<NobodyOptions, 'draughts' | 'wear'>, band: Band) {
  const all: NobodyFight[] = [];
  while (all.length < FIGHTS) {
    const more = all.length === 0 ? FIRST_LOOK : NEXT_LOOK;
    const seeds = Array.from({ length: more }, (_, i) => all.length + i + 1);
    all.push(...nobodyFights(content, who, seeds));
    if (isSettled(all, band)) break;
  }
  const numbers = nobodyNumbers(all);
  return { ...numbers, line: nobodyLine(numbers) };
}

/** Castle §14.8. `isLong` = its length is measured, too: 60 to 200 s. Whoever never looks at the ring pays with time, that is what the ring is for. */
const HANDS = [
  { name: 'plays 80 %', leaves: 0.8, pulls: 0.8, atLeast: 0.75, atMost: 1, isLong: true },
  { name: 'plays 65 %', leaves: 0.65, pulls: 0.65, atLeast: 0.25, atMost: 0.9, isLong: true },
  { name: 'plays 40 %', leaves: 0.4, pulls: 0.4, atLeast: 0, atMost: 0.25, isLong: true },
  {
    ...{ name: 'the clumsy hand: straight to the rope, no look at the ring', isBlind: true },
    ...{ leaves: 0.8, pulls: 0.8, atLeast: 0.55, atMost: 1 },
  },
  { name: 'never a rope', leaves: 0.8, pulls: 0, atLeast: 0, atMost: 0 },
  { name: 'leaves no mark', leaves: 0, pulls: 1, atLeast: 0, atMost: 0.25 },
];
const LEVELS = [16, 17, 18, 19, 20, 21, 22, 23];
const CLASSES = ['class.warden', 'class.rune_mage'] as const;

const WHO = [
  { who: 'a warden', classId: 'class.warden', mana: false },
  { who: 'a mage who only heals', classId: 'class.rune_mage', mana: false },
  { who: 'a mage who drinks mana', classId: 'class.rune_mage', mana: true },
] as const;

describe.each(WHO.flatMap((who) => LEVELS.map((level) => ({ ...who, level }))))(
  'Nikdo against $who of level $level',
  ({ classId, level, mana }) => {
    it.each(HANDS)('$name: wins $atLeast to $atMost', ({ name: _, isLong, ...hands }) => {
      const { atLeast, atMost, ...how } = hands;
      const { won, seconds, line } = cell({ classId, level, mana, ...how }, { atLeast, atMost });
      expect(won, line).toBeGreaterThanOrEqual(atLeast);
      expect(won, line).toBeLessThanOrEqual(atMost);
      if (!isLong) return;
      expect(seconds, line).toBeGreaterThan(60);
      expect(seconds, line).toBeLessThan(200);
    });
  },
);

it.each([20, 23])(
  'a mage of level %i with every button of an answer has to leave his marks, too',
  (level) => {
    const band = { atLeast: 0, atMost: 0.25 };
    const who = { classId: 'class.rune_mage', leaves: 0, pulls: 0.8, mana: true } as const;
    const { won, line } = cell({ ...who, level, answer: { answer: 'stay', rank: 3 } }, band);
    expect(won, line).toBeLessThanOrEqual(band.atMost);
  },
);

describe.each(CLASSES)('%s', (classId) => {
  const SEEDS = Array.from({ length: 15 }, (_, i) => i + 1);

  it('nothing hits whoever leaves every mark, halberds too, and he sees all three phases', () => {
    for (const fight of nobodyFights(content, { classId, level: 20, leaves: 1, pulls: 1 }, SEEDS)) {
      const { halberds, marked, phase, result, told } = fight;
      expect({ marked, phase, result }).toEqual({ marked: 0, phase: 3, result: 'won' });
      expect(halberds).toBeGreaterThan(0);
      // The rope never slips from his hands, and one lamp is never enough.
      expect(told.slipped).toBeUndefined();
      expect(told.hit).toBeGreaterThan(1);
    }
  });

  it('has to do without a friend who heals and shields: nothing of it reaches him', () => {
    const options = { classId, level: 20, leaves: 0.8, pulls: 0, friend: true } as const;
    for (const { helped, result } of nobodyFights(content, options, SEEDS.slice(0, 5))) {
      expect(result).not.toBe('won');
      expect(helped.tried).toBeGreaterThan(100);
      expect(helped.reached).toBe(0);
    }
  });

  it('whoever only runs to the rope misses more often, and a mage pays for it with time', () => {
    const of = (isBlind: boolean) =>
      nobodyNumbers(
        nobodyFights(content, { classId, level: 20, leaves: 1, pulls: 1, isBlind }, SEEDS),
      );
    const [leads, runs] = [of(false), of(true)];
    expect(runs.hit / runs.pulled).toBeLessThan(leads.hit / leads.pulled);
    // A warden has him at his heels anyway, he comes through the ring with him.
    if (classId === 'class.rune_mage') expect(runs.seconds).toBeGreaterThan(1.2 * leads.seconds);
  });

  it('nine draughts in the bag are as good as three', () => {
    const of = (draughts: number, leaves: number, pulls: number) =>
      nobodyFights(content, { classId, level: 20, leaves, pulls, draughts }, SEEDS).map(
        ({ hpLeft, result, seconds }) => ({ hpLeft, result, seconds }),
      );
    expect(of(9, 0.8, 0)).toEqual(of(3, 0.8, 0));
    expect(of(9, 0, 1)).toEqual(of(3, 0, 1));
  });
});

it('nobody falls from full health by two marks in a row', () => {
  const { drops, asleep } = content.encounters![NOBODY]!;
  expect(asleep).toBe(true);
  const [first, second] = encounterSkillsOf(content.encounters![NOBODY]!)
    .filter((id) => id !== drops!.skill)
    .flatMap((id) => content.skills[id]!.effects)
    .flatMap((effect) => (effect.kind === 'damage' ? [effect.hp_share ?? 1] : []))
    .sort((a, b) => b - a);
  expect(first! + second!).toBeLessThan(0.8);
});
