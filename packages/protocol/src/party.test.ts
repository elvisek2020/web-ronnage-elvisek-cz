/** D1 (docs/milestones/D1.md §4): what the wire of the bond lets through. */
import { describe, expect, it } from 'vitest';
import {
  parsePartyInvited,
  parsePartyList,
  parsePartyState,
  PARTY_CLIENT_MESSAGE_SCHEMAS,
  PARTY_REJECT_REASONS,
  PARTY_REQUESTS,
  PARTY_WIRE_LIMITS,
  type PartyMember,
} from './index';

const FRIEND: PartyMember = {
  member: 12,
  seat: 1,
  name: 'HostTichýRys',
  classId: 'class.rune_mage',
  level: 20,
  body: 4,
  sign: 'fights',
  mine: true,
  entity: 41,
  hpPct: 80,
  mpPct: 0,
  at: { x: 146, z: 239 },
};

describe('party messages (D1)', () => {
  it('every request has its name in `party_rejected`', () => {
    expect(Object.keys(PARTY_CLIENT_MESSAGE_SCHEMAS)).toEqual(
      PARTY_REQUESTS.map((name) => `party_${name}`),
    );
  });

  it.each([
    ['a name as the game knows them', 'party_invite', { name: 'Miki' }, true],
    ['words instead of a name', 'party_invite', { name: 'pojď sem hned' }, false],
    ['a number of a member', 'party_step', { member: 12 }, true],
    ['the own strength', 'party_step', { member: null }, true],
    ['nobody to meet', 'party_meet', { member: null }, false],
    ['a known call', 'party_call', { call: 'here' }, true],
    ['a call with words', 'party_call', { call: 'here', text: 'x' }, false],
    ['an unknown call', 'party_call', { call: 'insult' }, false],
    ['nobody to be together with again', 'party_again', { names: [] }, false],
    ['the whole server again', 'party_again', { names: ['A', 'B', 'C', 'D', 'E'] }, false],
  ] as const)('%s', (_, type, payload, ok) => {
    expect(PARTY_CLIENT_MESSAGE_SCHEMAS[type].safeParse(payload).success).toBe(ok);
  });

  it('a state with friends, with one who is away, and the end of the bond', () => {
    const own = { member: 11, seat: 0 };
    const { entity: _e, hpPct: _h, mpPct: _m, at: _a, ...gone } = FRIEND;
    const away: PartyMember = { ...gone, sign: 'away', leftMs: 540_000 };
    for (const message of [
      { own: { ...own, step: { member: 12, body: 4 }, meetMs: 1 }, members: [FRIEND] },
      { own, members: [away] },
      { own: null, members: [] },
    ])
      expect(parsePartyState(message)).toEqual(message);
  });

  it('nothing the schema does not know gets to a client: no id of a character or account', () => {
    const own = { member: 11, seat: 0 };
    expect(parsePartyState({ own, members: [{ ...FRIEND, characterId: 'c-1' }] })).toBeNull();
    const place = { name: 'Miki', classId: 'class.warden', level: 3, at: { x: 1, z: 1 } };
    expect(parsePartyList({ people: [place] })).toBeNull();
  });

  it('bounds of the lists', () => {
    const row = { name: 'Miki', classId: 'class.warden', level: 3 };
    const { maxMembers, maxPeople } = PARTY_WIRE_LIMITS;
    expect(parsePartyList({ people: Array.from({ length: maxPeople }, () => row) })).not.toBeNull();
    expect(parsePartyList({ people: Array.from({ length: maxPeople + 1 }, () => row) })).toBeNull();
    const own = { member: 11, seat: 0 };
    expect(
      parsePartyState({ own, members: Array.from({ length: maxMembers }, () => FRIEND) }),
    ).toBeNull();
  });

  it('the card goes away with null', () => {
    expect(parsePartyInvited({ invite: null })).toEqual({ invite: null });
    expect(parsePartyInvited({})).toBeNull();
  });

  it('every refusal has words of the game', () => {
    for (const { i18nKey } of Object.values(PARTY_REJECT_REASONS))
      expect(i18nKey).toMatch(/^error\.[a-z_.]+$/);
  });
});
