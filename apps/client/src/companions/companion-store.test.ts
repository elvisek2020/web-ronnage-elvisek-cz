import { describe, expect, it } from 'vitest';
import { CompanionStore, isThere, type OwnCompanion } from './companion-store';

const own = (more: Partial<OwnCompanion>): OwnCompanion => ({
  ...{ id: 'companion.tonik', mood: 'home' },
  ...more,
});

/** What he says to each state after the first. */
const answers = (...states: Partial<OwnCompanion>[]) => {
  const store = new CompanionStore();
  return states.map((state) => store.apply({ own: own(state) }, 0).answer).slice(1);
};

describe('what he says to what the server tells', () => {
  it.each<[string, Partial<OwnCompanion>[], (string | null)[]]>([
    [
      'whistled for, there, told to wait, called again, sent home',
      [
        { mood: 'home' },
        { mood: 'comes', reason: 'order', leftMs: 12_000 },
        { mood: 'with' },
        { mood: 'waits', reason: 'order' },
        { mood: 'with', reason: 'order' },
        { mood: 'home', reason: 'order' },
      ],
      ['whistled', null, 'waits', 'follows', 'goes_home'],
    ],
    [
      'left behind at a stone: he speaks once he is there',
      [{ mood: 'with' }, { mood: 'comes', reason: 'on_foot' }, { mood: 'with' }],
      [null, 'on_foot'],
    ],
    [
      'ground he refuses',
      [
        { mood: 'with' },
        { mood: 'stays_out', reason: 'refuses', refusal: 'camp' },
        { mood: 'stays_out', reason: 'refuses', refusal: 'camp', pebbleMs: 5 },
        { mood: 'with', reason: 'back' },
      ],
      ['refuses', null, 'back'],
    ],
    [
      'a fight he only watches: a word when it begins, none when it is over',
      [
        { mood: 'with' },
        { mood: 'with', watches: true },
        { mood: 'with', watches: true },
        { mood: 'with' },
      ],
      ['watches', null, null],
    ],
    ['a friend comes along', [{ mood: 'with' }, { mood: 'home', reason: 'company' }], ['company']],
    [
      'an order that changes nothing',
      [{ mood: 'with' }, { mood: 'with', reason: 'order' }],
      [null],
    ],
  ])('%s', (_, states, said) => expect(answers(...states)).toEqual(said));

  it('nothing to the first state and to the one after another `self`', () => {
    const store = new CompanionStore();
    expect(store.apply({ own: own({ mood: 'with', reason: 'back' }) }, 0).answer).toBeNull();
    store.anew();
    expect(store.apply({ own: own({ mood: 'waits', reason: 'order' }) }, 0).answer).toBeNull();
    expect(store.apply({ own: null }, 0)).toMatchObject({ now: null, answer: null });
  });
});

it('has a place only while he is somewhere, and is at home only when he sits there', () => {
  const store = new CompanionStore();
  const seen = (['home', 'comes', 'with', 'waits', 'stays_out'] as const).map((mood) => {
    store.apply({ own: own({ mood }) }, 0);
    return [isThere(store.own), store.isAway];
  });
  expect(seen).toEqual([
    [false, false],
    [false, true],
    [true, true],
    [true, true],
    [true, true],
  ]);
  expect(isThere(null)).toBe(false);
});

it('counts the rest of the pebble from what the server says, or from the throw', () => {
  const store = new CompanionStore();
  store.apply({ own: own({ mood: 'with', pebbleMs: 3000 }) }, 1000);
  expect([3999, 4000].map((ms) => store.hasPebble(ms))).toEqual([false, true]);
  store.threw(60_000, 5000);
  expect([64_999, 65_000].map((ms) => store.hasPebble(ms))).toEqual([false, true]);
});
