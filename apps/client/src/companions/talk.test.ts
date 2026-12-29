import type { CompanionLine } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  CompanionTalk,
  isHour,
  OCCASION_MS,
  SOON_MS,
  WORTHY_MS,
  type CompanionTalkOptions,
  type TalkAround,
  type TalkFriend,
} from './talk';

const RULES = {
  ...{ gap_s: 90, late_after_s: 3600, late_gap_s: 165 },
  ...{ evening_s: 14_400, pebble_again_s: 1200, remember_days: 14 },
};
/** A time of the clock on the wall. */
const START = 1_790_000_000_000;
const NOWHERE: TalkAround = { areas: new Set(), mobs: new Set(), weather: null, hour: null };
const FRIEND: TalkFriend = { level: 5, isDone: () => false, isOpen: () => false };

const anywhere = (count: number): CompanionLine[] =>
  Array.from({ length: count }, (_, i) => ({ id: `any_${i}`, on: 'any' as const }));

/** Park–Miller, so that a failure happens again. */
const chance = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;

const talkOf = (lines: readonly CompanionLine[], more: Partial<CompanionTalkOptions> = {}) =>
  new CompanionTalk(
    { lines, rules: RULES, random: chance(7), store: null, key: 'k', ...more },
    START,
  );

const memory = () => {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
};

describe('an evening', () => {
  it('four hours: never two lines within a minute and a half, never the same line twice', () => {
    const talk = talkOf(anywhere(61));
    const heard: { id: string; atMs: number }[] = [];
    for (let s = 0; s < 4 * 3600; s += 1) {
      const nowMs = START + s * 1000;
      const line = talk.next(() => NOWHERE, FRIEND, nowMs);
      if (line) heard.push({ id: line.id, atMs: nowMs });
    }
    expect(new Set(heard.map(({ id }) => id)).size).toBe(heard.length);
    // Two hours and three quarters of him, then he has said everything that fits nowhere.
    expect(heard).toHaveLength(61);
    const gaps = heard.slice(1).map(({ atMs }, i) => (atMs - heard[i]!.atMs) / 1000);
    const isEarly = (i: number) => heard[i]!.atMs < START + 3_600_000;
    const [early, late] = [true, false].map((first) => gaps.filter((_, i) => isEarly(i) === first));
    expect(Math.min(...early!)).toBeGreaterThanOrEqual(90);
    expect(Math.max(...early!)).toBeLessThanOrEqual(136);
    // Whoever has him for longer than an hour has heard his best already.
    expect(Math.min(...late!)).toBeGreaterThanOrEqual(165);
    expect(Math.max(...late!)).toBeLessThanOrEqual(249);
    // No clock: hardly two pauses are the same.
    expect(new Set(gaps).size).toBeGreaterThan(20);
  });

  it('goes on after a reload, and the next one begins anew', () => {
    const store = memory();
    const first = talkOf(anywhere(2), { store });
    const said = first.next(() => NOWHERE, FRIEND, START)!.id;
    const again = talkOf(anywhere(2), { store });
    expect(again.isDue(START + 60_000)).toBe(false);
    const other = again.next(() => NOWHERE, FRIEND, START + 200_000)!.id;
    expect(other).not.toBe(said);
    expect(again.next(() => NOWHERE, FRIEND, START + 400_000)).toBeNull();
    expect(again.next(() => NOWHERE, FRIEND, START + RULES.evening_s * 1000)?.id).toBe(said);
  });

  it('the second evening, entered twice: nothing of the first while there is something new', () => {
    const store = memory();
    const lines: CompanionLine[] = [
      ...anywhere(80),
      { id: 'town', on: 'area', areas: ['town'] },
      { id: 'fox', on: 'creature', mobs: ['mob.fox'] },
    ];
    const around = { ...NOWHERE, areas: new Set(['town']), mobs: new Set(['mob.fox']) };
    const visit = (fromS: number, hours: number) => {
      const talk = new CompanionTalk(
        { lines, rules: RULES, random: chance(7), store, key: 'k' },
        START + fromS * 1000,
      );
      const heard: string[] = [];
      for (let s = fromS; s < fromS + hours * 3600; s += 1) {
        const line = talk.next(() => around, FRIEND, START + s * 1000);
        if (line) heard.push(line.id);
      }
      return heard;
    };
    const first = visit(0, 1.5);
    expect(first.slice(0, 2)).toEqual(['fox', 'town']);
    const second = [...visit(79_200, 0.2), ...visit(80_000, 0.8)];
    expect(second.length).toBeGreaterThan(20);
    expect(second.filter((id) => first.includes(id))).toEqual([]);
    // Weeks later everything is new again, and what fits best goes first.
    expect(visit(20 * 86_400, 0.1)[0]).toBe('fox');
  });

  it.each(['nonsense', '[]', '{"any_0":"x","gone":5}', `{"any_0":${START * 2}}`])(
    'a strange memory is a new evening: %s',
    (value) => {
      const store = memory();
      store.kept.set('k', value);
      expect(talkOf(anywhere(1), { store }).next(() => NOWHERE, FRIEND, START)?.id).toBe('any_0');
    },
  );
});

describe('something to eat (K1)', () => {
  const LINES: CompanionLine[] = [
    ...anywhere(3),
    ...(['bun', 'loaf'] as const).flatMap((on) =>
      [1, 2].map((i): CompanionLine => ({ id: `${on}_${i}`, on })),
    ),
  ];

  it('a bun every ten seconds for an hour: a word every tenth minute, no line twice, then he only throws', () => {
    const talk = talkOf(LINES, { foodWordsEveryS: 600 });
    const heard: [number, string][] = [];
    for (let s = 0; s < 3600; s += 10) {
      const line = talk.answer('bun', FRIEND, START + s * 1000);
      if (line) heard.push([s, line.id]);
    }
    expect(heard.map(([s]) => s)).toEqual([0, 600]);
    expect(new Set(heard.map(([, id]) => id)).size).toBe(2);
  });

  it('the loaf has a word of its own right after the bun, and neither silences him for long', () => {
    const talk = talkOf(LINES, { foodWordsEveryS: 600 });
    expect(talk.answer('bun', FRIEND, START)?.on).toBe('bun');
    expect(talk.answer('loaf', FRIEND, START + 1000)?.on).toBe('loaf');
    expect(talk.answer('loaf', FRIEND, START + 61_000)).toBeNull();
    expect(talk.isDue(START + 1000 + SOON_MS)).toBe(true);
  });
});

describe('what fits', () => {
  const LINES: CompanionLine[] = [
    ...anywhere(1),
    { id: 'night', on: 'hours', from: 21, to: 4 },
    { id: 'rain', on: 'weather', weather: ['rain'] },
    { id: 'mill', on: 'area', areas: ['windmill'] },
    { id: 'fox', on: 'creature', mobs: ['mob.fox'] },
    { id: 'sat', on: 'sits' },
  ];
  const AROUND: TalkAround = {
    areas: new Set(['windmill', 'harbor_vale']),
    mobs: new Set(['mob.fox']),
    weather: 'rain',
    hour: 23,
  };

  it('the creature, the place, the weather, the hour, then anything; an occasion before all', () => {
    const talk = talkOf(LINES);
    talk.happened('sits', START);
    const heard = Array.from(
      { length: 7 },
      (_, i) => talk.next(() => AROUND, FRIEND, START + i * 200_000)?.id,
    );
    expect(heard).toEqual(['sat', 'fox', 'mill', 'rain', 'night', 'any_0', undefined]);
  });

  it('an occasion nobody had time for is old news', () => {
    const talk = talkOf(LINES);
    talk.happened('sits', START);
    expect(talk.next(() => NOWHERE, FRIEND, START + OCCASION_MS + 1)?.id).toBe('any_0');
  });

  it('a narrow fight, a new level and getting up need no turn, only a little quiet', () => {
    const lines: CompanionLine[] = [
      ...anywhere(9),
      { id: 'close', on: 'narrow' },
      { id: 'sat', on: 'sits' },
    ];
    const talk = talkOf(lines);
    expect(talk.next(() => NOWHERE, FRIEND, START)?.id).toMatch(/any/);
    talk.happened('narrow', START + 5000);
    // Sitting down after it does not push it aside.
    talk.happened('sits', START + 9000);
    expect(talk.isDue(START + SOON_MS - 1000)).toBe(false);
    expect(talk.isDue(START + SOON_MS)).toBe(true);
    expect(talk.next(() => NOWHERE, FRIEND, START + SOON_MS)?.id).toBe('close');
    // The pause begins anew, and he was let in only for that.
    expect(talk.isDue(START + SOON_MS + 89_000)).toBe(false);
    talk.happened('narrow', START + 50_000);
    expect(talk.next(() => NOWHERE, FRIEND, START + 60_000)).toBeNull();
    talk.happened('level', START + 61_000);
    expect(talk.isDue(START + 61_000 + WORTHY_MS + 1)).toBe(false);
    // Sitting down waits for its turn as ever.
    talk.happened('sits', START + 70_000);
    expect(talk.isDue(START + 90_000)).toBe(true);
  });

  it.each([
    [{ min_level: 6 }, false],
    [{ max_level: 5 }, true],
    [{ quest_done: 'quest.horse' }, true],
    [{ quest_open: 'quest.horse' }, false],
    [{ min_level: 5, quest_done: 'quest.moon' }, false],
  ] as const)('only for whom it is meant: %j', (when, heard) => {
    const friend: TalkFriend = {
      level: 5,
      isDone: (id) => id === 'quest.horse',
      isOpen: () => false,
    };
    const line = { id: 'one', on: 'any', when } as CompanionLine;
    expect(talkOf([line]).next(() => NOWHERE, friend, START) !== null).toBe(heard);
  });

  it('hours over midnight', () => {
    expect([20, 21, 23.9, 0, 3.9, 4].map((hour) => isHour(hour, 21, 4))).toEqual([
      ...[false, true, true, true, true, false],
    ]);
    expect([10, 11, 13].map((hour) => isHour(hour, 11, 13))).toEqual([false, true, false]);
  });
});

describe('answers', () => {
  const LINES: CompanionLine[] = [
    ...anywhere(2),
    { id: 'throw', on: 'pebble' },
    { id: 'camp', on: 'refuses', refusal: 'camp' },
    { id: 'top', on: 'refuses', refusal: 'top' },
  ];

  it('come at once, and the pause begins anew', () => {
    const talk = talkOf(LINES);
    expect(talk.next(() => NOWHERE, FRIEND, START)).not.toBeNull();
    expect(talk.answer('refuses', FRIEND, START + 5000, 'top')?.id).toBe('top');
    expect(talk.isDue(START + 94_000)).toBe(false);
    expect(talk.isDue(START + 5000 + 136_000)).toBe(true);
  });

  it('to a pebble again after a while, and it does not keep him from talking', () => {
    const talk = talkOf(LINES);
    expect(talk.answer('pebble', FRIEND, START)?.id).toBe('throw');
    expect(talk.isDue(START + SOON_MS - 1)).toBe(false);
    expect(talk.next(() => NOWHERE, FRIEND, START + SOON_MS)).not.toBeNull();
    expect(talk.answer('pebble', FRIEND, START + 60_000)).toBeNull();
    expect(talk.answer('pebble', FRIEND, START + 1_200_000)?.id).toBe('throw');
  });

  it('about the ground he refuses, and once an evening like everything else', () => {
    const talk = talkOf(LINES);
    expect(talk.answer('refuses', FRIEND, START, 'top')?.id).toBe('top');
    expect(talk.answer('refuses', FRIEND, START + 1000, 'top')).toBeNull();
    expect(talk.answer('refuses', FRIEND, START + 1000, 'moon')).toBeNull();
    expect(talk.answer('refuses', FRIEND, START + 1000, 'camp')?.id).toBe('camp');
  });
});
