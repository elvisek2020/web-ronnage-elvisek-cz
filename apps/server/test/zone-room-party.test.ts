/**
 * D1 (ADR 0099, docs/milestones/D1.md §8): a bond stays among its members, over real sockets (pattern of private.test.ts). A third client stands beside them and learns
 * nothing: no card, no call, no place of somebody out of sight, no word that the two belong together, but `taken` in the list he asks for himself.
 */
import type {
  PartyCalledMessage,
  PartyInvitedMessage,
  PartyListMessage,
  PartyStateMessage,
  SelfMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { testDeps } from './fixtures';
import { withTestParty } from './support-party';
import {
  eventually,
  joinAs,
  type Player,
  playersOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';
import { BETWEEN, TRACE_ZONE_ID } from './support-trace-world';

describe('a bond over real sockets', () => {
  let harness: RoomHarness;

  beforeAll(async () => {
    harness = await startRoomServer(({ tokens, characters }) =>
      testDeps({
        tokens,
        characters,
        zoneId: TRACE_ZONE_ID,
        content: withTestParty(undefined, { away_s: 60 }),
        reconnectWindowS: 5,
      }),
    );
  });
  afterEach(() => harness.colyseus.cleanup());
  afterAll(() => harness.colyseus.shutdown());

  async function enter(name: string, at: { x: number; z: number }) {
    const character = harness.characters.add({ name, zoneId: TRACE_ZONE_ID, ...at });
    const player = await joinAs(harness, character);
    const { entityId } = await player.log.next<SelfMessage>('self');
    return { character, player, entity: entityId };
  }
  const lastState = ({ log }: Player) => log.all<PartyStateMessage>('party_state').at(-1);

  it('is told to members only', async () => {
    const alfa = await enter('Alfa', BETWEEN);
    const beta = await enter('Beta', { x: BETWEEN.x, z: 84 });
    const cyril = await enter('Cyril', { x: BETWEEN.x + 1, z: BETWEEN.z });
    await eventually(() => expect(playersOf(cyril.player.room)).toHaveLength(3));
    alfa.player.room.send('party_invite', { name: 'Beta' });
    const { invite } = await beta.player.log.next<PartyInvitedMessage>('party_invited');
    beta.player.room.send('party_answer', { id: invite!.id, yes: true });
    await eventually(() => expect(lastState(alfa.player)?.members).toHaveLength(1));
    await eventually(() => expect(lastState(beta.player)?.members).toHaveLength(1));

    // Beta walks out of the sight of Cyril (more than two cells of 32 m); Alfa still knows where he is.
    beta.player.room.send('set_run', { run: true });
    beta.player.room.send('move_to', { x: BETWEEN.x, z: 98, seq: 1 });
    await eventually(
      () => expect(playersOf(cyril.player.room).map(({ name }) => name)).toEqual(['Alfa', 'Cyril']),
      15_000,
    );
    await eventually(() => {
      const at = lastState(alfa.player)?.members[0]?.at;
      expect(at && at.z).toBe(98);
    }, 15_000);
    beta.player.room.send('party_call', { call: 'here' });
    const { at } = await alfa.player.log.next<PartyCalledMessage>('party_called');
    expect(at!.z).toBe(98);

    // Lost for a moment: his own page hears everything again.
    beta.player.room.reconnection.enabled = true;
    beta.player.room.reconnection.minUptime = 0;
    const states = beta.player.log.all('party_state').length;
    const back = new Promise<void>((resolve) => beta.player.room.onReconnect(() => resolve()));
    void beta.player.room.leave(false);
    await back;
    const again = await beta.player.log.next<PartyStateMessage>('party_state', states + 1);
    expect(again.members).toMatchObject([{ name: 'Alfa' }]);

    // Whoever asks knows what the list says, and nothing else ever.
    const untold = JSON.stringify(cyril.player.log.messages);
    expect(untold).not.toContain('party');
    cyril.player.room.send('party_people', {});
    const { people } = await cyril.player.log.next<PartyListMessage>('party_list');
    expect(people).toEqual([
      { name: 'Alfa', classId: alfa.character.classId, level: 1, taken: true },
      { name: 'Beta', classId: beta.character.classId, level: 1, taken: true },
    ]);
    for (const { player } of [alfa, beta, cyril]) {
      const text = JSON.stringify(player.log.messages);
      for (const { character } of [alfa, beta, cyril]) {
        expect(text).not.toContain(character.accountId);
        if (player !== cyril.player) continue;
        expect(text).not.toContain(character.id);
      }
    }
  }, 40_000);
});
