/**
 * Security review 2026-12-27 in the running room: a password reset ends the games of the account (ucty-2, spojeni-3; ADR 0018,
 * addendum), and what a connection missed between `onAuth` and `onJoin` counts for a reset and for a mute alike (prava-1).
 */
import type { AuthContext } from '@colyseus/core';
import { matchMaker } from '@colyseus/core';
import {
  type ChatMessage,
  type ChatStatusMessage,
  ERROR_CODES,
  type GmCommandPayload,
  type GmResultMessage,
  PROTOCOL_VERSION,
  type SelfMessage,
  ZONE_ROOM_NAME,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { OPEN_ZONE, testDeps, zoneContent } from './fixtures';
import {
  eventually,
  joinAs,
  MessageLog,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

const ZONE = OPEN_ZONE.id;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let harness: RoomHarness;
let moderation: MemoryModerationRepository;

beforeAll(async () => {
  moderation = createMemoryModerationRepository();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: zoneContent(OPEN_ZONE),
      moderation,
      // No poll: only what the room itself remembers can help.
      moderationPollIntervalS: 0,
      reconnectWindowS: 10,
    }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

type Joined = Player & { self: number; character: CharacterRecord };

async function enter(character: CharacterRecord): Promise<Joined> {
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character };
}

const newCharacter = (name: string, x: number, accountId?: string) =>
  harness.characters.add({ name, zoneId: ZONE, x, z: 150, ...(accountId ? { accountId } : {}) });

/** `onAuth` runs now, `onJoin` when the seat is taken. */
const reserveSeat = (character: CharacterRecord) =>
  matchMaker.joinOrCreate(
    ZONE_ROOM_NAME,
    {
      protocolVersion: PROTOCOL_VERSION,
      accessToken: harness.tokens.issue(character.accountId),
      characterId: character.id,
    },
    {} as AuthContext,
  );

async function takeSeat(seat: Awaited<ReturnType<typeof reserveSeat>>): Promise<Player> {
  const room = await harness.colyseus.sdk.consumeSeatReservation(seat);
  room.reconnection.enabled = false;
  return { room, log: new MessageLog(room) };
}

async function gm(player: Joined, payload: GmCommandPayload): Promise<GmResultMessage> {
  const count = player.log.all('gm_result').length + 1;
  player.room.send('gm_command', payload);
  return player.log.next<GmResultMessage>('gm_result', count, 3000);
}

describe('a password reset', () => {
  it('ends every running game of the account, saved, and nobody else’s', async () => {
    const first = await enter(newCharacter('Prvni', 150));
    const { accountId } = first.character;
    const second = await enter(newCharacter('Druha', 152, accountId));
    const other = await enter(newCharacter('Cizi', 154));
    await eventually(() => expect(stateOf(other.room).playerCount).toBe(3));

    moderation.passwordChanges.tell(accountId);
    for (const { log, character } of [first, second]) {
      expect(await log.next('error')).toEqual(ERROR_CODES.unauthorized);
      await eventually(() =>
        expect(harness.characters.savesOf(character.id).some((s) => s.leftWorld)).toBe(true),
      );
    }
    await eventually(() => expect(stateOf(other.room).playerCount).toBe(1));
    expect(other.log.all('error')).toEqual([]);
  });

  it('ends one that waits for its reconnection', async () => {
    const observer = await enter(newCharacter('Pozorovatel', 160));
    const target = await enter(newCharacter('Vytrhla', 162));
    await eventually(() => expect(stateOf(observer.room).playerCount).toBe(2));
    const token = target.room.reconnectionToken;
    void target.room.leave(false);
    await sleep(150);
    moderation.passwordChanges.tell(target.character.accountId);
    await eventually(() => expect(stateOf(observer.room).playerCount).toBe(1), 2000);
    await expect(harness.colyseus.sdk.reconnect(token)).rejects.toBeDefined();
  });

  it('turns away whoever proved himself before it and comes after it, a new sign-in enters', async () => {
    const character = newCharacter('Opozdena', 170);
    const seat = await reserveSeat(character);
    await sleep(5);
    moderation.passwordChanges.tell(character.accountId);
    const second = await reserveSeat(character);
    await sleep(5);
    moderation.passwordChanges.tell(character.accountId);
    const refused = { code: ERROR_CODES.unauthorized.code };
    await expect(takeSeat(seat)).rejects.toMatchObject(refused);
    await sleep(5);
    const again = await enter(character);
    // Not even while the owner plays the same character: it stays with the owner.
    await expect(takeSeat(second)).rejects.toMatchObject(refused);
    await sleep(100);
    expect(again.log.all('error')).toEqual([]);
  });
});

describe('a mute between `onAuth` and `onJoin`', () => {
  it('holds for a spawn and for a takeover, and so does an unmute', async () => {
    const staffCharacter = newCharacter('Dozorce', 180);
    moderation.setRole(staffCharacter.accountId, 'gm');
    const staff = await enter(staffCharacter);
    const statusOf = async ({ log }: Player) => {
      await log.next('self');
      return (await log.next<ChatStatusMessage>('chat_status')).mutedUntil;
    };

    const target = await enter(newCharacter('Ukecany', 182));
    const { name } = target.character;
    const oldSeat = await reserveSeat(target.character);
    await sleep(5);
    expect(await gm(staff, { cmd: 'mute', target: name, minutes: 10 })).toMatchObject({ ok: true });
    const taken = await takeSeat(oldSeat);
    expect(await statusOf(taken)).toBeGreaterThan(Date.now());
    taken.room.send('chat', { channel: 'zone', text: 'Slysi me nekdo?' });
    expect(await taken.log.next('chat_rejected')).toMatchObject({ reason: 'muted' });
    expect(staff.log.all<ChatMessage>('chat_message')).toEqual([]);

    // The other way round: the seat knows the mute, the room knows that it was lifted.
    const mutedSeat = await reserveSeat(target.character);
    await sleep(600); // transport limit of gm_command
    expect(await gm(staff, { cmd: 'unmute', target: name })).toMatchObject({ ok: true });
    expect(await statusOf(await takeSeat(mutedSeat))).toBeNull();

    // A character of the account that is not in the zone yet.
    const newcomer = newCharacter('Nova', 184, target.character.accountId);
    const spawnSeat = await reserveSeat(newcomer);
    await sleep(600);
    expect(await gm(staff, { cmd: 'mute', target: name, minutes: 5 })).toMatchObject({ ok: true });
    expect(await statusOf(await takeSeat(spawnSeat))).toBeGreaterThan(Date.now());
  });
});
