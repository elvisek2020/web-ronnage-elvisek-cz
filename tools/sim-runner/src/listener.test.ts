/**
 * PV1 (ADR 0103, docs/milestones/HN-PV1.md §7, §10): is the stone stag a good fight at every level he may be woken at? Real content, GAME_MODULES and hands on
 * the top of Hláska, three draughts. Two things decide and both have to be done: leave his marks, and take the hands off when the music stops. A mage plays it
 * twice: with nothing but healing in the bag, and with tonics of mana, which are worth much more to her (§10): the bands hold for both. When a cell leaves its band,
 * a number of the content moves, never the band.
 *
 * The gate is a hundred fights in every cell at every level. The suite looks at every level once, at the rest where the gear and the draughts change, and stops as
 * soon as a band is out of doubt. After a change of his numbers set `WHOLE_GATE` once, an hour on one core, and write the table of §10 anew.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type LateHand,
  lateHand,
  LISTENER,
  type ListenerFight,
  listenerFights,
  listenerLine,
  listenerNumbers,
  type ListenerOptions,
} from './listener';

const WHOLE_GATE: boolean = false;
const FIGHTS = 100;
const FIRST_LOOK = 20;
const NEXT_LOOK = 10;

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

const wonOf = (all: readonly ListenerFight[]) =>
  all.filter(({ result }) => result === 'won').length;

/** Whether more fights would hardly change the answer: the truth lies in the band in 19 of 20 cases (Wilson). */
function isSettled(all: readonly ListenerFight[], { atLeast, atMost }: Band): boolean {
  const n = all.length;
  const p = wonOf(all) / n;
  const z = 1.96;
  const middle = p + z ** 2 / (2 * n);
  const width = z * Math.sqrt((p * (1 - p)) / n + z ** 2 / (4 * n ** 2));
  const whole = 1 + z ** 2 / n;
  const isEnough = atLeast === 0 || (middle - width) / whole >= atLeast;
  return isEnough && (atMost === 1 || (middle + width) / whole <= atMost);
}

const seedsFrom = (first: number, count: number) =>
  Array.from({ length: count }, (_, i) => first + i);

function cell(who: ListenerOptions, band: Band): ListenerFight[] {
  if (WHOLE_GATE) return listenerFights(content, who, seedsFrom(1, FIGHTS));
  const all = listenerFights(content, who, seedsFrom(1, FIRST_LOOK));
  while (all.length < FIGHTS && !isSettled(all, band)) {
    all.push(...listenerFights(content, who, seedsFrom(all.length + 1, NEXT_LOOK)));
  }
  return all;
}

interface Hands extends Band {
  name: string;
  leaves: number;
  keeps: number;
  /** At every level in every run; its length is measured, too: 60 to 200 s. */
  isFirst?: true;
}
/** Podvěží §11. */
const HANDS: Hands[] = [
  { name: 'reads 80 %', leaves: 0.8, keeps: 0.8, atLeast: 0.8, atMost: 1, isFirst: true },
  { name: 'reads 65 %', leaves: 0.65, keeps: 0.65, atLeast: 0, atMost: 0.9 },
  { name: 'reads 40 %', leaves: 0.4, keeps: 0.4, atLeast: 0, atMost: 0.2 },
  { name: 'never quiet', leaves: 0.8, keeps: 0, atLeast: 0, atMost: 0.2 },
  { name: 'quiet, but leaves no mark', leaves: 0, keeps: 1, atLeast: 0, atMost: 0.25 },
  { name: 'quiet half the time', leaves: 0.8, keeps: 0.5, atLeast: 0.3, atMost: 1 },
];
const LEVELS = seedsFrom(8, 16);
/** The first level, the last one in old gear, the first one with the grand draughts, the first one in the set of the keeper. */
const EDGES = [8, 13, 14, 20];
const CLASSES = ['class.warden', 'class.rune_mage'] as const;
const WHO = [
  { who: 'a warden', classId: 'class.warden', mana: false },
  { who: 'a mage who only heals', classId: 'class.rune_mage', mana: false },
  { who: 'a mage who drinks mana', classId: 'class.rune_mage', mana: true },
] as const;

describe.each(WHO.flatMap((who) => LEVELS.map((level) => ({ ...who, level }))))(
  'the stone stag against $who of level $level',
  ({ classId, mana, level }) => {
    const hands = HANDS.filter(({ isFirst }) => isFirst || WHOLE_GATE || EDGES.includes(level));
    it.each(hands)('$name: wins $atLeast to $atMost', ({ leaves, keeps, isFirst, ...band }) => {
      const draughts = mana ? 20 : 3;
      const all = cell({ classId, mana, level, leaves, keeps, draughts }, band);
      const numbers = listenerNumbers(all);
      const line = listenerLine(numbers);
      expect(numbers.won, line).toBeGreaterThanOrEqual(band.atLeast);
      expect(numbers.won, line).toBeLessThanOrEqual(band.atMost);
      expect(Math.max(...all.map(({ swallowed }) => swallowed)), line).toBeLessThanOrEqual(3);
      if (!isFirst) return;
      expect(numbers.seconds, line).toBeGreaterThan(60);
      expect(numbers.seconds, line).toBeLessThan(200);
    });
  },
);

/** R3: with all three buttons of „Zůstaň“ and tonics a mage once won 85 of 100 fights without leaving one mark. */
it.each([14, 20, 23])(
  'a mage of level %i with every button of an answer has to leave his marks, too',
  (level) => {
    const band = { atLeast: 0, atMost: 0.25 };
    const who = { classId: 'class.rune_mage', leaves: 0, keeps: 1, draughts: 20 } as const;
    const answer = { answer: 'stay', rank: 3 } as const;
    const numbers = listenerNumbers(cell({ ...who, level, mana: true, answer }, band));
    expect(numbers.won, listenerLine(numbers)).toBeLessThanOrEqual(band.atMost);
  },
);

describe.each(CLASSES)('%s', (classId) => {
  const SEEDS = seedsFrom(1, 15);

  it.each([8, 23])(
    'level %i: whoever does everything right is never hit and never loud, and he sees all three phases',
    (level) => {
      const all = listenerFights(content, { classId, level, leaves: 1, keeps: 1 }, SEEDS);
      for (const { marked, noises, phase, result, shut, silences } of all) {
        expect({ marked, noises, phase, result, shut }).toEqual({
          ...{ marked: 0, noises: [], phase: 3, result: 'won', shut: 0 },
        });
        expect(silences).toBeGreaterThan(1);
      }
    },
  );

  it('has to do without a friend who heals and shields: nothing of it reaches him', () => {
    const options = { classId, level: 14, leaves: 0, keeps: 1, friend: true } as const;
    for (const { helped, result } of listenerFights(content, options, SEEDS.slice(0, 5))) {
      expect(result).not.toBe('won');
      expect(helped.tried).toBeGreaterThan(50);
      expect(helped.reached).toBe(0);
    }
  });

  it('a fourth draught never goes down: twenty in the bag are as good as three', () => {
    const of = (draughts: number, leaves: number, keeps: number) =>
      listenerFights(content, { classId, level: 14, leaves, keeps, draughts }, SEEDS);
    const view = ({ hpLeft, result, seconds, swallowed }: ListenerFight) => ({
      ...{ hpLeft, result, seconds, swallowed },
    });
    for (const [leaves, keeps] of [
      [0.8, 0],
      [0, 1],
      [0.4, 0.4],
    ] as const) {
      const many = of(20, leaves, keeps);
      expect(many.map(view)).toEqual(of(3, leaves, keeps).map(view));
      // He tried, or this would say nothing.
      expect(many.some(({ drunk, swallowed }) => drunk > 3 && swallowed === 3)).toBe(true);
    }
  });

  describe('the silence with a slow connection', () => {
    const skillId = classId === 'class.warden' ? 'skill.heavy_blow' : 'skill.spark_rune';
    const heard = (late: Omit<LateHand, 'skillId'>): ListenerFight[] => {
      const hand = lateHand({ ...late, skillId });
      return listenerFights(
        content,
        { classId, level: 14, leaves: 1, keeps: 0, hand },
        seedsFrom(1, 6),
      );
    };
    const noisesOf = (all: readonly ListenerFight[]) => all.flatMap(({ noises }) => noises);

    it.each(['stick', 'tap', 'skill'] as const)(
      'nobody is loud who let go before it began to listen on his screen, up to 300 ms: %s',
      (noise) => {
        for (const roundTripMs of [0, 100, 200, 300]) {
          const all = heard({ noise, roundTripMs });
          expect(noisesOf(all), `${roundTripMs} ms`).toEqual([]);
          expect(all.every(({ silences }) => silences > 0)).toBe(true);
        }
      },
    );

    it.each(['stick', 'tap', 'skill'] as const)(
      'and whoever goes on is, and hears by what: %s',
      (noise) => {
        const all = heard({ noise, roundTripMs: 300, lateMs: 300 });
        expect(new Set(noisesOf(all))).toEqual(new Set([noise]));
      },
    );
  });
});

it('he is the fight of his design: asleep, three draughts, a row for every level he may be woken at', () => {
  const { asleep, draughts, levels } = content.encounters![LISTENER]!;
  expect({ asleep, draughts }).toEqual({ asleep: true, draughts: 3 });
  expect(levels!.map(({ level }) => level)).toEqual(LEVELS);
});

it('nobody falls from full health by a mark and a wave in a row', () => {
  const share = (id: string) => {
    const [effect] = content.skills[id]!.effects;
    return effect?.kind === 'damage' ? (effect.hp_share ?? 1) : 1;
  };
  const marks = ['skill.stag_stomp', 'skill.stag_antlers', 'skill.stag_echo'].map(share);
  expect(Math.max(...marks) + share('skill.stag_wave')).toBeLessThan(0.75);
});
