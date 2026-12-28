/** D1 (docs/milestones/D1.md §4.5): given characters on a meadow, when they ask, answer, leave and come back, then who goes with whom. */
import { describe, expect, it } from 'vitest';
import type { SimEvents, SimEventType } from '../../core';
import { eventsOf } from '../../testing/inventory-fixture';
import {
  partyContent,
  partyWorld,
  TEST_PARTY_RULES,
  type PartyWorld,
} from '../../testing/party-fixture';
import { PARTY_COMMANDS, partyInviteOf, partyOf, registerBondGate } from './index';

const { invite, answer, leave, remove, again } = PARTY_COMMANDS;
const told = <K extends SimEventType>({ log }: PartyWorld, type: K): SimEvents[K][] =>
  eventsOf(log, type);
const names = ({ sim }: PartyWorld, id: string) =>
  partyOf(sim.world, id).map(({ characterId }) => characterId);
const refusals = (w: PartyWorld) => told(w, 'party.rejected').map(({ reason }) => reason);
const ends = (w: PartyWorld) => told(w, 'party.invite_ended').map(({ end }) => end);

describe('a gate of the server', () => {
  it('is asked at every yes and at `again`, not when the card goes out', () => {
    const w = partyWorld();
    const [a, b] = [w.enter('a'), w.enter('b')];
    const pairs: string[][] = [];
    let isOpen = false;
    registerBondGate(w.sim.world, (...pair) => (pairs.push(pair), isOpen));
    w.run(invite, a, { characterId: 'b' });
    expect(pairs).toEqual([]);
    expect(w.run(answer, b, { id: 1, yes: true })).toEqual({ ok: false, reason: 'expired' });
    expect(ends(w)).toEqual(['gone']);
    expect(w.run(again, null, { characterIds: ['a', 'b'] })).toEqual({
      ...{ ok: false, reason: 'taken' },
    });
    expect(names(w, 'a')).toEqual([]);
    isOpen = true;
    w.bind(a, b);
    expect(names(w, 'a')).toEqual(['a', 'b']);
    expect(pairs).toEqual(Array(3).fill(['a', 'b']));
  });
});

describe('a card', () => {
  it('binds two after a yes, and a third comes to them', () => {
    const w = partyWorld();
    const [a, b, c] = [w.enter('a'), w.enter('b'), w.enter('c')];
    expect(w.run(invite, a, { characterId: 'b' }).ok).toBe(true);
    expect(partyInviteOf(w.sim.world, 'b')).toMatchObject({ fromCharacterId: 'a' });
    expect(names(w, 'a')).toEqual([]);
    expect(w.run(answer, b, { id: 1, yes: true }).ok).toBe(true);
    // Everybody may invite.
    w.bind(b, c);
    expect(partyOf(w.sim.world, 'c')).toMatchObject([
      { characterId: 'a', seat: 0, member: 1, invitedBy: null, entity: a },
      { characterId: 'b', seat: 1, member: 2, invitedBy: 'a', entity: b },
      { characterId: 'c', seat: 2, member: 3, invitedBy: 'b', entity: c },
    ]);
    expect(told(w, 'party.joined')).toEqual([
      { characterId: 'b', others: ['a'] },
      { characterId: 'c', others: ['a', 'b'] },
    ]);
    expect(refusals(w)).toEqual([]);
  });

  it('is refused in the order of the contract, once for each request', () => {
    const w = partyWorld();
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => w.enter(id)) as [
      number,
      number,
      number,
      number,
    ];
    w.enter('robot', 1, { bot: true });
    w.run(invite, a, { characterId: 'robot' });
    w.run(invite, a, { characterId: 'a' });
    w.run(invite, a, { characterId: 'nobody' });
    w.run(invite, a, { name: 'b' });
    w.bind(a, b);
    w.run(invite, a, { characterId: 'b' });
    w.run(invite, c, { characterId: 'b' });
    w.run(invite, c, { characterId: 'd' });
    w.run(invite, a, { characterId: 'd' });
    expect(refusals(w)).toEqual([
      ...['bot', 'self', 'away', 'invalid', 'together', 'taken', 'asked'],
    ]);
    w.run(answer, d, { id: 2, yes: false });
    w.bind(a, d);
    w.run(invite, b, { characterId: 'c' });
    expect(refusals(w).at(-1)).toBe('full');
  });

  it('runs out, is declined, and is gone with either of the two', () => {
    const w = partyWorld();
    const [a, b] = [w.enter('a'), w.enter('b')];
    w.run(invite, a, { characterId: 'b' });
    w.seconds(59.5);
    expect(partyInviteOf(w.sim.world, 'b')).not.toBeNull();
    w.seconds(1);
    expect(ends(w)).toEqual(['expired']);
    w.run(answer, b, { id: 1, yes: true });
    expect(refusals(w)).toEqual(['expired']);

    w.run(invite, a, { characterId: 'b' });
    w.run(answer, b, { id: 2, yes: false });
    w.run(invite, a, { characterId: 'b' });
    w.leave('a');
    expect(ends(w)).toEqual(['expired', 'declined', 'gone']);
    expect(names(w, 'b')).toEqual([]);
  });

  it('cannot be answered by somebody else', () => {
    const w = partyWorld();
    const [a, , c] = [w.enter('a'), w.enter('b'), w.enter('c')];
    w.run(invite, a, { characterId: 'b' });
    expect(w.run(answer, c, { id: 1, yes: true }).ok).toBe(false);
    expect(names(w, 'a')).toEqual([]);
  });

  it('lets one ask two friends one after the other', () => {
    const w = partyWorld();
    const [a, b, c] = [w.enter('a'), w.enter('b'), w.enter('c')];
    w.run(invite, a, { characterId: 'b' });
    w.run(invite, a, { characterId: 'c' });
    w.run(answer, b, { id: 1, yes: true });
    w.run(answer, c, { id: 2, yes: true });
    expect(names(w, 'a')).toEqual(['a', 'b', 'c']);
  });

  it('is a yes when two ask each other', () => {
    const w = partyWorld();
    const [a, b] = [w.enter('a'), w.enter('b')];
    w.run(invite, a, { characterId: 'b' });
    w.run(invite, b, { characterId: 'a' });
    expect(names(w, 'a')).toEqual(['a', 'b']);
    expect(ends(w)).toEqual(['accepted']);
    expect(refusals(w)).toEqual([]);
  });

  it('is over for whoever found a bond elsewhere, and a full bond takes nobody', () => {
    const w = partyWorld();
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => w.enter(id)) as [
      number,
      number,
      number,
      number,
    ];
    w.run(invite, a, { characterId: 'b' });
    w.run(invite, a, { characterId: 'c' });
    w.run(invite, a, { characterId: 'd' });
    w.run(answer, b, { id: 1, yes: true });
    w.run(answer, c, { id: 2, yes: true });
    w.run(answer, d, { id: 3, yes: true });
    expect(refusals(w)).toEqual(['full']);
    expect(partyInviteOf(w.sim.world, 'd')).toBeNull();

    const other = partyWorld();
    const [e, f, g] = ['e', 'f', 'g'].map((id) => other.enter(id)) as [number, number, number];
    other.run(invite, e, { characterId: 'f' });
    other.bind(f, g);
    expect(ends(other)).toContain('gone');
    expect(names(other, 'e')).toEqual([]);
  });
});

describe('leaving', () => {
  it('takes out whom one brought, nobody else', () => {
    const w = partyWorld();
    const [a, b, c] = [w.enter('a'), w.enter('b'), w.enter('c')];
    w.bind(a, b);
    w.bind(b, c);
    expect(w.run(remove, a, { member: 3 }).ok).toBe(false);
    expect(w.run(remove, c, { member: 1 }).ok).toBe(false);
    expect(w.run(remove, b, { member: 2 }).ok).toBe(false);
    expect(refusals(w)).toEqual(['not_yours', 'not_yours', 'not_yours']);
    expect(w.run(remove, b, { member: 3 }).ok).toBe(true);
    expect(names(w, 'a')).toEqual(['a', 'b']);
    // His number is never used again, his seat is.
    w.bind(a, c);
    expect(partyOf(w.sim.world, 'c').at(-1)).toMatchObject({ member: 4, seat: 2 });
    w.run(remove, b, { member: 3 });
    expect(refusals(w).at(-1)).toBe('no_member');
  });

  it('ends a bond of two for both, and frees them for another one', () => {
    const w = partyWorld();
    const [a, b, c] = [w.enter('a'), w.enter('b'), w.enter('c')];
    w.bind(a, b);
    w.run(leave, a, {});
    expect([names(w, 'a'), names(w, 'b')]).toEqual([[], []]);
    expect(told(w, 'party.left')).toEqual([
      { characterId: 'a', name: 'a', others: ['b'], reason: 'left' },
    ]);
    expect(told(w, 'party.changed').at(-1)).toEqual({ characterIds: ['a', 'b'] });
    w.run(leave, a, {});
    expect(refusals(w)).toEqual(['no_member']);
    w.bind(b, c);
    expect(names(w, 'b')).toEqual(['b', 'c']);
  });

  it('keeps the place of whoever left the game for ten minutes', () => {
    const w = partyWorld();
    const [a, b] = [w.enter('a'), w.enter('b')];
    w.bind(a, b);
    w.leave('b');
    expect(partyOf(w.sim.world, 'a')[1]).toMatchObject({ entity: null, name: 'b' });
    w.seconds(300);
    const back = w.enter('b');
    expect(partyOf(w.sim.world, 'a')[1]).toMatchObject({ entity: back, awayUntilMs: null });
    expect(told(w, 'party.presence').map(({ here }) => here)).toEqual([false, true]);
    w.leave('b');
    w.seconds(601);
    expect(names(w, 'a')).toEqual([]);
    expect(told(w, 'party.left').at(-1)).toMatchObject({ characterId: 'b', reason: 'gone' });
  });
});

describe('together again after a restart', () => {
  it('binds two without a card, and one to a bond that is there; only the server may ask', () => {
    const w = partyWorld();
    const [a] = [w.enter('a'), w.enter('b'), w.enter('c'), w.enter('d')];
    expect(w.run(again, a, { characterIds: ['a', 'b'] }).ok).toBe(false);
    expect(w.run(again, null, { characterIds: ['a', 'b'] }).ok).toBe(true);
    expect(w.run(again, null, { characterIds: ['c', 'b'] }).ok).toBe(true);
    expect(names(w, 'a')).toEqual(['a', 'b', 'c']);
    expect(w.run(again, null, { characterIds: ['a', 'd'] }).ok).toBe(false);
    expect(w.run(again, null, { characterIds: ['a', 'c'] }).ok).toBe(false);
    expect(told(w, 'party.joined').every((event) => event.again)).toBe(true);
    // Nobody brought anybody, so nobody may take anybody out.
    expect(partyOf(w.sim.world, 'a').map(({ invitedBy }) => invitedBy)).toEqual([null, null, null]);
    expect(refusals(w)).toEqual([]);
  });
});

describe('asleep', () => {
  const story = (rules: Parameters<typeof partyContent>[0]) => {
    const w = partyWorld(partyContent(rules));
    const [a, b] = [w.enter('a', 5), w.enter('b', 3)];
    const mob = w.mob(4);
    w.strike(a, mob, 400);
    w.strike(b, mob, 700);
    w.seconds(30);
    w.leave('b');
    w.seconds(5);
    return { w, a, log: JSON.stringify(w.log) };
  };

  it('is the game without the part, to the last event', () => {
    const none = story(null);
    const sleeping = story({ ...TEST_PARTY_RULES, enabled: false });
    expect(sleeping.log).toBe(none.log);
    // Awake and alone as well: nobody has a bond.
    expect(story(TEST_PARTY_RULES).log).toBe(none.log);
    for (const [type, payload] of [
      [invite, { characterId: 'b' }],
      [answer, { id: 1, yes: true }],
      [leave, {}],
      [remove, { member: 1 }],
      ['progression.step', { member: 1 }],
      ['progression.step', { member: null }],
      ['travel.meet', { member: 1 }],
    ] as const) {
      expect(sleeping.w.run(type, sleeping.a, payload)).toEqual({
        ...{ ok: false, reason: 'unavailable' },
      });
    }
    expect(refusals(sleeping.w)).toHaveLength(7);
  });
});
