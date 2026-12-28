/**
 * D1 (ADR 0099, docs/milestones/D1.md §4.6): „Družina“ in the room, by what each client is told. The clock and the steps are those of the traces, so „in the same step“ is
 * meant word by word. The order of all messages is in the traces (zone-trace-party*.test.ts), real sockets are in zone-room-party.test.ts.
 */
import {
  PARTY_REJECT_REASONS,
  PARTY_REQUESTS,
  type PartyInvitedMessage,
  type PartyListMessage,
  type PartyRejectedMessage,
  type PartyStateMessage,
  type SystemMessage,
} from '@ronnage/protocol';
import { Dead, findPlayerEntity, Health, markInCombat, PARTY_ERRORS, Position } from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import {
  bind,
  joinBot,
  NEXT_MESSAGE_STEPS,
  partyOptions,
  TEST_PARTY,
  withTestParty,
} from './support-party';
import { type Link, Trace } from './support-trace';
import { BETWEEN } from './support-trace-world';

const S = 10; // steps

async function play(run: (t: Trace) => Promise<void>, content = withTestParty()): Promise<void> {
  const t = new Trace(partyOptions(content));
  try {
    await t.open();
    await run(t);
  } finally {
    await t.close();
  }
}

const all = <T>({ got }: Link, type: string): T[] =>
  got.filter((entry) => entry.type === type).map(({ message }) => message as T);
const states = (link: Link) => all<PartyStateMessage>(link, 'party_state');
const refusals = (link: Link) =>
  all<PartyRejectedMessage>(link, 'party_rejected').map(({ request, reason }) => [request, reason]);
/** Keys and parameters of `system_msg notice.party.*`. */
const notices = (link: Link) =>
  all<SystemMessage>(link, 'system_msg')
    .filter(({ i18nKey }) => i18nKey.startsWith('notice.party.'))
    .map(({ i18nKey, params }) => [i18nKey.slice('notice.party.'.length), params?.name].join(' '));
/** Everything a client was ever told about a bond. */
const heard = ({ got }: Link) =>
  got.filter(
    ({ type, message }) => type.startsWith('party_') || JSON.stringify(message)?.includes('party'),
  );
const entityOf = (t: Trace, { character }: Link) => findPlayerEntity(t.sim.world, character.id)!;

/** Alfa, Beta and Gama stand together; ids by `t.character` are fixed. */
async function three(t: Trace) {
  const beside = (n: number) => ({ x: BETWEEN.x + n, z: BETWEEN.z });
  const a = await t.join(t.character('Alfa', { ...beside(0), level: 4 }));
  const b = await t.join(t.character('Beta', { ...beside(1), level: 2 }));
  const c = await t.join(t.character('Gama', beside(2)));
  await t.step(2);
  return { a, b, c };
}

describe('a bond in the room', () => {
  it('has a reason of the protocol for every refusal of the simulation', () => {
    expect(Object.keys(PARTY_REJECT_REASONS)).toEqual(
      expect.arrayContaining(Object.keys(PARTY_ERRORS)),
    );
  });

  it('begins with a card and a yes, and the third one hears nothing of it', () =>
    play(async (t) => {
      const { a, b, c } = await three(t);
      t.say(a, 'party_invite', { name: 'beta' });
      await t.step(1);
      const { invite } = t.last<PartyInvitedMessage>(b, 'party_invited');
      expect(invite).toMatchObject({ name: 'Alfa', level: 4, leftMs: 2000 });
      expect(notices(a)).toEqual(['invited Beta']);
      expect(states(a)).toEqual([]);
      t.say(b, 'party_answer', { id: invite!.id, yes: true });
      await t.step(1);
      expect(t.last<PartyInvitedMessage>(b, 'party_invited')).toEqual({ invite: null });
      expect(notices(a)).toEqual(['invited Beta', 'joined Beta']);
      const [forA, forB] = [t.last<PartyStateMessage>(a, 'party_state'), states(b).at(-1)!];
      expect(forA.members).toEqual([
        {
          ...{ member: forB.own!.member, seat: 1, name: 'Beta', level: 2, mine: true },
          ...{ classId: b.character.classId, entity: entityOf(t, b), hpPct: 100, mpPct: 100 },
          at: { x: BETWEEN.x + 1, z: BETWEEN.z },
        },
      ]);
      expect(forB.members).toMatchObject([{ member: forA.own!.member, seat: 0, name: 'Alfa' }]);
      // Alfa was not invited by Beta: no `mine`.
      expect(forB.members[0]).not.toHaveProperty('mine');
      // No id of a character or an account ever leaves the server.
      const text = JSON.stringify([...heard(a), ...heard(b)]);
      for (const { character } of [a, b]) {
        expect(text).not.toContain(character.id);
        expect(text).not.toContain(character.accountId);
      }
      expect(heard(c)).toEqual([]);

      t.say(b, 'party_leave', {});
      await t.step(2);
      expect(notices(a).slice(2)).toEqual(['left Beta', 'over ']);
      for (const link of [a, b]) {
        expect(states(link).at(-1)).toEqual({ own: null, members: [] });
        const { length } = states(link);
        await t.step(2 * S);
        expect(states(link)).toHaveLength(length);
      }
      expect(heard(c)).toEqual([]);
    }));

  it('tells a change at once and a place once a second, and nothing while nothing happens', () =>
    play(async (t) => {
      const { a, b, c } = await three(t);
      await bind(t, a, b);
      await t.step(5);
      const before = states(a).length;
      await t.step(3 * S);
      expect(states(a)).toHaveLength(before);
      // Walking: about once a second, only to the friend.
      t.say(b, 'move_to', { x: 40, z: 51, seq: 1 });
      const own = states(b).length;
      await t.step(3 * S);
      expect(states(a).length - before).toBeGreaterThanOrEqual(2);
      expect(states(a).length - before).toBeLessThanOrEqual(4);
      expect(states(b)).toHaveLength(own);
      // He sits down: a sign, after a quarter of a second at most.
      t.say(b, 'stop', { seq: 2 });
      await t.step(2 * S);
      const { length } = states(a);
      t.say(b, 'sit', { sit: true });
      await t.step(3);
      expect(states(a)).toHaveLength(length + 1);
      expect(states(a).at(-1)!.members[0]).toMatchObject({ sign: 'sits' });
      expect(heard(c)).toEqual([]);
    }));

  it('shows the sign that matters most', () =>
    play(async (t) => {
      const { a, b } = await three(t);
      await bind(t, a, b);
      const entity = entityOf(t, b);
      const { world } = t.sim;
      const sign = () => states(a).at(-1)!.members[0]!;
      markInCombat(t.sim, entity);
      await t.step(3);
      expect(sign()).toMatchObject({ sign: 'fights' });
      await t.drop(b);
      await t.step(3);
      expect(sign()).toMatchObject({ sign: 'lost', leftMs: expect.any(Number) as number });
      expect(sign().leftMs).toBeGreaterThan(2500);
      const back = await t.back(b);
      // He hears all of it again, and nobody hears that he was away.
      expect(states(back)).toHaveLength(1);
      await t.step(3);
      expect(sign()).toMatchObject({ sign: 'fights' });
      expect(notices(a)).toEqual(['invited Beta', 'joined Beta']);
      world.add(entity, Health, { ...world.require(entity, Health), hp: 0 });
      world.add(entity, Dead, { atMs: t.sim.clock.nowMs, killer: null });
      await t.step(3);
      expect(sign()).toMatchObject({ sign: 'fell', hpPct: 0 });
    }));

  it('goes on on another device, and waits for whoever left the game', () =>
    play(async (t) => {
      const { a, b } = await three(t);
      await bind(t, a, b);
      const { member } = states(b).at(-1)!.own!;
      const second = await t.join(b.character);
      expect(states(second).at(-1)!.own).toMatchObject({ member });
      await t.step(2);
      await t.leave(second);
      await t.step(3);
      const away = states(a).at(-1)!.members[0]!;
      expect(away).toMatchObject({ member, sign: 'away', name: 'Beta', level: 2 });
      expect(away.leftMs).toBeGreaterThan(5000);
      for (const field of ['at', 'entity', 'hpPct', 'mpPct'])
        expect(away).not.toHaveProperty(field);
      expect(notices(a).at(-1)).toBe('away Beta');
      const third = await t.join(b.character);
      await t.step(4);
      expect(states(third).at(-1)!.own).toMatchObject({ member });
      expect(states(a).at(-1)!.members[0]).toMatchObject({ member, hpPct: 100 });
      expect(notices(a).at(-1)).toBe('back Beta');
      await t.leave(third);
      await t.step(TEST_PARTY.away_s * S + 2);
      expect(notices(a).slice(-2)).toEqual(['gone Beta', 'over ']);
      expect(states(a).at(-1)).toEqual({ own: null, members: [] });
      const late = await t.join(b.character);
      await t.step(3);
      expect(heard(late)).toEqual([]);
    }));

  it('shows who fled out of a fight as fighting, not as lost', () =>
    play(async (t) => {
      const { a, b } = await three(t);
      await bind(t, a, b);
      markInCombat(t.sim, entityOf(t, b));
      await t.leave(b);
      await t.step(3);
      expect(states(a).at(-1)!.members[0]).toMatchObject({ sign: 'fights', hpPct: 100 });
      expect(notices(a).at(-1)).toBe('joined Beta');
      // Whoever comes back to the lingering body has his bond at once.
      const back = await t.join(b.character);
      await t.step(3);
      expect(states(back).at(-1)!.members[0]).toMatchObject({ name: 'Alfa' });
    }));

  it('says nothing of friends who go away while the zone closes', () =>
    play(async (t) => {
      const { a, b } = await three(t);
      await bind(t, a, b);
      const told = notices(a);
      t.announce(1000);
      await t.step(3 * S);
      expect(notices(a)).toEqual(told);
      expect(t.last<{ code: number }>(a, 'error').code).toBe(4010);
    }));
});

describe('„Srovnat krok“', () => {
  it('never stores the health of the smaller body, neither by the autosave nor at the end', () =>
    play(async (t) => {
      const { a, b } = await three(t);
      await bind(t, a, b);
      const full = a.character.hp;
      const { member } = states(b).at(-1)!.own!;
      t.say(a, 'party_step', { member });
      await t.step(4);
      expect(states(a).at(-1)!.own).toMatchObject({ step: { member, body: 2 } });
      expect(states(b).at(-1)!.members[0]).toMatchObject({ level: 4, body: 2, hpPct: 100 });
      expect(t.last<{ maxHp: number }>(a, 'vitals').maxHp).toBeLessThan(full);
      const stored = () => t.characters.savesOf(a.character.id).at(-1);
      await t.autosave();
      expect(stored()).toMatchObject({ hp: full, level: 4 });
      await t.leave(a);
      await t.step(3);
      expect(t.characters.savesOf(a.character.id).length).toBeGreaterThan(1);
      expect(stored()).toMatchObject({ hp: full, level: 4 });
    }));
});

describe('an invitation', () => {
  /** What Alfa hears, and when, of two invitations Beta does not answer. */
  async function unanswered(
    prepare: (t: Trace, links: Awaited<ReturnType<typeof three>>) => unknown,
  ) {
    let result!: { alfa: unknown[]; beta: unknown[] };
    await play(async (t) => {
      const links = await three(t);
      const { a, b } = links;
      await prepare(t, links);
      await t.step(3);
      const [fromB, start] = [b.got.length, t.tick];
      const alfa: unknown[] = [];
      let read = a.got.length;
      const listen = async (steps: number) => {
        for (let i = 0; i < steps; i++) {
          await t.step();
          const heardNow = a.got.slice(read);
          read = a.got.length;
          for (const entry of heardNow)
            if (entry.type.startsWith('party_re') || entry.type === 'system_msg')
              alfa.push([t.tick - start, entry]);
        }
      };
      t.say(a, 'party_invite', { name: 'Beta' });
      await listen(NEXT_MESSAGE_STEPS);
      t.say(a, 'party_invite', { name: 'Beta' });
      await listen(3 * S);
      // Beta goes with somebody else for a while: `taken` for everybody.
      await bind(t, links.c, b);
      t.say(a, 'party_invite', { name: 'Beta' });
      await listen(S);
      t.say(b, 'party_leave', {});
      for (let i = 0; i < 6; i++) {
        await listen(S);
        t.say(a, 'party_invite', { name: 'Beta' });
        await listen(TEST_PARTY.invite.answer_s * S + 2);
      }
      const cards = all<PartyInvitedMessage>({ ...b, got: b.got.slice(fromB) }, 'party_invited');
      result = { alfa, beta: cards.flatMap(({ invite }) => (invite ? [invite.name] : [])) };
    });
    return result;
  }

  it('to somebody who blocked the account is one that nobody answers, message by message and step by step', async () => {
    const ignored = await unanswered(() => undefined);
    const blocked = await unanswered((t, { b }) => t.say(b, 'block', { name: 'Alfa' }));
    for (const word of ['"asked"', 'no_answer', '"taken"', '"too_many"'])
      expect(JSON.stringify(ignored.alfa)).toContain(word);
    expect(blocked.alfa).toEqual(ignored.alfa);
    // Beta sees two cards of Alfa and the one of Gama, or only that; after two without an answer Alfa has to wait.
    expect(ignored.beta).toEqual(['Alfa', 'Gama', 'Alfa']);
    expect(blocked.beta).toEqual(['Gama']);
  });

  it('never brings somebody to whom a member blocked, or who blocked a member', () =>
    play(async (t) => {
      const { a, b, c } = await three(t);
      await bind(t, a, b);
      t.say(b, 'block', { name: 'Gama' });
      await t.step(NEXT_MESSAGE_STEPS);
      t.say(a, 'party_invite', { name: 'Gama' });
      await t.step(3 * S);
      expect(notices(a).slice(-2)).toEqual(['invited Gama', 'no_answer Gama']);
      expect(heard(c)).toEqual([]);
      expect(states(b).at(-1)!.own).not.toBeNull();
    }));

  it('finds nobody who is blocked, gone, a bot, or oneself', () =>
    play(async (t) => {
      const { a, b } = await three(t);
      const link = await joinBot(t, 'Pocestný', { x: 50, z: 50 });
      t.say(a, 'block', { name: 'Beta' });
      await t.step(3);
      for (const name of ['Beta', 'Nikdo', 'Pocestný', 'Alfa']) {
        t.say(a, 'party_invite', { name });
        await t.step(NEXT_MESSAGE_STEPS);
      }
      expect(refusals(a)).toEqual([
        ['invite', 'not_found'],
        ['invite', 'not_found'],
        ['invite', 'bot'],
        ['invite', 'self'],
      ]);
      expect([...heard(b), ...heard(link)]).toEqual([]);
      // A bot that asks is nobody.
      for (const [type, payload] of [
        ['party_people', {}],
        ['party_invite', { name: 'Beta' }],
        ['party_leave', {}],
        ['party_again', { names: ['Beta'] }],
      ] as const)
        t.say(link, type, payload as never);
      await t.step(1);
      expect(refusals(link).map(([, reason]) => reason)).toEqual(Array(4).fill('invalid'));
    }));

  it('is limited by account: not a new connection, not another character, a guest three', () =>
    play(async (t) => {
      const { a, b, c } = await three(t);
      // Always somebody else: two unanswered cards to the same one are a limit of their own.
      const others = [b, await t.join(t.character('Epsilon', BETWEEN))];
      others.push(await t.join(t.character('Zeta', BETWEEN)));
      const send = async (link: Link, count: number, from = 0) => {
        for (let i = from; i < from + count; i++) {
          t.say(link, 'party_invite', { name: others[i % others.length]!.character.name });
          await t.step(TEST_PARTY.invite.answer_s * S + 1);
        }
      };
      await send(a, 4);
      expect(refusals(a)).toEqual([]);
      await t.leave(a);
      const other = t.character('Delta', { ...BETWEEN, accountId: a.character.accountId });
      const d = await t.join(other);
      await t.step(2);
      await send(d, 2, 1);
      expect(refusals(d)).toEqual([['invite', 'too_many']]);
      const { params } = t.last<PartyRejectedMessage>(d, 'party_rejected');
      expect(params!.seconds).toBeGreaterThan(40);

      t.moderation.setGuest(c.character.accountId);
      const guest = await t.join(c.character);
      await t.step(2);
      await send(guest, 4);
      expect(refusals(guest)).toEqual([['invite', 'too_many']]);
      const cards = others.flatMap((link) => all(link, 'party_invited'));
      expect(cards).toHaveLength(2 * (4 + 1 + 3));
    }));

  it('leaves alone who did not answer twice, so two accounts by turns keep nobody from his friends', () =>
    play(async (t) => {
      const { a, b, c } = await three(t);
      const friend = await t.join(t.character('Delta', BETWEEN));
      await t.step(2);
      const answerS = TEST_PARTY.invite.answer_s;
      let asked = 0;
      for (let round = 0; round < TEST_PARTY.invite.silence_s / answerS; round++) {
        t.say(round % 2 ? a : c, 'party_invite', { name: 'Beta' });
        await t.step(5);
        t.say(friend, 'party_invite', { name: 'Beta' });
        await t.step(1);
        if (refusals(friend).length > asked) asked = refusals(friend).length;
        else break;
        await t.step(answerS * S);
      }
      expect(asked).toBeLessThanOrEqual(4);
      expect(t.last<PartyInvitedMessage>(b, 'party_invited').invite?.name).toBe('Delta');
    }));

  it('older than the bond it leads to throws nobody out: the yes finds a block in the same step', () =>
    play(async (t) => {
      const { a, b, c } = await three(t);
      t.say(c, 'block', { name: 'Beta' });
      await t.step(3);
      const cardOf = async (link: Link) => {
        t.say(a, 'party_invite', { name: link.character.name });
        await t.step(NEXT_MESSAGE_STEPS);
        return t.last<PartyInvitedMessage>(link, 'party_invited').invite!.id;
      };
      const [toBeta, toGama] = [await cardOf(b), await cardOf(c)];
      t.say(c, 'party_answer', { id: toGama, yes: true });
      t.say(b, 'party_answer', { id: toBeta, yes: true });
      await t.step(3);
      expect(
        states(c)
          .at(-1)!
          .members.map(({ name }) => name),
      ).toEqual(['Alfa']);
      expect(states(b)).toEqual([]);
      expect(refusals(b)).toEqual([['answer', 'expired']]);
      expect(notices(b)).toEqual([]);
      expect(notices(c)).toEqual([]);
    }));

  it('is silent after two „Teď ne“ in a row', () =>
    play(async (t) => {
      const { a, b, c } = await three(t);
      for (const other of [b, c]) {
        t.say(a, 'party_invite', { name: other.character.name });
        await t.step(1);
        const { invite } = t.last<PartyInvitedMessage>(other, 'party_invited');
        t.say(other, 'party_answer', { id: invite!.id, yes: false });
        await t.step(NEXT_MESSAGE_STEPS);
      }
      t.say(a, 'party_invite', { name: 'Beta' });
      await t.step(1);
      expect(notices(a)).toEqual([
        'invited Beta',
        'declined Beta',
        'invited Gama',
        'declined Gama',
      ]);
      expect(refusals(a)).toEqual([['invite', 'too_many']]);
      expect(t.last<PartyRejectedMessage>(a, 'party_rejected').params).toEqual({ seconds: 29 });
    }));

  it('of somebody muted is refused, but he may say yes', () =>
    play(async (t) => {
      const { a, b } = await three(t);
      t.moderation.setRole(a.character.accountId, 'gm');
      t.say(a, 'gm_command', { cmd: 'mute', target: 'Beta', minutes: 60 });
      await t.step(3);
      t.say(b, 'party_invite', { name: 'Alfa' });
      await t.step(1);
      expect(refusals(b)).toEqual([['invite', 'muted']]);
      await bind(t, a, b);
      t.say(b, 'party_call', { call: 'here' });
      await t.step(1);
      expect(refusals(b).at(-1)).toEqual(['call', 'muted']);
      expect(states(b).at(-1)!.members).toHaveLength(1);
      t.say(a, 'party_call', { call: 'thanks' });
      expect(all(b, 'party_called')).toHaveLength(1);
    }));

  it('comes again after a reconnection, and a block is a no', () =>
    play(async (t) => {
      const { a, b } = await three(t);
      t.say(a, 'party_invite', { name: 'Beta' });
      await t.step(1);
      await t.drop(b);
      await t.step(3);
      const back = await t.back(b);
      const { invite } = t.last<PartyInvitedMessage>(back, 'party_invited');
      expect(invite!.leftMs).toBeLessThan(1800);
      t.say(back, 'block', { name: 'Alfa' });
      await t.step(3);
      expect(t.last<PartyInvitedMessage>(back, 'party_invited')).toEqual({ invite: null });
      expect(notices(a)).toEqual(['invited Beta', 'declined Beta']);
    }));
});

describe('the list', () => {
  it('has names, classes and levels, never a place, a bot, a guest marked as one or a block', () =>
    play(async (t) => {
      const { a, b, c } = await three(t);
      await joinBot(t, 'Pocestný', { x: 50, z: 50 });
      const guest = t.character('HostTichýRys', { x: 90, z: 90 });
      t.moderation.setGuest(guest.accountId);
      const g = await t.join(guest);
      const delta = await t.join(t.character('Delta', { x: 20, z: 90 }));
      await t.step(2);
      await bind(t, b, g);
      t.say(c, 'block', { name: 'Alfa' });
      t.say(a, 'block', { name: 'Delta' });
      await t.step(3);
      const { classId } = a.character;
      t.say(a, 'party_people', {});
      expect(t.last<PartyListMessage>(a, 'party_list').people).toEqual([
        { name: 'Beta', classId, level: 2, taken: true },
        // Gama blocked Alfa: without him here the silence after an invitation would tell on him.
        { name: 'Gama', classId, level: 1 },
        { name: 'HostTichýRys', classId, level: 1, taken: true },
      ]);
      t.say(delta, 'party_people', {});
      const names = t.last<PartyListMessage>(delta, 'party_list').people.map(({ name }) => name);
      expect(names).toEqual(['Alfa', 'Beta', 'Gama', 'HostTichýRys']);
    }));
});

describe('blocking a member', () => {
  it('ends it, and he is never shown another place', () =>
    play(async (t) => {
      const { a, b, c } = await three(t);
      await bind(t, a, b);
      await bind(t, a, c);
      await t.step(3);
      const before = states(b).length;
      // Alfa walks and blocks Beta on the way.
      t.say(a, 'move_to', { x: 40, z: 51, seq: 1 });
      t.say(a, 'block', { name: 'Beta' });
      await t.step(3 * S);
      const later = states(b).slice(before);
      expect(later.length).toBeGreaterThan(0);
      for (const { members } of later)
        expect(members.some(({ name }) => name === 'Alfa')).toBe(false);
      // Beta and Gama stay together.
      expect(
        states(b)
          .at(-1)!
          .members.map(({ name }) => name),
      ).toEqual(['Gama']);
      expect(states(a).at(-1)).toEqual({ own: null, members: [] });
      expect(notices(b).at(-1)).toBe('left Alfa');
      expect(notices(a).at(-1)).toBe('left_blocked ');
    }));
});

describe('a call', () => {
  it('goes to everybody of the bond, three in advance, and only „Sem!“ has a place', () =>
    play(async (t) => {
      const { a, b, c } = await three(t);
      t.say(a, 'party_call', { call: 'go' });
      expect(refusals(a)).toEqual([['call', 'no_member']]);
      await bind(t, a, b);
      const { member } = states(a).at(-1)!.own!;
      // One a second passes the room, one in two the bond, three in advance: the sixth is too many.
      for (const call of ['here', 'go', 'hungry', 'wait', 'thanks', 'watch_out'] as const) {
        t.say(a, 'party_call', { call });
        await t.step(S);
      }
      for (const link of [a, b])
        expect(all(link, 'party_called')).toEqual([
          { member, call: 'here', at: BETWEEN },
          ...['go', 'hungry', 'wait', 'thanks'].map((call) => ({ member, call })),
        ]);
      expect(t.last<PartyRejectedMessage>(a, 'party_rejected')).toMatchObject({
        ...{ request: 'call', reason: 'cooldown', params: { seconds: 1 } },
      });
      expect(heard(c)).toEqual([]);
      await t.leave(b);
      await t.step(S);
      t.say(a, 'party_call', { call: 'go' });
      expect(refusals(a).at(-1)).toEqual(['call', 'no_member']);
    }));

  it('and „Sejít se“ can be missing in the content', async () => {
    const { meet: _meet, calls: _calls, ...rest } = TEST_PARTY;
    const content = withTestParty();
    const { balance } = content;
    await play(
      async (t) => {
        const { a, b } = await three(t);
        await bind(t, a, b);
        t.say(a, 'party_call', { call: 'go' });
        t.say(a, 'party_meet', { member: 2 });
        await t.step(1);
        expect(refusals(a)).toEqual([
          ['call', 'unavailable'],
          ['meet', 'unavailable'],
        ]);
      },
      { ...content, balance: { ...balance, party: rest } },
    );
  });
});

describe('together again after a restart', () => {
  it('only when both name each other, whoever comes later, and once', () =>
    play(async (t) => {
      const a = await t.join(t.character('Alfa', BETWEEN));
      await t.step(2);
      t.say(a, 'party_again', { names: ['Beta', 'Gama'] });
      await t.step(3);
      const c = await t.join(t.character('Gama', BETWEEN));
      await t.step(3);
      t.say(c, 'party_again', { names: ['Beta'] });
      await t.step(3);
      // One alone hears nothing, not even that the other is here.
      expect([...heard(a), ...heard(c)]).toEqual([]);
      const b = await t.join(t.character('Beta', BETWEEN));
      await t.step(3);
      t.say(b, 'party_again', { names: ['Alfa', 'Gama'] });
      await t.step(2);
      expect(states(b).at(-1)!.members).toHaveLength(2);
      expect(notices(b).sort()).toEqual(['again Alfa', 'again Gama']);
      expect(notices(a)).toEqual(['again Beta', 'again Gama']);
      // Whoever goes his own way is not brought back by a wish of before.
      t.say(a, 'party_leave', {});
      await t.step(2);
      t.say(b, 'party_again', { names: ['Alfa', 'Gama'] });
      await t.step(3);
      expect(states(a).at(-1)).toEqual({ own: null, members: [] });
      expect(refusals(b)).toEqual([]);
    }));

  it('never somebody who left on purpose, whatever his other device remembers', () =>
    play(async (t) => {
      const { a, b } = await three(t);
      await bind(t, a, b);
      t.say(b, 'party_leave', {});
      await t.step(NEXT_MESSAGE_STEPS);
      t.say(a, 'party_again', { names: ['Beta'] });
      await t.step(3);
      // He is told only what he knows: they parted.
      expect(refusals(a)).toEqual([['again', 'expired']]);
      await t.leave(b);
      const pad = await t.join(b.character);
      await t.step(3);
      t.say(pad, 'party_again', { names: ['Alfa'] });
      await t.step(3);
      expect(states(pad)).toEqual([]);
      expect(states(a).at(-1)).toEqual({ own: null, members: [] });
      // With a card it is a new beginning.
      await bind(t, a, pad);
      expect(states(pad).at(-1)!.members).toHaveLength(1);
    }));

  it('only for a while after the start of the server', () =>
    play(async (t) => {
      const { a, b } = await three(t);
      await t.step(TEST_PARTY.again_s * S);
      for (const [link, name] of [
        [a, 'Beta'],
        [b, 'Alfa'],
      ] as const)
        t.say(link, 'party_again', { names: [name] });
      await t.step(3);
      expect([refusals(a), refusals(b)]).toEqual([[['again', 'expired']], [['again', 'expired']]]);
      expect(states(a)).toEqual([]);
    }));

  it('never across a block, and not after its time', () =>
    play(async (t) => {
      const { a, b, c } = await three(t);
      t.say(b, 'block', { name: 'Alfa' });
      await t.step(3);
      t.say(b, 'party_again', { names: ['Alfa'] });
      t.say(a, 'party_again', { names: ['Beta', 'Gama'] });
      await t.step(TEST_PARTY.again_s * S + 1);
      t.say(c, 'party_again', { names: ['Alfa'] });
      await t.step(3);
      for (const link of [a, b]) expect(heard(link)).toEqual([]);
      expect(refusals(c)).toEqual([['again', 'expired']]);
      for (const link of [a, b, c]) expect(states(link)).toEqual([]);
    }));
});

it('forwards nothing of a request that is not one', () =>
  play(async (t) => {
    const { a } = await three(t);
    for (const request of PARTY_REQUESTS) t.raw(a, `party_${request}`, { characterId: 'x', at: 1 });
    await t.step(1);
    expect(heard(a)).toEqual([]);
    expect(t.sim.world.has(entityOf(t, a), Position)).toBe(true);
  }));
