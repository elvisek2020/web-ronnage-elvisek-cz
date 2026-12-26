import type { EncounterStateMessage } from '@ronnage/protocol';
import { expect, it } from 'vitest';
import { toEncounterRejected } from '../net/encounter-messages';
import { EncounterStore, type EncounterChange } from './encounter-store';

const STATE: EncounterStateMessage = {
  ...{ id: 'encounter.test', mob: 7, phase: 1, phases: 3 },
  remainingMs: 1000,
  preludeMs: 300,
};

it('the own fight as the server tells it, each news once (R2.4)', () => {
  const store = new EncounterStore();
  const heard: EncounterChange[] = [];
  store.changed((change) => heard.push(change));
  store.state(STATE, 100);
  expect(store.own()).toMatchObject({ phase: 1, endsAtMs: 1100, fightsAtMs: 400, hurried: false });
  store.state(STATE, 120);
  store.state({ ...STATE, phase: 2 }, 200);
  store.state({ ...STATE, phase: 2, hurried: true }, 300);
  store.state({ ...STATE, phase: 3, remainingMs: 0, result: 'won' }, 400);
  expect(heard).toEqual(['began', 'told', 'phase', 'hurried', 'won']);
  expect(store.own()).toBeNull();
});

it('forgets everything without a word when the server begins anew', () => {
  const store = new EncounterStore();
  store.state(STATE, 0);
  store.fighters({ entities: [3, 5] });
  expect([store.fights(3), store.fights(4)]).toEqual([true, false]);
  store.clear();
  expect([store.own(), store.fights(3)]).toEqual([null, false]);
});

it('whoever comes back into his own fight hears nothing new of it, a new one is news again', () => {
  const store = new EncounterStore();
  const heard: EncounterChange[] = [];
  store.changed((change) => heard.push(change));
  store.state(STATE, 1000);
  store.clear(5000);
  store.state({ ...STATE, phase: 2 }, 5100);
  expect(store.own()?.phase).toBe(2);
  store.state({ ...STATE, phase: 3 }, 5200);
  store.state({ ...STATE, phase: 3, result: 'left' }, 5300);
  store.state({ ...STATE, mob: 8 }, 20_000);
  expect(heard).toEqual(['began', 'told', 'phase', 'left', 'began']);
});

it('a refusal takes its words from the protocol', () => {
  expect(toEncounterRejected({ id: 'x', reason: 'busy', i18nKey: 'evil' })?.i18nKey).toBe(
    'error.encounter_busy',
  );
  expect(toEncounterRejected({ id: 'x', reason: 'new' })?.reason).toBe('invalid');
  expect(toEncounterRejected(null)).toBeNull();
});
