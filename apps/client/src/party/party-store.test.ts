import { describe, expect, it } from 'vitest';
import { ANEZKA, MIKI, together } from './party-fixture';
import { CALL_SHOWN_MS, PartyStore, STATE_WAIT_MS } from './party-store';

const alone = { own: null, members: [] };

describe('PartyStore', () => {
  it('keeps the friends by their places and forgets everything of who is gone', () => {
    const store = new PartyStore();
    store.state(together(ANEZKA, MIKI), 0);
    expect(store.friends.map(({ name }) => name)).toEqual(['Miki', 'Anežka']);
    store.called({ member: 2, call: 'here', at: { x: 9, z: 9 } }, 0, 60_000);
    store.state(together(ANEZKA), 100);
    expect(store.friend(2)).toBeNull();
    expect(store.markOf(2, 100)).toBeNull();
    expect(store.callOf(2, 100)).toBeNull();
    store.state(alone, 200);
    expect([store.own, store.friends]).toEqual([null, []]);
  });

  it('a friend glides between two messages, a jump is a jump', () => {
    const store = new PartyStore();
    store.state(together(MIKI), 0);
    store.state(together({ ...MIKI, at: { x: 110, z: 60 } }), 1000);
    expect(store.placeOf(2, 1000)).toEqual({ x: 100, z: 60 });
    expect(store.placeOf(2, 1500)).toEqual({ x: 105, z: 60 });
    expect(store.placeOf(2, 9000)).toEqual({ x: 110, z: 60 });
    // The same place again does not start the way anew.
    store.state(together({ ...MIKI, hpPct: 10, at: { x: 110, z: 60 } }), 1500);
    expect(store.placeOf(2, 1500)).toEqual({ x: 105, z: 60 });
    store.state(together({ ...MIKI, at: { x: 900, z: 60 } }), 3000);
    expect(store.placeOf(2, 3000)).toEqual({ x: 900, z: 60 });
    const { at: _, ...nowhere } = MIKI;
    store.state(together({ ...nowhere, sign: 'away', leftMs: 1000 }), 4000);
    expect(store.placeOf(2, 4000)).toBeNull();
    expect(store.friend(2)?.untilMs).toBe(5000);
  });

  it('a card runs out by itself; the same one after `self` keeps the length of its line', () => {
    const store = new PartyStore();
    const invite = { id: 7, name: 'Miki', classId: 'class.warden', level: 20, leftMs: 60_000 };
    store.invited({ invite }, 0);
    store.invited({ invite: { ...invite, leftMs: 40_000 } }, 20_000);
    expect(store.invite).toMatchObject({ untilMs: 60_000, totalMs: 60_000 });
    expect(store.check(59_999).changed).toBe(false);
    expect(store.check(60_000).changed).toBe(true);
    expect(store.invite).toBeNull();
  });

  it('after `self` what does not come again is over, once, and what comes stays', () => {
    const store = new PartyStore();
    store.state(together(MIKI), 0);
    store.entered(1000);
    expect(store.friends).toHaveLength(1);
    store.state(together(MIKI), 1100);
    expect(store.check(1000 + STATE_WAIT_MS)).toEqual({ changed: false, ended: false });
    store.entered(5000);
    expect(store.check(5000 + STATE_WAIT_MS - 1)).toEqual({ changed: false, ended: false });
    expect(store.check(5000 + STATE_WAIT_MS)).toEqual({ changed: true, ended: true });
    expect(store.own).toBeNull();
    expect(store.check(9000)).toEqual({ changed: false, ended: false });
  });

  it('a call stands for a moment, its mark on the maps for a minute, never at the own feet', () => {
    const store = new PartyStore();
    store.state(together(MIKI), 0);
    store.called({ member: 2, call: 'here', at: { x: 50, z: 50 } }, 0, 60_000);
    store.called({ member: 1, call: 'here', at: { x: 40, z: 40 } }, 0, 60_000);
    expect(store.callOf(2, CALL_SHOWN_MS - 1)).toBe('here');
    expect(store.callOf(2, CALL_SHOWN_MS)).toBeNull();
    expect(store.markOf(2, 59_999)).toMatchObject({ x: 50, z: 50 });
    expect(store.markOf(2, 60_000)).toBeNull();
    expect(store.markOf(1, 0)).toBeNull();
  });

  it('counts the time until „Sejít se“ works again', () => {
    const store = new PartyStore();
    const state = together(MIKI);
    store.state({ ...state, own: { ...state.own, meetMs: 5000 } }, 1000);
    expect([store.meetWaitMs(2000), store.meetWaitMs(9000)]).toEqual([4000, 0]);
  });
});
