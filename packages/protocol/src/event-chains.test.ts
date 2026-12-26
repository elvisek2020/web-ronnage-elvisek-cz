/** R2.3 (docs/milestones/R2.md, part "R2.3"): the wire of chains of events. */
import { describe, expect, it } from 'vitest';
import { EVENT_LIMITS, parseEventAftermath, parseEventReward, parseEventState } from './index';

const running = {
  id: 'event.foreign_fire',
  kind: 'chain',
  nameKey: 'event.foreign_fire.name',
  phase: 'running',
  step: 'smoke',
  mobsLeft: 6,
  need: 3,
  done: 1,
  out: [1],
  endsAt: 1_700_000_360_000,
  remainingMs: 360_000,
};

describe('event_state of a chain', () => {
  it.each([
    ['announced', { ...running, phase: 'announced', need: undefined, out: undefined }],
    ['fires', running],
    [
      'a store in danger',
      {
        ...running,
        step: 'store',
        out: undefined,
        wave: 2,
        waves: 3,
        threat: { count: 3, need: 3, remainingMs: 12_000 },
      },
    ],
    ['creatures at the store, too few', { ...running, threat: { count: 1, need: 3 } }],
    ['over', { ...running, phase: 'ended', outcome: 'stopped' }],
  ])('accepts %s', (_name, message) => {
    expect(parseEventState(JSON.parse(JSON.stringify(message)))).not.toBeNull();
  });

  it.each([
    ['a step that is no id', { ...running, step: 'Kouř' }],
    ['a point that cannot be', { ...running, out: [EVENT_LIMITS.maxPoints] }],
    ['nothing to do', { ...running, need: 0 }],
    ['a threat of nobody', { ...running, threat: { count: 0, need: 3 } }],
  ])('rejects %s', (_name, message) => {
    expect(parseEventState(message)).toBeNull();
  });
});

describe('event_aftermath', () => {
  const lasts = {
    id: 'event.foreign_fire',
    aftermath: 'quiet_night',
    nameKey: 'event.foreign_fire.quiet_night.name',
    remainingMs: 2_700_000,
  };

  it('says what lasts and for how long, or that it is over', () => {
    expect(parseEventAftermath(lasts)).toEqual(lasts);
    const over = { id: 'event.foreign_fire', aftermath: null };
    expect(parseEventAftermath(over)).toEqual(over);
  });

  it('rejects the rest', () => {
    for (const bad of [
      { aftermath: null },
      { id: 'foreign_fire', aftermath: null },
      { ...lasts, aftermath: '' },
      { ...lasts, remainingMs: -1 },
      { ...lasts, more: 1 },
    ]) {
      expect(parseEventAftermath(bad)).toBeNull();
    }
  });
});

it('a reward after a lost step says so', () => {
  const reward = {
    id: 'event.foreign_fire',
    nameKey: 'event.foreign_fire.name',
    xp: 40,
    sp: 4,
    currency: 20,
    items: [],
  };
  expect(parseEventReward({ ...reward, partial: true })?.partial).toBe(true);
  expect(parseEventReward({ ...reward, partial: false })).toBeNull();
});
