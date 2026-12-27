/**
 * M4.7 moderation at the room edge (docs/milestones/M4.7.md §3.3, §6.4, §12.1): a ban rejects the
 * join with 4008 right after the token (before the e-mail gate), the moderation poll kicks a live
 * banned connection with 4008 and picks up CLI mutes and role changes, and a bundle without the
 * `moderation` part disables chat, block and report.
 */
import { randomUUID } from 'node:crypto';
import { CloseCode, ServerError } from '@colyseus/core';
import {
  type ChatRejectedMessage,
  type ChatStatusMessage,
  ERROR_CODES,
  type GmResultMessage,
  PROTOCOL_VERSION,
  type SelfMessage,
  type SocialResultMessage,
  type SystemMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import type { AuditEntryInput } from '../src/moderation/types';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { authenticateZoneJoin } from '../src/rooms/ZoneRoom';
import { OPEN_ZONE, TEST_ZONE, testDeps, zoneContent } from './fixtures';
import {
  counterValue,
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
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const CLI = { accountId: null, label: 'cli' };

function cliAudit(command: string, targetAccountId: string): AuditEntryInput {
  return {
    source: 'cli',
    actorAccountId: null,
    actorLabel: 'cli',
    actorRole: null,
    command,
    targetAccountId,
    targetLabel: null,
    params: {},
    result: 'ok',
    applied: true,
  };
}

async function rejection(promise: Promise<unknown>): Promise<ServerError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ServerError) return err;
    throw err;
  }
  throw new Error('expected a rejection');
}

describe('authenticateZoneJoin moderation profile', () => {
  const accountId = randomUUID();
  const token = 'moderation-test-token';
  function setup(moderation: MemoryModerationRepository, emailStatus: 'verified' | 'unverified') {
    const record: CharacterRecord = {
      id: randomUUID(),
      accountId,
      name: 'Vyhnanec',
      classId: 'class.test_fighter',
      level: 1,
      xp: 0,
      sp: 0,
      zoneId: TEST_ZONE.id,
      x: 50,
      z: 50,
      heading: 0,
      hp: 100,
      mp: 50,
      karma: 0,
      pkCount: 0,
      answer: null,
      answerRank: 0,
      appearance: {},
      version: 1,
      createdAt: new Date(0),
      lastPlayedAt: null,
    };
    let gateCalls = 0;
    const deps = testDeps({
      tokens: {
        verify: (t) =>
          Promise.resolve(t === token ? { accountId, expiresAtMs: Date.now() + 60_000 } : null),
      },
      characters: {
        listByAccount: () => Promise.resolve([]),
        findOwned: (a, c) => Promise.resolve(a === accountId && c === record.id ? record : null),
        create: () => Promise.reject(new Error('not used')),
        saveState: () => Promise.resolve({ ok: false, reason: 'not_found' }),
        firstCharacterIdOfAccount: () => Promise.resolve(null),
        softDelete: () => Promise.resolve({ ok: false, reason: 'not_found' }),
        chooseName: () => Promise.resolve({ ok: false, reason: 'not_found' }),
      },
      emailGate: {
        status: () => {
          gateCalls += 1;
          return Promise.resolve(emailStatus);
        },
      },
      moderation,
    });
    const join = () =>
      authenticateZoneJoin(deps, {
        protocolVersion: PROTOCOL_VERSION,
        accessToken: token,
        characterId: record.id,
      });
    return { deps, join, gateCalls: () => gateCalls };
  }

  it('rejects a banned account with 4008 before the e-mail gate', async () => {
    const moderation = createMemoryModerationRepository();
    moderation.setBannedUntil(accountId, new Date(Date.now() + 86_400_000));
    const { deps, join, gateCalls } = setup(moderation, 'unverified');
    const before = await counterValue(deps.metrics.zoneJoins, { result: 'banned' });
    const err = await rejection(join());
    expect(err.code).toBe(ERROR_CODES.banned.code);
    expect(err.message).toBe(ERROR_CODES.banned.i18nKey);
    expect(gateCalls()).toBe(0);
    expect(await counterValue(deps.metrics.zoneJoins, { result: 'banned' })).toBe(before + 1);
  });

  it('lets an expired ban through and returns the profile', async () => {
    const moderation = createMemoryModerationRepository();
    moderation.setBannedUntil(accountId, new Date(Date.now() - 1000));
    moderation.setRole(accountId, 'gm');
    const { join } = setup(moderation, 'verified');
    const auth = await join();
    expect(auth.profile).toMatchObject({ accountId, role: 'gm', bannedUntil: null, blocks: [] });
  });

  it('maps a missing account to 4004 and a DB failure to 4500', async () => {
    const forgotten = createMemoryModerationRepository();
    forgotten.forgetAccount(accountId);
    expect((await rejection(setup(forgotten, 'verified').join())).code).toBe(
      ERROR_CODES.unauthorized.code,
    );
    const failing = createMemoryModerationRepository();
    failing.failMethod('joinProfile');
    expect((await rejection(setup(failing, 'verified').join())).code).toBe(
      ERROR_CODES.server_error.code,
    );
  });
});

describe('ZoneRoom moderation poll', () => {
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

  async function joinAt(
    name: string,
    x: number,
    z: number,
  ): Promise<Player & { self: number; character: CharacterRecord }> {
    const character = harness.characters.add({ name, zoneId: ZONE, x, z });
    const player = await joinAs(harness, character);
    const { entityId } = await player.log.next<SelfMessage>('self');
    await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
    return { ...player, self: entityId, character };
  }

  it('kicks a live banned connection with 4008 and refuses its next join', async () => {
    const before = await counterValue(harness.deps.metrics.moderationKicks, { reason: 'ban' });
    const observer = await joinAt('Svedek', 150, 150);
    const target = await joinAt('Podvodnik', 152, 150);
    await eventually(() => expect(stateOf(observer.room).playerCount).toBe(2));
    const left = leftWith(target.room);
    moderation.setBannedUntil(target.character.accountId, new Date(Date.now() + 86_400_000));
    expect(await target.log.next('error', 1, 2000)).toEqual(ERROR_CODES.banned);
    expect(await left).toBe(CloseCode.CONSENTED);
    await eventually(() => expect(stateOf(observer.room).playerCount).toBe(1));
    expect(await counterValue(harness.deps.metrics.moderationKicks, { reason: 'ban' })).toBe(
      before + 1,
    );
    await expect(joinAs(harness, target.character)).rejects.toMatchObject({
      code: ERROR_CODES.banned.code,
    });
    await sleep(3 * POLL_S * 1000);
    expect(target.log.all('error')).toHaveLength(1);
  });

  it('picks up CLI mutes, unmutes and role changes', async () => {
    const player = await joinAt('Sledovany', 100, 100);
    /** The words come in a message of their own, right behind `chat_status`. */
    const hears = (message: SystemMessage) =>
      eventually(() => expect(player.log.all<SystemMessage>('system_msg').at(-1)).toEqual(message));
    await player.log.next<ChatStatusMessage>('chat_status');
    const until = new Date(Date.now() + 3_600_000);
    await moderation.mute(
      {
        accountId: player.character.accountId,
        kind: 'mute',
        reason: null,
        expiresAt: until,
        by: CLI,
      },
      cliAudit('mute', player.character.accountId),
      new Date(),
    );
    expect(await player.log.next<ChatStatusMessage>('chat_status', 2, 2000)).toEqual({
      role: 'player',
      mutedUntil: until.getTime(),
    });
    await hears({
      i18nKey: 'system.muted',
      params: { until: until.getTime() },
    });
    player.room.send('chat', { channel: 'say', text: 'ahoj' });
    expect(await player.log.next<ChatRejectedMessage>('chat_rejected')).toMatchObject({
      reason: 'muted',
    });

    await moderation.mute(
      {
        accountId: player.character.accountId,
        kind: 'mute',
        reason: null,
        expiresAt: null,
        by: CLI,
      },
      cliAudit('mute', player.character.accountId),
      new Date(),
    );
    expect(await player.log.next<ChatStatusMessage>('chat_status', 3, 2000)).toMatchObject({
      mutedUntil: 0,
    });
    await hears({
      i18nKey: 'system.muted_permanent',
    });

    await moderation.unmute(
      player.character.accountId,
      CLI,
      cliAudit('unmute', player.character.accountId),
      new Date(),
    );
    expect(await player.log.next<ChatStatusMessage>('chat_status', 4, 2000)).toMatchObject({
      mutedUntil: null,
    });
    await hears({
      i18nKey: 'system.unmuted',
    });

    moderation.setRole(player.character.accountId, 'admin');
    expect(await player.log.next<ChatStatusMessage>('chat_status', 5, 2000)).toEqual({
      role: 'admin',
      mutedUntil: null,
    });
    // Nothing changed since: no further status.
    await sleep(3 * POLL_S * 1000);
    expect(player.log.all('chat_status')).toHaveLength(5);
  });

  it('refuses GM commands of a cached player without a DB read; promotions arrive by poll', async () => {
    const player = await joinAt('Cekatel', 60, 60);
    await player.log.next<ChatStatusMessage>('chat_status');
    // A DB read would answer `error`: the cached role alone decides.
    moderation.failMethod('staffStatusOf');
    try {
      player.room.send('gm_command', { cmd: 'announce', text: 'Smím?' });
      expect(await player.log.next<GmResultMessage>('gm_result')).toMatchObject({
        ok: false,
        reason: 'forbidden',
      });
    } finally {
      moderation.failMethod('staffStatusOf', false);
    }
    moderation.setRole(player.character.accountId, 'gm');
    expect(await player.log.next<ChatStatusMessage>('chat_status', 2, 2000)).toMatchObject({
      role: 'gm',
    });
    await sleep(550); // transport limit of `gm_command`: 2/s
    player.room.send('gm_command', { cmd: 'announce', text: 'Už smím.' });
    expect(await player.log.next<GmResultMessage>('gm_result', 2)).toMatchObject({ ok: true });
    // Staff are re-read on every command (demotions and bans apply at once): a failing read shows.
    moderation.failMethod('staffStatusOf');
    try {
      await sleep(550);
      player.room.send('gm_command', { cmd: 'announce', text: 'A teď?' });
      expect(await player.log.next<GmResultMessage>('gm_result', 3)).toMatchObject({
        ok: false,
        reason: 'error',
      });
    } finally {
      moderation.failMethod('staffStatusOf', false);
    }
  });

  it('counts a failing poll and keeps the connection', async () => {
    const player = await joinAt('Trpelivy', 50, 50);
    const before = await counterValue(harness.deps.metrics.moderationPolls, { result: 'error' });
    moderation.failMethod('statuses');
    try {
      await eventually(
        async () =>
          expect(
            await counterValue(harness.deps.metrics.moderationPolls, { result: 'error' }),
          ).toBeGreaterThan(before),
        2000,
      );
    } finally {
      moderation.failMethod('statuses', false);
    }
    expect(player.log.all('error')).toEqual([]);
    player.room.send('chat', { channel: 'say', text: 'jsem tu' });
    await player.log.next('chat_message');
  });
});

describe('ZoneRoom without the moderation content part', () => {
  let harness: RoomHarness;

  beforeAll(async () => {
    const content = zoneContent(OPEN_ZONE);
    delete content.moderation;
    harness = await startRoomServer(({ tokens, characters }) =>
      testDeps({ tokens, characters, zoneId: ZONE, content }),
    );
  });
  afterEach(async () => {
    await harness.colyseus.cleanup();
  });
  afterAll(async () => {
    await harness.colyseus.shutdown();
  });

  it('refuses chat, block and report but still answers unblock', async () => {
    const a = harness.characters.add({ name: 'Nemluvny', zoneId: ZONE, x: 10, z: 10 });
    const b = harness.characters.add({ name: 'Druhy', zoneId: ZONE, x: 12, z: 10 });
    const pa = await joinAs(harness, a);
    await pa.log.next('self');
    const pb = await joinAs(harness, b);
    await pb.log.next('self');
    pa.room.send('chat', { channel: 'say', text: 'ahoj' });
    expect(await pa.log.next<ChatRejectedMessage>('chat_rejected')).toEqual({
      reason: 'invalid',
      i18nKey: 'error.invalid_message',
    });
    pa.room.send('block', { name: 'Druhy' });
    expect(await pa.log.next<SocialResultMessage>('social_result')).toMatchObject({
      action: 'block',
      ok: false,
      reason: 'error',
    });
    pa.room.send('report_player', { name: 'Druhy', category: 'spam' });
    expect(await pa.log.next<SocialResultMessage>('social_result', 2)).toMatchObject({
      action: 'report',
      reason: 'error',
    });
    await sleep(600);
    pa.room.send('unblock', { name: 'Druhy' });
    expect(await pa.log.next<SocialResultMessage>('social_result', 3)).toMatchObject({
      action: 'unblock',
      reason: 'not_blocked',
    });
    expect(await pa.log.next('block_list')).toEqual({ entries: [], max: 0 });
  });
});
