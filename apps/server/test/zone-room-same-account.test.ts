/**
 * M4.9 (docs/milestones/M4.9.md §6.2, decision §12.5): with up to three characters per account,
 * two characters of ONE account may be online at the same time (two tabs). Both spawn as separate
 * entities, the chat rate limit is per account (shared by both connections), and account-wide
 * moderation (a CLI ban or mute picked up by the poll) reaches both connections. A GM `kick`
 * still targets one character by name and closes only that connection (unchanged M4.7 behaviour,
 * zone-room-gm.test.ts); an account-wide removal is a ban.
 */
import { CloseCode } from '@colyseus/core';
import { randomUUID } from 'node:crypto';
import {
  type ChatMessage,
  type ChatRejectedMessage,
  type ChatStatusMessage,
  ERROR_CODES,
  type SelfMessage,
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
  leftWith,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

const ZONE = OPEN_ZONE.id;
const POLL_S = 0.2;
const CLI = { accountId: null, label: 'cli' };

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
      moderationPollIntervalS: POLL_S,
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

let names = 0;

/** Joins a new character of `accountId` at (x, z). */
async function joinCharacter(accountId: string, x: number, z: number): Promise<Joined> {
  names += 1;
  const name = `Dvojce${String.fromCharCode(96 + names)}`;
  const character = harness.characters.add({ accountId, name, zoneId: ZONE, x, z });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character };
}

function chats(player: Player): ChatMessage[] {
  return player.log.all<ChatMessage>('chat_message');
}

describe('ZoneRoom: two characters of one account online (M4.9)', () => {
  it('spawns both as separate entities that see each other', async () => {
    const accountId = randomUUID();
    const first = await joinCharacter(accountId, 100, 100);
    const second = await joinCharacter(accountId, 102, 100);
    expect(second.self).not.toBe(first.self);
    await eventually(() => {
      expect(playerOf(first.room, second.self)?.name).toBe(second.character.name);
      expect(playerOf(second.room, first.self)?.name).toBe(first.character.name);
    });
    expect(stateOf(first.room).playerCount).toBeGreaterThanOrEqual(2);
    // Neither connection was taken over (that only happens for the SAME character, 4006).
    expect(first.log.all('error')).toEqual([]);
    expect(second.log.all('error')).toEqual([]);
    await first.room.leave();
    await second.room.leave();
  });

  it('shares the per-account chat rate limit between both connections', async () => {
    const accountId = randomUUID();
    const first = await joinCharacter(accountId, 60, 60);
    const second = await joinCharacter(accountId, 62, 60);
    // Burst 3 per account: two from the first tab, one from the second empty it together.
    first.room.send('chat', { channel: 'say', text: 'jedna' });
    first.room.send('chat', { channel: 'say', text: 'druha' });
    await eventually(() => expect(chats(second).length).toBeGreaterThanOrEqual(2));
    second.room.send('chat', { channel: 'say', text: 'treti' });
    await eventually(() => expect(chats(first).map((m) => m.text)).toContain('treti'));
    second.room.send('chat', { channel: 'say', text: 'ctvrta' });
    expect(await second.log.next<ChatRejectedMessage>('chat_rejected')).toMatchObject({
      reason: 'rate_limited',
    });
    expect(first.log.all('chat_rejected')).toEqual([]);
    await first.room.leave();
    await second.room.leave();
  });

  it('a CLI mute picked up by the poll reaches both connections', async () => {
    const accountId = randomUUID();
    const first = await joinCharacter(accountId, 140, 60);
    const second = await joinCharacter(accountId, 142, 60);
    await first.log.next<ChatStatusMessage>('chat_status');
    await second.log.next<ChatStatusMessage>('chat_status');
    const until = new Date(Date.now() + 3_600_000);
    await moderation.mute(
      { accountId, kind: 'mute', reason: null, expiresAt: until, by: CLI },
      {
        source: 'cli',
        actorAccountId: null,
        actorLabel: 'cli',
        actorRole: null,
        command: 'mute',
        targetAccountId: accountId,
        targetLabel: null,
        params: {},
        result: 'ok',
        applied: true,
      },
      new Date(),
    );
    for (const player of [first, second]) {
      expect(await player.log.next<ChatStatusMessage>('chat_status', 2, 2000)).toEqual({
        role: 'player',
        mutedUntil: until.getTime(),
      });
    }
    await first.room.leave();
    await second.room.leave();
  });

  it('a ban picked up by the poll kicks both connections with 4008', async () => {
    const accountId = randomUUID();
    const first = await joinCharacter(accountId, 200, 200);
    const second = await joinCharacter(accountId, 202, 200);
    const leftFirst = leftWith(first.room);
    const leftSecond = leftWith(second.room);
    moderation.setBannedUntil(accountId, new Date(Date.now() + 86_400_000));
    expect(await first.log.next('error', 1, 2000)).toEqual(ERROR_CODES.banned);
    expect(await second.log.next('error', 1, 2000)).toEqual(ERROR_CODES.banned);
    expect(await leftFirst).toBe(CloseCode.CONSENTED);
    expect(await leftSecond).toBe(CloseCode.CONSENTED);
    await expect(joinAs(harness, first.character)).rejects.toMatchObject({
      code: ERROR_CODES.banned.code,
    });
    await expect(joinAs(harness, second.character)).rejects.toMatchObject({
      code: ERROR_CODES.banned.code,
    });
  });
});
