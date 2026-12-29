/** When a line for a moment is true (docs/modules/client-voice.md „Věty pro chvíli“). */
import type { VoicePassingRules } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { isTrueNow, occasionRank, type OccasionFacts } from './occasions';

const RAID = { id: 'event.raid', outcome: 'success', for_s: 1800 } as const;
const RULES: Pick<VoicePassingRules, 'evening' | 'when'> = {
  evening: { from: 18, to: 5 },
  when: {
    'npc_text.reeve.event_won': { event: RAID },
    'npc_text.reeve.event_lost': { event: { ...RAID, outcome: 'failure' } },
    'npc_text.warden.event_won': { event: { id: 'event.fire', aftermath: 'quiet' } },
    'npc_text.warden.event_lost': { event: { id: 'event.fire', aftermath: 'smoke' } },
    'npc_text.runaway.evening': { quest_done: 'quest.story' },
    'npc_text.brother.pass1': { quest_open: 'quest.story' },
    'npc_text.brother.pass2': { quest_done: 'quest.story' },
  },
};
const CALM: OccasionFacts = {
  weather: () => 'clear',
  hour: () => 12,
  isDone: () => false,
  aftermathOf: () => null,
  lastInvasion: () => null,
  inSmoke: () => false,
};
const LINES = [
  ...['reeve.pass1', 'reeve.event_won', 'reeve.event_lost', 'warden.event_won'],
  ...['warden.event_lost', 'smith.rain', 'mire.fog', 'guard.evening', 'runaway.evening'],
  ...['brother.pass1', 'brother.pass2'],
];
const trueNow = (facts: Partial<OccasionFacts>, rules = RULES) =>
  LINES.filter((of) => isTrueNow(`npc_text.${of}`, rules, { ...CALM, ...facts }));

it('what an event left goes before the weather, the weather before the evening, all before an ordinary line', () => {
  const ranks = ['event_won', 'event_lost', 'rain', 'fog', 'evening', 'pass1', 'first'].map(
    (kind) => occasionRank(`npc_text.reeve.${kind}`),
  );
  expect(ranks).toEqual([0, 1, 2, 3, 4, null, null]);
});

describe('a line is true', () => {
  const always = ['reeve.pass1', 'brother.pass1'];
  it('on an ordinary noon: only the ordinary ones', () => {
    expect(trueNow({})).toEqual(always);
  });

  it.each([
    [17.9, []],
    [18, ['guard.evening']],
    [23.5, ['guard.evening']],
    [0, ['guard.evening']],
    [4.9, ['guard.evening']],
    [5, []],
    [null, []],
  ])('at %s o’clock', (hour, evening) => {
    const heard = trueNow({ hour: () => hour });
    expect(heard.filter((of) => of.endsWith('.evening'))).toEqual(evening);
  });

  it('in the weather that is seen, never without a sky', () => {
    expect(trueNow({ weather: () => 'rain' })).toContain('smith.rain');
    expect(trueNow({ weather: () => 'rain' })).not.toContain('mire.fog');
    expect(trueNow({ weather: () => 'fog' })).toContain('mire.fog');
    for (const weather of ['clear', 'cloudy', 'ashstorm', null] as const)
      expect(trueNow({ weather: () => weather })).toEqual(always);
  });

  it('after a raid as it ended, for half an hour, and after no other one', () => {
    const after = (outcome: string, agoMs: number, id = 'event.raid') =>
      trueNow({ lastInvasion: () => ({ id, outcome, agoMs }) }).filter(
        (of) => !always.includes(of),
      );
    expect(after('success', 0)).toEqual(['reeve.event_won']);
    expect(after('failure', 1_800_000)).toEqual(['reeve.event_lost']);
    expect(after('success', 1_800_001)).toEqual([]);
    expect(after('success', 0, 'event.drill')).toEqual([]);
  });

  it('while the aftermath of the chain lasts; in the smoke nothing but the words for it', () => {
    const left = (aftermath: string, smoke: boolean) =>
      trueNow({
        aftermathOf: (id) => (id === 'event.fire' ? aftermath : null),
        inSmoke: () => smoke,
        weather: () => 'rain',
        hour: () => 22,
      });
    expect(left('quiet', false)).toContain('warden.event_won');
    expect(left('quiet', false)).not.toContain('warden.event_lost');
    expect(left('smoke', true)).toEqual(['warden.event_lost']);
  });

  it('for the own story: before the quest is finished, or after it', () => {
    const done = trueNow({ isDone: (id) => id === 'quest.story', hour: () => 22 });
    expect(done).toEqual(['reeve.pass1', 'guard.evening', 'runaway.evening', 'brother.pass2']);
    expect(trueNow({ hour: () => 22 })).not.toContain('runaway.evening');
  });

  it('never without the rules that say when', () => {
    const facts = { hour: () => 22, lastInvasion: () => ({ ...RAID, agoMs: 0 }) };
    const heard = trueNow(facts, {});
    expect(heard).toEqual(['reeve.pass1', 'brother.pass1', 'brother.pass2']);
  });
});
