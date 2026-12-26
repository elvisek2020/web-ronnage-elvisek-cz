import { expect, it } from 'vitest';
import { callOfFight, SHOUT_MS, Shouts } from './shouts';

const key = (call: string) => `mob_call.raider.${call}`;
const CALLS = {
  fight: [{ text_key: key('call1') }, { text_key: key('call2') }],
  flee: { text_key: key('flee') },
};
const RULES = { radius_m: 20, chance: 0.5, gap_s: 6, show_s: 3 };

function setup(...draws: number[]) {
  const clips = { [key('call1')]: 'voices/call1.m4a', [key('flee')]: 'voices/flee.m4a' };
  return new Shouts({ rules: RULES, clips, random: () => draws.shift() ?? 0 });
}

it('one of the shouts, by chance, near enough, and nobody else for a while', () => {
  const shouts = setup(0.6, 0.4, 0.9, 0, 0);
  expect(shouts.finds(CALLS, 5, 0, false)).toBeNull();
  // Without a recording the words are only read.
  expect(shouts.finds(CALLS, 5, 0, false)).toEqual({ textKey: key('call2'), clip: null });
  expect(shouts.finds(CALLS, 5, 5999, false)).toBeNull();
  expect(shouts.finds(CALLS, 21, 6000, false)).toBeNull();
  expect(shouts.finds(undefined, 5, 6000, false)).toBeNull();
  expect(shouts.finds(CALLS, 5, 6000, false)).toEqual({
    textKey: key('call1'),
    clip: 'voices/call1.m4a',
  });
});

it('whoever runs off always says it, but no voice cuts off another one, and none a person who talks', () => {
  const shouts = setup(0, 0);
  const flees = (nowMs: number, quiet = false) => shouts.flees(CALLS, 5, nowMs, quiet)?.clip;
  expect(shouts.finds(CALLS, 5, 0, false)?.clip).toBe('voices/call1.m4a');
  expect(flees(500)).toBeNull();
  expect(flees(SHOUT_MS, true)).toBeNull();
  expect(flees(SHOUT_MS)).toBe('voices/flee.m4a');
  expect(shouts.flees(CALLS, 21, 9000, false)).toBeNull();
  expect(shouts.flees({ fight: CALLS.fight }, 5, 9000, false)).toBeNull();
});

it('knows what to load ahead', () => {
  expect(setup().clipsOf(CALLS)).toEqual(['voices/call1.m4a', 'voices/flee.m4a']);
  expect(setup().clipsOf(undefined)).toEqual([]);
});

it('R2.4: a word with its own moment asks neither chance nor pause, only that no voice is cut off', () => {
  const shouts = new Shouts({ rules: RULES, clips: {}, random: () => 0.99 });
  const calls = {
    fight: ['call1', 'call2'].map((call) => ({ text_key: `mob_call.guardian.${call}` })),
    end: { text_key: 'mob_call.guardian.end' },
  };
  expect(shouts.says(calls, 'call2', 0, false)?.textKey).toBe('mob_call.guardian.call2');
  expect(shouts.says(calls, 'end', SHOUT_MS, false)?.textKey).toBe('mob_call.guardian.end');
  expect(shouts.says(calls, 'call4', 20_000, false)).toBeNull();
  expect(shouts.says(undefined, 'call1', 20_000, false)).toBeNull();
});

it('R2.4: last words are heard, even over the word before', () => {
  const clips = { 'mob_call.guardian.call4': 'call4.m4a', 'mob_call.guardian.end': 'end.m4a' };
  const shouts = new Shouts({ rules: RULES, clips, random: () => 0 });
  const calls = {
    fight: [{ text_key: 'mob_call.guardian.call4' }],
    end: { text_key: 'mob_call.guardian.end' },
  };
  expect(shouts.says(calls, 'call4', 0, false)?.clip).toBe('call4.m4a');
  expect(shouts.says(calls, 'call4', 900, false)?.clip).toBeNull();
  expect(shouts.says(calls, 'end', 1000, false)?.clip).toBe('end.m4a');
  // Somebody who talks to the player still goes first.
  expect(shouts.says(calls, 'end', 9000, true)?.clip).toBeNull();
});

it('R2.4: what the creature of a private fight says and when', () => {
  const at = (phase: number) => ({ phase, phases: 3 });
  expect(callOfFight('began', at(1))).toBe('call2');
  expect(callOfFight('phase', at(2))).toBe('call1');
  expect(callOfFight('phase', at(3))).toBe('call4');
  expect(callOfFight('broken', at(2))).toBe('call3');
  expect(callOfFight('won', at(3))).toBe('end');
  for (const nothing of ['told', 'died', 'left', 'time', 'cancelled'] as const)
    expect(callOfFight(nothing, at(1)), nothing).toBeNull();
});
