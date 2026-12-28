import { describe, expect, it } from 'vitest';
import { frameOf, friendOptions, noteKey, stepNote, type OwnNow } from './frame-model';
import { ANEZKA, MIKI, TEST_PARTY_RULES } from './party-fixture';
import type { Friend } from './party-store';

const friend = (over: Partial<Friend> = {}): Friend => ({ ...MIKI, untilMs: null, ...over });
const weak = (over: Partial<Friend> = {}): Friend => ({ ...ANEZKA, untilMs: null, ...over });
const world = { now: 0, self: { x: 0, z: 60 }, bearing: 0 };
const seen = { x: 5, z: 60, hpPct: 25, dead: false, sitting: false };
const own: OwnNow = { level: 20, stepsWith: null, fighting: false, meetWaitMs: 0, silent: false };

describe('frameOf', () => {
  it('out of sight: health of the bond, an arrow as the camera looks, metres, the call', () => {
    const view = frameOf(friend(), null, { x: 100, z: 60 }, 'go', null, world);
    expect(view).toMatchObject({ hpPct: 80, way: { deg: 90, metres: 100 }, call: 'go' });
    const turned = frameOf(friend(), null, { x: 100, z: 60 }, null, null, {
      ...world,
      bearing: Math.PI / 2,
    });
    expect(turned.way?.deg).toBe(0);
  });

  it('in sight: the newer health of the state, no arrow, the call is over his head', () => {
    const view = frameOf(friend(), seen, { x: 5, z: 60 }, 'go', null, world);
    expect(view).toMatchObject({ hpPct: 25, low: true, way: null, call: null, sign: null });
  });

  it('the state knows first that he fell, stands again or sits', () => {
    const sign = (one: Friend, over: Partial<typeof seen>) =>
      frameOf(one, { ...seen, ...over }, null, null, null, world).sign;
    expect(sign(friend({ sign: 'fights' }), { dead: true, hpPct: 0 })).toBe('fell');
    expect(sign(friend({ sign: 'fell' }), {})).toBeNull();
    expect(sign(friend(), { sitting: true })).toBe('sits');
    expect(sign(friend({ sign: 'lost' }), { dead: true })).toBe('lost');
  });

  it('a lost connection counts its seconds, who left the game has neither bars nor a way', () => {
    const lost = frameOf(
      friend({ sign: 'lost', untilMs: 13_400 }),
      null,
      world.self,
      null,
      2,
      world,
    );
    expect(lost).toMatchObject({ leftS: 14, way: null, inStep: true });
    const { at: _a, hpPct: _h, mpPct: _m, ...nowhere } = MIKI;
    const gone = frameOf({ ...nowhere, sign: 'away', untilMs: 9 }, null, null, null, null, world);
    expect(gone).toMatchObject({ gone: true, hpPct: 0, low: false, way: null, leftS: null });
  });

  it('names the level of the body only while it is another one', () => {
    const body = (one: Friend) => frameOf(one, null, null, null, null, world).body;
    expect([body(friend()), body(friend({ body: 4 })), body(friend({ body: 20 }))]).toEqual([
      null,
      4,
      null,
    ]);
  });
});

describe('friendOptions', () => {
  const actions = (one: Friend, over: Partial<OwnNow> = {}, here = true) =>
    friendOptions(one, { ...own, ...over }, TEST_PARTY_RULES, here).map(({ action, off }) =>
      off ? `${action} (${off})` : action,
    );

  it('a weaker friend, an equal one, one who left the game', () => {
    expect(actions(weak())).toEqual(['step', 'meet', 'calls', 'whisper', 'remove', 'leave']);
    expect(actions(friend())).toEqual(['meet', 'calls', 'whisper', 'leave']);
    expect(actions(friend({ sign: 'away' }), {}, false)).toEqual(['leave']);
  });

  it('in step he gives the strength back, also in a fight: it waits there', () => {
    expect(actions(weak(), { stepsWith: 3, fighting: true })[0]).toBe('step_end');
  });

  it('says why something cannot be now', () => {
    expect(actions(weak(), { fighting: true }).slice(0, 2)).toEqual([
      'step (error.party.in_combat)',
      'meet (error.party.in_combat)',
    ]);
    expect(actions(weak(), { meetWaitMs: 5 })[1]).toBe('meet (ui.party.meet_wait)');
  });

  it('first of all helps a friend who has somebody for a target, and meets nobody who stands beside him', () => {
    const now = (metres: number | null, hunts: boolean, over: Partial<Friend> = {}) =>
      friendOptions(weak(over), { ...own, fighting: true }, TEST_PARTY_RULES, true, {
        ...{ metres, hunts },
      });
    expect(now(12, true).map(({ action }) => action)).toEqual([
      ...['help', 'step', 'calls', 'whisper', 'remove', 'leave'],
    ]);
    // Also in the middle of a fight.
    expect(now(12, true)[0]).toEqual({ action: 'help' });
    const actionsAt = (metres: number) => now(metres, false).map(({ action }) => action);
    expect(actionsAt(60)).not.toContain('meet');
    expect(actionsAt(61)).toContain('meet');
    expect(now(12, true, { sign: 'away' }).map(({ action }) => action)).not.toContain('help');
  });

  it('a guest whispers to nobody; a content without D1b has neither meeting nor calls', () => {
    expect(actions(friend(), { silent: true })).not.toContain('whisper');
    expect(friendOptions(friend(), own, {}, true).map(({ action }) => action)).toEqual([
      'whisper',
      'leave',
    ]);
  });
});

describe('stepNote', () => {
  const note = (
    friends: readonly Friend[],
    over: Partial<OwnNow> = {},
    metres: number | null = 10,
    hidden: ReadonlySet<string> = new Set(),
  ) => stepNote(friends, { ...own, ...over }, () => metres, TEST_PARTY_RULES, hidden);

  it('offers the step to the much stronger one, tells the weaker one why he learns little', () => {
    expect(note([weak()])).toEqual({ kind: 'offer', member: 3, level: 4 });
    expect(note([friend()], { level: 4 })).toEqual({ kind: 'carried', member: 2, level: 4 });
    // As the reward does: 20 beside 14 and 8 beside 6 are company, 10 beside 4 is not.
    expect(note([friend()], { level: 14 })).toBeNull();
    expect(note([weak({ level: 6 })], { level: 8 })).toBeNull();
    expect(note([weak()], { level: 10 })).toEqual({ kind: 'offer', member: 3, level: 4 });
  });

  it('is quiet in step, far away, in a fight, once hidden, and beside a strong one who stepped down', () => {
    expect(note([weak()], { stepsWith: 3 })).toBeNull();
    expect(note([weak()], {}, 121)).toBeNull();
    expect(note([weak()], {}, null)).toBeNull();
    expect(note([weak()], { fighting: true })).toBeNull();
    expect(note([weak()], {}, 10, new Set([noteKey({ kind: 'offer', member: 3 })]))).toBeNull();
    expect(note([friend({ body: 4 })], { level: 4 })).toBeNull();
  });
});
