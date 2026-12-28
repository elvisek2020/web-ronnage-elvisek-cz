import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PartyStateMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  bondOf,
  freshPartyLog,
  freshPartyPlayers,
  heardOf,
  memberNamed,
  PARTY_CONTENT,
} from './party';
import { PLAY_POINTS } from './play';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../content/${path}`, import.meta.url)), 'utf8');

describe('party scenario constants', () => {
  it('match the stone and the channel of the content', () => {
    const { places, stone, channelS } = PARTY_CONTENT;
    expect(places.strong).toEqual(PLAY_POINTS.meadow);
    expect(read('zones/greenhollow.yaml')).toMatch(
      new RegExp(
        `id: ${stone.id}, name_key: waystone\\.\\w+\\.name, x: ${stone.x}, z: ${stone.z}, known_by_default: true`,
      ),
    );
    const [, party = ''] = read('balance.yaml').split(/^party:$/m);
    expect(party).toContain(`meet: { channel_s: ${channelS},`);
  });

  it('three valid names on the test domain', () => {
    const players = Object.values(freshPartyPlayers(() => 0));
    const names = players.map(({ characterName }) => characterName);
    expect(names).toEqual(['Partaaaaaaaaa', 'Kumpanaaaaaaaa', 'Cizinecaaaaaaaa']);
    for (const { email } of players) expect(email).toMatch(/@ronnage\.test$/);
    expect(new Set(players.map(({ email }) => email)).size).toBe(3);
  });
});

describe('party scenario helpers', () => {
  it('know the last word about the bond', () => {
    const log = freshPartyLog();
    const member = { member: 2, seat: 1, name: 'Beta', classId: 'class.x', level: 1 };
    const bond: PartyStateMessage = { own: { member: 1, seat: 0 }, members: [member] };
    expect([bondOf(log), memberNamed(log, 'Beta'), heardOf(log)]).toEqual([null, undefined, 0]);
    log.states.push(bond);
    expect([bondOf(log), memberNamed(log, 'Beta')]).toEqual([bond, member]);
    log.states.push({ own: null, members: [] });
    log.cards.push({ invite: null });
    expect([bondOf(log), memberNamed(log, 'Beta'), heardOf(log)]).toEqual([null, undefined, 3]);
  });
});
