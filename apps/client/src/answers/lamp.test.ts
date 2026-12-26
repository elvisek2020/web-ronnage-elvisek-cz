import type { EncounterGuide, QuestObjective } from '@ronnage/content-schema';
import type { HotbarEntry } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { TEST_BRANCH_GUIDE } from './answers-fixture';
import { isLampFight, lampCard, lampOf, type LampLog, type LampSources } from './lamp';
import { learnStrip } from './learn';

const QUEST = 'quest.two_shadows';
const GUIDE = { ...TEST_BRANCH_GUIDE, question: { quest: QUEST, candle: 'item.candle' } };
const fight = (id: string, lends?: 'stay' | 'go'): EncounterGuide => ({
  ...{ id, nameKey: id, zone: 'zone.a', mob: 'mob.a', phases: [] },
  arena: { x: 0, z: 0, radius: 17 },
  object: { model: lends ? 'old_lamp' : 'fire_bowl', x: lends ? 5 : 1, z: 2, useRadiusM: 3 },
  ...(lends ? { lends } : {}),
});
const FIGHTS = [
  fight('encounter.kept'),
  fight('encounter.goes', 'stay'),
  fight('encounter.stays', 'go'),
];
const objective = (id: string, encounter: string) =>
  ({ id, kind: 'encounter', encounter }) as unknown as QuestObjective;
const STAGES = [[objective('d', 'encounter.goes'), objective('e', 'encounter.stays')], []];

/** The log with the quest at `stage` and these objectives won; `done` = it is over. */
const logOf = (stage: number | null, won: readonly string[] = [], done = false): LampLog => {
  const counts = Object.fromEntries(won.map((id) => [id, 1]));
  const active = new Map(stage === null ? [] : [[QUEST, { stage, counts }]]);
  return {
    who: () => ({ active, done: new Set(done ? [QUEST] : []) }) as never,
    task: (id) => (id === QUEST ? { stages: STAGES } : null),
    isDone: (id) => done && id === QUEST,
  };
};
const BAR: (HotbarEntry | null)[] = [{ type: 'skill', id: 'skill.iron_skin' }, null];
const read = (over: Partial<LampSources> = {}) =>
  lampCard({
    ...{ guide: GUIDE, classId: 'class.warden', encounters: FIGHTS, log: logOf(0) },
    ...{ own: null, rank: 0, candles: 0, bar: BAR },
    ...over,
  });
const halves = (over: Partial<LampSources> = {}) =>
  read(over)?.halves.map(
    ({ answer, reply, tried }) => `${answer} ${reply}${tried ? ' tried' : ''}`,
  );

describe('the card at the old lamp', () => {
  it('says nothing before the trial has come so far, nor in a build that asks nobody', () => {
    expect(read({ log: logOf(null) })).toBeNull();
    expect(read({ log: null })).toBeNull();
    expect(read({ log: { ...logOf(0), who: () => null } })).toBeNull();
    expect(read({ guide: TEST_BRANCH_GUIDE })).toBeNull();
    expect(read({ encounters: FIGHTS.slice(0, 2) })).toBeNull();
    expect(read({ classId: 'class.other' })).toBeNull();
  });

  it('both answers are tried before one of them can be said', () => {
    expect(halves()).toEqual(['stay later', 'go later']);
    expect(halves({ log: logOf(0, ['d']) })).toEqual(['stay later tried', 'go later']);
    expect(halves({ log: logOf(1) })).toEqual(['stay first tried', 'go first tried']);
    expect(read()).toMatchObject({
      candle: null,
      halves: [
        { place: 'skill.iron_skin', form: 'skill.brace', fight: 'encounter.goes', offBar: false },
        { form: 'skill.open_wound', fight: 'encounter.stays' },
      ],
    });
  });

  it('after the quest everything is free but another answer', () => {
    const log = logOf(null, [], true);
    // A crash between two writers: the quest is over and nothing was said. It costs nothing.
    expect(read({ log })!.candle).toBeNull();
    expect(halves({ log })).toEqual(['stay first tried', 'go first tried']);
    expect(halves({ log, own: 'go' })).toEqual(['stay other tried', 'go own tried']);
    expect(read({ log, own: 'go', candles: 2 })!.candle).toEqual({
      itemId: 'item.candle',
      count: 2,
    });
  });

  it('names the buttons that come later, with a price only for those that are not learned', () => {
    const later = (rank: number) => read({ rank })!.halves.map(({ more }) => more);
    expect(later(0)[0]).toEqual([
      { form: 'skill.come_here', sp: 25_000 },
      { form: 'skill.give_back', sp: 50_000 },
    ]);
    expect(later(2).map((more) => more.map(({ sp }) => sp))).toEqual([
      [null, 50_000],
      [null, 50_000],
    ]);
  });

  it('says when the old button lies on no page of the bar', () => {
    expect(read({ bar: [null, { type: 'item', id: 'item.a' }] })!.halves[0]!.offBar).toBe(true);
  });

  it('one lamp for both fights, and the bowl is none', () => {
    expect(lampOf(FIGHTS, 'zone.a')).toMatchObject({ index: 1, guide: { id: 'encounter.goes' } });
    expect(lampOf(FIGHTS, 'zone.b')).toBeNull();
    expect(FIGHTS.map(isLampFight)).toEqual([false, true, true]);
    expect(isLampFight(undefined)).toBe(false);
  });
});

describe('the strip of the skill book', () => {
  const strip = (rank: number, sp: number | null, answer: 'stay' | null = 'stay') =>
    learnStrip(GUIDE, 'class.warden', { answer, rank }, sp);

  it('one price at a time, and how much is missing', () => {
    expect(strip(1, 20_000)).toMatchObject({
      nameKey: 'branch.wall.name',
      buttons: [{ state: 'learned' }, { state: 'next' }, { state: 'later' }],
      next: { rank: 2, sp: 25_000, missing: 5000 },
    });
    expect(strip(2, 60_000)!.next).toEqual({ rank: 3, sp: 50_000, missing: 0 });
    expect(strip(2, null)!.next!.missing).toBe(0);
    expect(strip(3, 60_000)!.next).toBeNull();
  });

  it('nothing without an own answer, and nothing in R3.1', () => {
    expect(strip(0, 0, null)).toBeNull();
    expect(learnStrip(GUIDE, 'class.warden', null, 0)).toBeNull();
    expect(
      learnStrip(TEST_BRANCH_GUIDE, 'class.warden', { answer: 'stay', rank: 1 }, 0),
    ).toBeNull();
  });
});
